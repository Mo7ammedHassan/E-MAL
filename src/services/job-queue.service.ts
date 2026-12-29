import { Queue, Worker, Job } from "bullmq";
import Redis from "ioredis";
import environment from "../config/environment";
import logger from "../utils/logger";

export type JobHandler<T = any> = (payload: T) => Promise<void>;

export interface EnqueueOptions {
  maxRetries?: number;
  backoffMs?: number;
}

export interface DeadLetterEntry {
  jobName: string;
  attempts: number;
  error: string;
  failedAt: string;
  payloadKeys: string[];
}

export interface JobQueueMetrics {
  mode: "bullmq" | "memory";
  enqueued: number;
  completed: number;
  retried: number;
  failed: number;
  deadLetterCount: number;
  pending: number;
}

const MAX_DLQ_ENTRIES = 200;
const QUEUE_NAME = "emall-jobs";
const SENSITIVE_JOBS = new Set(["email.send"]);

const sleep = (ms: number) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

const redactPayloadKeys = (payload: unknown): string[] => {
  try {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return [];
    }
    return Object.keys(payload as Record<string, unknown>).slice(0, 20);
  } catch {
    return [];
  }
};

const sanitizeErrorText = (raw: unknown): string => {
  const text = raw instanceof Error ? raw.message : String(raw);
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email]")
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(/\b\d{6}\b/g, "[code]")
    .slice(0, 300);
};

class JobQueueService {
  private readonly handlers = new Map<string, JobHandler>();
  private readonly pendingJobs = new Set<Promise<void>>();
  private readonly deadLetterJobs: DeadLetterEntry[] = [];

  private bullQueue: Queue | null = null;
  private bullWorker: Worker | null = null;
  private bullConnection: Redis | null = null;
  private bullInitPromise: Promise<Queue | null> | null = null;
  private bullReady = false;

  private enqueued = 0;
  private completed = 0;
  private retried = 0;
  private failed = 0;

