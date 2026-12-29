import { Server as HttpServer } from "http";
import { Server as IOServer } from "socket.io";
import { verifyAuthToken } from "../utils/jwt-verification";
import corsOptions from "../config/cors-options";
import User from "../apis/auth/models/user.model";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

let io: IOServer | null = null;

export function initSocketServer(server: HttpServer) {
  io = new IOServer(server, {
    cors: corsOptions,
  });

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

      const user = await User.findById(decoded.id)
        .select("isActive deletedAt tokenVersion")
        .lean();

      if (
        !user ||
        user.isActive !== true ||
        user.deletedAt !== null ||
        (decoded.tokenVersion ?? -1) !== (user.tokenVersion ?? 0)
      ) {
        throw new Error("User account is inactive or session revoked");
      }

      socket.data.userId = String(decoded.id);
      next();
    } catch {
      next(new Error("Unauthorized socket connection"));
    }
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    if (userId) {
      socket.join(userId);
    }
  });
}

export function emitNotificationToUser(userId: string, notification: unknown) {
  if (!io) return;
  io.to(userId).emit("notification", notification);
}

export function getSocketServerInstance() {
  return io;
}
