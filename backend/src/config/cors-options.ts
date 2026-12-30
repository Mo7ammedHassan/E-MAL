import type { CorsOptions } from "cors";
import environment from "./environment";
import AppError from "../utils/app-error";

export const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    if (!origin || environment.CORS_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new AppError("Not allowed by CORS", 403));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "x-guest-session"],
};

export default corsOptions;