  registerHandler<T = any>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler);
  }

  private shouldUseBullMq(): boolean {
    if (environment.NODE_ENV === "test") return false;
    if (environment.QUEUE_MODE === "memory") return false;
    return Boolean(environment.REDIS_URL);
  }

  private async initBullMq(): Promise<Queue | null> {
    let connection: Redis | null = null;
    let queue: Queue | null = null;
    let worker: Worker | null = null;

    try {
      connection = new Redis(environment.REDIS_URL!, {
        maxRetriesPerRequest: null,
        lazyConnect: true,
      });
      connection.on("error", (err) => {
        this.bullReady = false;
        if (environment.NODE_ENV !== "production") {
          logger.warn(
            { err: sanitizeErrorText(err) },
            "[JobQueue] Redis error, falling back to memory queue",
          );
        }
      });
      connection.on("ready", () => {
        this.bullReady = true;
      });

      await connection.connect();

      queue = new Queue(QUEUE_NAME, { connection });
      queue.on("error", (err) => {
        this.bullReady = false;
        if (environment.NODE_ENV !== "production") {
          logger.warn(
            { err: sanitizeErrorText(err) },
            "[JobQueue] Queue error",
          );
        }
      });

      worker = new Worker(
        QUEUE_NAME,
        async (job: Job) => {
          const handler = this.handlers.get(job.name);
          if (!handler) {
            throw new Error(`No handler registered for job '${job.name}'`);
          }
          await handler(job.data);
        },
        { connection, concurrency: 5 },
      );

      worker.on("error", (err) => {
        this.bullReady = false;
        if (environment.NODE_ENV !== "production") {
          logger.warn(
            { err: sanitizeErrorText(err) },
            "[JobQueue] Worker error",
          );
        }
      });
      worker.on("completed", () => {
        this.completed += 1;
      });
      worker.on("failed", (job, err) => {
        const maxAttempts = job?.opts.attempts ?? 1;
        const made = job?.attemptsMade ?? maxAttempts;
        if (made < maxAttempts) {
          this.retried += 1;
          return;
        }
        this.failed += 1;
        if (job) {
          this.pushDeadLetter(
            job.name,
            made,
            sanitizeErrorText(err),
            redactPayloadKeys(job.data),
          );
        }
      });

      this.bullConnection = connection;
      this.bullQueue = queue;
      this.bullWorker = worker;
      this.bullReady = true;
      return queue;
    } catch (err) {
      this.bullReady = false;
      if (worker) await worker.close().catch(() => undefined);
      if (queue) await queue.close().catch(() => undefined);
      if (connection) {
        await connection.quit().catch(() => connection?.disconnect());
      }
      if (environment.NODE_ENV !== "production") {
        logger.warn(
          { err: sanitizeErrorText(err) },
          "[JobQueue] BullMQ unavailable, using in-process async queue",
        );
      }
      return null;
    }
  }

  private async ensureBullMq(): Promise<Queue | null> {
    if (!this.shouldUseBullMq()) return null;
    if (!this.bullInitPromise) {
      this.bullInitPromise = this.initBullMq();
    }
    const queue = await this.bullInitPromise;
    return this.bullReady && queue ? queue : null;
  }

  private pushDeadLetter(
    jobName: string,
    attempts: number,
    error: string,
    payloadKeys: string[],
  ): void {
    // Store only key names and sanitized error text — NEVER raw OTPs, reset tokens, emails, or passwords.
    this.deadLetterJobs.push({
      jobName,
      attempts,
      error: sanitizeErrorText(error),
      failedAt: new Date().toISOString(),
      payloadKeys,
    });
    if (this.deadLetterJobs.length > MAX_DLQ_ENTRIES) {
      this.deadLetterJobs.shift();
    }
  }

  private runInMemory<T>(
    name: string,
    payload: T,
    maxRetries: number,
    baseBackoffMs: number,
  ): void {
    let taskPromise!: Promise<void>;
    taskPromise = new Promise<void>((resolve) => {
      setImmediate(async () => {
        try {
          const handler = this.handlers.get(name);
          if (!handler) {
            this.failed += 1;
            this.pushDeadLetter(
              name,
              0,
              `No handler registered for job '${name}'`,
              redactPayloadKeys(payload),
            );
            return;
          }

          let lastErr: unknown;
          for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
              await handler(payload);
              this.completed += 1;
              return;
            } catch (err) {
              lastErr = err;
              if (attempt < maxRetries) {
                this.retried += 1;
                await sleep(baseBackoffMs * Math.pow(2, attempt));
              }
            }
          }

          this.failed += 1;
          const errMsg = sanitizeErrorText(lastErr);
          this.pushDeadLetter(
            name,
            maxRetries + 1,
            errMsg,
            redactPayloadKeys(payload),
          );
          logger.error(
            { jobName: name, attempts: maxRetries + 1, err: errMsg },
            "[JobQueue] Job moved to DLQ",
          );
        } catch (unexpectedErr) {
          logger.error(
            { jobName: name, err: sanitizeErrorText(unexpectedErr) },
            "[JobQueue] Unexpected error handling job",
          );
        } finally {
          resolve();
        }
      });
    });

    this.pendingJobs.add(taskPromise);
    taskPromise.finally(() => {
      this.pendingJobs.delete(taskPromise);
    });
  }

  async enqueue<T = any>(
    name: string,
    payload: T,
    options: EnqueueOptions = {},
  ): Promise<void> {
    const maxRetries = options.maxRetries ?? environment.QUEUE_MAX_RETRIES;
    const baseBackoffMs =
      options.backoffMs ?? (environment.NODE_ENV === "test" ? 0 : 250);

    this.enqueued += 1;

    const bull = await this.ensureBullMq();
    if (bull) {
      try {
        const isSensitive = SENSITIVE_JOBS.has(name);
        await bull.add(name, payload, {
          attempts: maxRetries + 1,
          backoff: { type: "exponential", delay: Math.max(100, baseBackoffMs) },
          removeOnComplete: isSensitive ? true : 500,
          removeOnFail: isSensitive ? true : 200,
        });
        return;
      } catch (err) {
        this.bullReady = false;
        logger.warn(
          { jobName: name, err: sanitizeErrorText(err) },
          "[JobQueue] BullMQ enqueue failed, falling back to memory",
        );
      }
    }

    this.runInMemory(name, payload, maxRetries, baseBackoffMs);
  }

  async waitForIdle(): Promise<void> {
    while (this.pendingJobs.size > 0) {
      await Promise.allSettled(Array.from(this.pendingJobs));
    }
  }

  getMetrics(): JobQueueMetrics {
    return {
      mode: this.bullReady ? "bullmq" : "memory",
      enqueued: this.enqueued,
      completed: this.completed,
      retried: this.retried,
      failed: this.failed,
      deadLetterCount: this.deadLetterJobs.length,
      pending: this.pendingJobs.size,
    };
  }

  getDeadLetterJobs(): DeadLetterEntry[] {
    return [...this.deadLetterJobs];
  }

  resetForTest(): void {
    this.deadLetterJobs.length = 0;
    this.enqueued = 0;
    this.completed = 0;
    this.retried = 0;
    this.failed = 0;
  }

  async close(): Promise<void> {
    if (this.bullInitPromise) {
      await this.bullInitPromise.catch(() => null);
      this.bullInitPromise = null;
    }
    await this.waitForIdle();
    if (this.bullWorker) {
      await this.bullWorker.close().catch(() => undefined);
      this.bullWorker = null;
    }
    if (this.bullQueue) {
      await this.bullQueue.close().catch(() => undefined);
      this.bullQueue = null;
    }
    if (this.bullConnection) {
      const conn = this.bullConnection;
      this.bullConnection = null;
      await conn.quit().catch(() => conn.disconnect());
    }
    this.bullReady = false;
  }
}

export const jobQueue = new JobQueueService();
export default jobQueue;
