import { Server as HttpServer } from "http";
import { Server as IOServer } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import Redis from "ioredis";
import environment from "../config/environment";
import { verifyAuthToken } from "../utils/jwt-verification";
import corsOptions from "../config/cors-options";
import User, { Role } from "../apis/auth/models/user.model";
import cacheService from "../services/cache.service";
import { CACHE_NS } from "../services/cache-invalidation.util";
import logger from "../utils/logger";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

interface CachedSocketUser {
  role: Role;
  email: string;
  isActive: boolean;
  deletedAt: string | null;
  tokenVersion: number;
}

let io: IOServer | null = null;
let pubClient: Redis | null = null;
let subClient: Redis | null = null;

export function initSocketServer(server: HttpServer) {
  io = new IOServer(server, {
    cors: corsOptions,
    pingInterval: 25_000,
    pingTimeout: 20_000,
    maxHttpBufferSize: 100 * 1024,
    perMessageDeflate: false,
  });

  if (environment.REDIS_URL && environment.NODE_ENV !== "test") {
    const currentIo = io;
    const pub = new Redis(environment.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
    });
    const sub = pub.duplicate();
    const onAdapterErr = (err: Error) => {
      if (environment.NODE_ENV !== "production") {
        logger.warn(
          { err: err?.message || String(err) },
          "[Socket.IO] Redis adapter error",
        );
      }
    };
    pub.on("error", onAdapterErr);
    sub.on("error", onAdapterErr);

    void Promise.all([pub.connect(), sub.connect()])
      .then(() => {
        if (io !== currentIo) {
          pub.disconnect();
          sub.disconnect();
          return;
        }
        pubClient = pub;
        subClient = sub;
        currentIo.adapter(createAdapter(pub, sub));
      })
      .catch((err) => {
        pub.disconnect();
        sub.disconnect();
        if (environment.NODE_ENV !== "production") {
          logger.warn(
            { err: err?.message || String(err) },
            "[Socket.IO] Redis adapter unavailable, using single-instance adapter",
          );
        }
      });
  }

  io.use(async (socket, next) => {
    try {
      const headerAuth = String(socket.handshake.headers.authorization || "");
      const headerToken = headerAuth.startsWith("Bearer ")
        ? headerAuth.slice(7).trim()
        : "";
      const authToken = socket.handshake.auth?.token || headerToken;

      if (!authToken || typeof authToken !== "string") {
        throw new Error(
          "Authentication token is required for socket connection",
        );
      }

      const decoded = verifyAuthToken(authToken);
      if (!decoded?.id || !OBJECT_ID_HEX_REGEX.test(decoded.id)) {
        throw new Error("Invalid authentication payload");
      }

      const userKey = decoded.id.toLowerCase();
      let user = await cacheService.get<CachedSocketUser>(
        CACHE_NS.AUTH_USER,
        userKey,
      );

      if (!user) {
        const dbUser = await User.findById(userKey)
          .select("role email isActive deletedAt tokenVersion")
          .lean();
        if (dbUser) {
          user = {
            role: dbUser.role,
            email: dbUser.email,
            isActive: dbUser.isActive,
            deletedAt: dbUser.deletedAt
              ? new Date(dbUser.deletedAt).toISOString()
              : null,
            tokenVersion: dbUser.tokenVersion ?? 0,
          };
          await cacheService.set(
            CACHE_NS.AUTH_USER,
            userKey,
            user,
            environment.AUTH_CACHE_TTL_SECONDS,
          );
        }
      }

      if (
        !user ||
        user.isActive !== true ||
        user.deletedAt !== null ||
        (decoded.tokenVersion ?? -1) !== (user.tokenVersion ?? 0)
      ) {
        throw new Error("User account is inactive or session revoked");
      }

      socket.data.userId = userKey;
      next();
    } catch {
      next(new Error("Unauthorized socket connection"));
    }
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    if (userId && !socket.rooms.has(userId)) {
      socket.join(userId);
    }
  });

  return io;
}

export function getSocketServer(): IOServer | null {
  return io;
}

export async function closeSocketServer(): Promise<void> {
  if (io) {
    const activeIo = io;
    io = null;
    await new Promise<void>((resolve) => {
      activeIo.close(() => resolve());
    });
  }
  if (pubClient) {
    const client = pubClient;
    pubClient = null;
    await client.quit().catch(() => client.disconnect());
  }
  if (subClient) {
    const client = subClient;
    subClient = null;
    await client.quit().catch(() => client.disconnect());
  }
}

export function emitNotificationToUser(userId: string, notification: unknown) {
  if (!io) return;
  io.to(String(userId).toLowerCase()).emit("notification", notification);
}
