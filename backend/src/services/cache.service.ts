import crypto from "crypto";
import Redis from "ioredis";
import environment from "../config/environment";
import logger from "../utils/logger";

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

export interface CacheMetrics {
  hits: number;
  misses: number;
  sets: number;
  invalidations: number;
  hitRate: number;
  backend: "redis" | "memory" | "disabled";
}

const KEY_PREFIX = "emall";
const AUTH_NAMESPACE = "auth_user";

class CacheService {
  private redis: Redis | null = null;
  private redisReady = false;
  private redisInitAttempted = false;
  private hadRedisOutage = false;
  private lastRedisWarnAt = 0;
  private readonly memoryStore = new Map<string, MemoryEntry>();
  // Separate bounded store so public catalog floods can never evict auth entries.
  private readonly authMemoryStore = new Map<string, MemoryEntry>();
  private readonly memoryVersions = new Map<string, number>();

  private hits = 0;
  private misses = 0;
  private sets = 0;
  private invalidations = 0;

  private isEnabled(): boolean {
    return environment.CACHE_ENABLED;
  }

  private getMaxEntries(): number {
    return environment.CACHE_MAX_MEMORY_ENTRIES;
  }

  private getBucket(namespace: string): Map<string, MemoryEntry> {
    return namespace === AUTH_NAMESPACE ? this.authMemoryStore : this.memoryStore;
  }

  private async ensureRedis(): Promise<Redis | null> {
    if (!environment.REDIS_URL || environment.NODE_ENV === "test") {
      return null;
    }

    if (!this.redisInitAttempted) {
      this.redisInitAttempted = true;
      const client = new Redis(environment.REDIS_URL, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 2000,
        lazyConnect: true,
        retryStrategy: (times) => Math.min(times * 500, 5000),
      });

      client.on("ready", () => {
        const shouldResync = this.hadRedisOutage;
        if (shouldResync) {
          // Keep redisReady=false until stale pre-outage Redis keys are wiped.
          this.redisReady = false;
          void this.clearRedisKeys(client).then((ok) => {
            if (this.redis !== client) return;
            if (ok && client.status === "ready") {
              this.hadRedisOutage = false;
              this.redisReady = true;
            } else {
              this.hadRedisOutage = true;
              this.redisReady = false;
            }
          });
        } else {
          this.redisReady = true;
        }
      });
      client.on("close", () => {
        if (this.redisReady) this.hadRedisOutage = true;
        this.redisReady = false;
      });
      client.on("error", (err) => {
        if (this.redisReady) this.hadRedisOutage = true;
        this.redisReady = false;
        const now = Date.now();
        if (now - this.lastRedisWarnAt >= 30_000) {
          this.lastRedisWarnAt = now;
          logger.warn(
            { err: err?.message || String(err) },
            "[Cache] Redis unavailable, using memory fallback",
          );
        }
      });

      this.redis = client;
      try {
        await client.connect();
      } catch {
        this.hadRedisOutage = true;
        this.redisReady = false;
      }
    }

