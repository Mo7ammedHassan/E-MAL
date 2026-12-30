import mongoose from "mongoose";
import environment from "./config/environment";
import logger from "./utils/logger";
import { attachSlowQueryMonitor } from "./utils/slow-query-logger";

async function connectDB(): Promise<void> {
  if (!environment.MONGODB_URI) {
    throw new Error("MONGODB_URI is not defined in environment variables");
  }

  try {
    await mongoose.connect(environment.MONGODB_URI, {
      maxPoolSize: environment.MONGO_MAX_POOL_SIZE,
      minPoolSize: environment.MONGO_MIN_POOL_SIZE,
      serverSelectionTimeoutMS: environment.MONGO_SERVER_SELECTION_TIMEOUT_MS,
      socketTimeoutMS: environment.MONGO_SOCKET_TIMEOUT_MS,
      autoIndex: environment.NODE_ENV !== "production",
      monitorCommands: true,
    });
    attachSlowQueryMonitor(mongoose.connection);
    logger.info("Connected successfully to database");
  } catch (err) {
    logger.error({ err }, "Database connection error");
    throw err;
  }
}

export default connectDB;