    return this.redisReady && this.redis ? this.redis : null;
  }

  private async clearRedisKeys(targetClient?: Redis | null): Promise<boolean> {
    const redis = targetClient ?? this.redis;
    if (!redis) return false;
    try {
      let cursor = "0";
      do {
        const [nextCursor, keys] = await redis.scan(
          cursor,
          "MATCH",
          `${KEY_PREFIX}:*`,
          "COUNT",
          100,
        );
        cursor = nextCursor;
        if (keys.length > 0) {
          await redis.del(...keys);
        }
      } while (cursor !== "0");
      return true;
    } catch {
      return false;
    }
  }

  private formatSubKey(subKey: string): string {
    if (subKey.length <= 96 && /^[a-zA-Z0-9:_-]+$/.test(subKey)) {
      return `r:${subKey}`;
    }
    return `h:${crypto.createHash("sha256").update(subKey).digest("hex")}`;
  }

  private async getNamespaceVersion(
    namespace: string,
    redis: Redis | null,
  ): Promise<{ ver: number; usedRedis: boolean }> {
    const verKey = `${KEY_PREFIX}:ns:${namespace}:ver`;
    if (redis) {
      try {
        const raw = await redis.get(verKey);
        const parsed = raw !== null ? Number(raw) : 0;
        return {
          ver: Number.isInteger(parsed) && parsed >= 0 ? parsed : 0,
          usedRedis: true,
        };
      } catch {
        this.hadRedisOutage = true;
        this.redisReady = false;
      }
    }
    return { ver: this.memoryVersions.get(namespace) ?? 0, usedRedis: false };
  }

  private buildMemoryKeySync(
    namespace: string,
    subKey: string,
    versioned: boolean,
  ): string {
    const safeSub = this.formatSubKey(subKey);
    if (!versioned) {
      return `${KEY_PREFIX}:${namespace}:${safeSub}`;
    }
    const ver = this.memoryVersions.get(namespace) ?? 0;
    return `${KEY_PREFIX}:${namespace}:v${ver}:${safeSub}`;
  }

  private async buildKey(
    namespace: string,
    subKey: string,
    versioned: boolean,
    redis: Redis | null,
  ): Promise<{ key: string; usedRedis: boolean }> {
    const safeSub = this.formatSubKey(subKey);
    if (!versioned) {
      return {
        key: `${KEY_PREFIX}:${namespace}:${safeSub}`,
        usedRedis: Boolean(redis),
      };
    }
    const { ver, usedRedis } = await this.getNamespaceVersion(namespace, redis);
    return { key: `${KEY_PREFIX}:${namespace}:v${ver}:${safeSub}`, usedRedis };
  }

  private pruneBucketIfFull(bucket: Map<string, MemoryEntry>, max: number): void {
    if (bucket.size < max) return;

    const now = Date.now();
    for (const [k, entry] of bucket.entries()) {
      if (entry.expiresAt <= now) {
        bucket.delete(k);
      }
    }

    while (bucket.size >= max) {
      const oldestKey = bucket.keys().next().value;
      if (oldestKey === undefined) break;
      bucket.delete(oldestKey);
    }
  }

  async get<T>(
    namespace: string,
    subKey: string,
    options: { versioned?: boolean } = {},
  ): Promise<T | null> {
    if (!this.isEnabled()) return null;

    const versioned = options.versioned !== false;
    const redis = await this.ensureRedis();
    const { key, usedRedis } = await this.buildKey(
      namespace,
      subKey,
      versioned,
      redis,
    );

    if (redis && usedRedis) {
      try {
        const raw = await redis.get(key);
        if (raw === null) {
          this.misses += 1;
          return null;
        }
        this.hits += 1;
        return JSON.parse(raw) as T;
      } catch {
        this.hadRedisOutage = true;
        this.redisReady = false;
      }
    }

    const memKey = usedRedis
      ? this.buildMemoryKeySync(namespace, subKey, versioned)
      : key;
    const bucket = this.getBucket(namespace);
    const entry = bucket.get(memKey);
    if (!entry) {
      this.misses += 1;
      return null;
    }

    if (entry.expiresAt <= Date.now()) {
      bucket.delete(memKey);
      this.misses += 1;
      return null;
    }

    // Refresh LRU position.
    bucket.delete(memKey);
    bucket.set(memKey, entry);
    this.hits += 1;
    return JSON.parse(entry.value) as T;
  }

  async set(
    namespace: string,
    subKey: string,
    value: unknown,
    ttlSeconds: number,
    options: { versioned?: boolean } = {},
  ): Promise<void> {
    if (!this.isEnabled() || value === undefined || ttlSeconds <= 0) return;

    const serialized = JSON.stringify(value);
    if (serialized === undefined) return;

    const versioned = options.versioned !== false;
    const redis = await this.ensureRedis();
    const { key, usedRedis } = await this.buildKey(
      namespace,
      subKey,
      versioned,
      redis,
    );

    if (redis && usedRedis) {
      try {
        await redis.set(key, serialized, "EX", Math.ceil(ttlSeconds));
        this.sets += 1;
        return;
      } catch {
        this.hadRedisOutage = true;
        this.redisReady = false;
      }
    }

    const memKey = usedRedis
      ? this.buildMemoryKeySync(namespace, subKey, versioned)
      : key;
    const bucket = this.getBucket(namespace);
    // Remove existing key first so overwriting at capacity never evicts another entry.
    bucket.delete(memKey);
    this.pruneBucketIfFull(bucket, this.getMaxEntries());
    bucket.set(memKey, {
      value: serialized,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
    this.sets += 1;
  }

  async del(
    namespace: string,
    subKey: string,
    options: { versioned?: boolean } = {},
  ): Promise<void> {
    const versioned = options.versioned !== false;
    const safeSub = this.formatSubKey(subKey);
    const bucket = this.getBucket(namespace);
    // Synchronously delete from local memory BEFORE any await to eliminate microtask races.
    const memKey = this.buildMemoryKeySync(namespace, subKey, versioned);
    bucket.delete(memKey);
    const nsPrefix = `${KEY_PREFIX}:${namespace}:`;
    for (const key of bucket.keys()) {
      if (!key.startsWith(nsPrefix)) continue;
      const rest = key.slice(nsPrefix.length);
      if (rest === safeSub) {
        bucket.delete(key);
        continue;
      }
      const sep = rest.indexOf(":");
      if (
        sep > 1 &&
        /^v\d+$/.test(rest.slice(0, sep)) &&
        rest.slice(sep + 1) === safeSub
      ) {
        bucket.delete(key);
      }
    }
    this.invalidations += 1;

    const redis = await this.ensureRedis();
    if (redis) {
      try {
        const { key: redisKey, usedRedis } = await this.buildKey(
          namespace,
          subKey,
          versioned,
          redis,
        );
        if (usedRedis) {
          await redis.del(redisKey);
        }
      } catch {
        this.hadRedisOutage = true;
        this.redisReady = false;
      }
    }
  }

  async getOrSet<T>(
    namespace: string,
    subKey: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
    options: { versioned?: boolean; shouldCache?: (value: T) => boolean } = {},
  ): Promise<T> {
    if (!this.isEnabled()) {
      return loader();
    }

    const cached = await this.get<T>(namespace, subKey, options);
    if (cached !== null) {
      return cached;
    }

    const loaded = await loader();
    const allowCache =
      loaded !== undefined &&
      loaded !== null &&
      (options.shouldCache ? options.shouldCache(loaded) : true);
    if (allowCache) {
      await this.set(namespace, subKey, loaded, ttlSeconds, options);
    }
    return loaded;
  }

  async invalidateNamespace(namespace: string): Promise<void> {
    const nextMemVer = (this.memoryVersions.get(namespace) ?? 0) + 1;
    this.memoryVersions.set(namespace, nextMemVer);
    this.invalidations += 1;

    const bucket = this.getBucket(namespace);
    const prefix = `${KEY_PREFIX}:${namespace}:`;
    for (const key of bucket.keys()) {
      if (key.startsWith(prefix)) {
        bucket.delete(key);
      }
    }

    const redis = await this.ensureRedis();
    if (redis) {
      try {
        await redis.incr(`${KEY_PREFIX}:ns:${namespace}:ver`);
      } catch {
        this.hadRedisOutage = true;
      }
    }
  }

  async clearAll(): Promise<void> {
    this.memoryStore.clear();
    this.authMemoryStore.clear();
    this.memoryVersions.clear();

    const redis = await this.ensureRedis();
    if (redis) {
      await this.clearRedisKeys();
    }
  }

  async disconnect(): Promise<void> {
    if (this.redis) {
      const client = this.redis;
      this.redis = null;
      this.redisReady = false;
      this.redisInitAttempted = false;
      this.hadRedisOutage = false;
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    }
  }

  getMetrics(): CacheMetrics {
    const total = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      sets: this.sets,
      invalidations: this.invalidations,
      hitRate: total === 0 ? 0 : Math.round((this.hits / total) * 10000) / 10000,
      backend: !this.isEnabled()
        ? "disabled"
        : this.redisReady
          ? "redis"
          : "memory",
    };
  }

  resetMetrics(): void {
    this.hits = 0;
    this.misses = 0;
    this.sets = 0;
    this.invalidations = 0;
  }
}

export const cacheService = new CacheService();
export default cacheService;
