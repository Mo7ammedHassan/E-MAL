import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import environment from "../config/environment";
import AppError from "../utils/app-error";
import logger from "../utils/logger";

const formatValue = (value: unknown): string => {
  if (value === null) return "null";
  if (typeof value === "undefined") return "undefined";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "[object]";
};

const handleCastErrorDB = (err: any): AppError => {
  return new AppError(`Invalid ${err.path}: ${formatValue(err.value)}.`, 400);
};

const handleBsonError = (): AppError => {
  return new AppError("Invalid identifier format.", 400);
};

const handleDuplicateFieldsDB = (err: any): AppError => {
  if (err?.keyValue && typeof err.keyValue === "object") {
    const fields = Object.keys(err.keyValue).join(", ");
    if (fields) {
      return new AppError(
        `Duplicate value for ${fields}. Please use another value!`,
        409,
      );
    }
  }

  const msg = String(err?.message || "");
  const match = msg.match(/dup key:\s*\{?\s*([^:}]+):/i);
  if (match) {
    const field = match[1].replace(/["']/g, "").trim();
    return new AppError(
      `Duplicate value for ${field}. Please use another value!`,
      409,
    );
  }

  return new AppError("Duplicate field value. Please use another value!", 409);
};

const handleValidationErrorDB = (err: any): AppError => {
  const errors = Object.values(err?.errors || {}).map((el: any) => el?.message || String(el));
  return new AppError(`Invalid input data. ${errors.join(". ")}`, 400);
};

const handleZodError = (err: ZodError): AppError => {
  const issues = Array.isArray(err?.issues) ? err.issues.slice(0, 10) : [];
  const message = issues
    .map((issue) => {
      const path =
        issue.path.length > 0 ? `${issue.path.join(".").slice(0, 100)}: ` : "";
      return `${path}${issue.message}`.slice(0, 200);
    })
    .join(", ")
    .slice(0, 1000);
  return new AppError(message || "Invalid request data.", 400);
};

const handleJWTError = (): AppError =>
  new AppError("Invalid token. Please log in again!", 401);

const handleJWTExpiredError = (): AppError =>
  new AppError("Your token has expired!", 401);

const normalizeError = (err: any): AppError | any => {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError || err?.name === "ZodError") return handleZodError(err);
  if (err?.name === "CastError") return handleCastErrorDB(err);
  if (err?.name === "VersionError") {
    return new AppError(
      "Order or resource was modified concurrently. Please retry.",
      409,
    );
  }
  if (err?.name === "BSONError" || err?.name === "BSONTypeError") return handleBsonError();
  if (err?.code === 11000) return handleDuplicateFieldsDB(err);
  if (err?.name === "ValidationError") return handleValidationErrorDB(err);
  if (err?.name === "JsonWebTokenError") return handleJWTError();
  if (err?.name === "TokenExpiredError") return handleJWTExpiredError();
  if (err instanceof SyntaxError && (err as any).status === 400 && "body" in err) {
    return new AppError("Invalid JSON payload.", 400);
  }
  if (err?.type === "entity.too.large" || err?.status === 413) {
    return new AppError("Request payload too large.", 413);
  }
  return err;
};

const sendErrorDev = (err: any, res: Response) => {
  const statusCode = err.statusCode || 500;
  const status = err.status || (String(statusCode).startsWith("4") ? "fail" : "error");
  return res.status(statusCode).json({
    status,
    error: err,
    message: err.message,
    stack: err.stack,
  });
};

const sendErrorProd = (err: any, rawErr: any, res: Response) => {
  if (err?.isOperational) {
    return res.status(err.statusCode).json({
      status: err.status,
      message: err.message,
    });
  }

  logger.error({ err: rawErr }, "UNEXPECTED ERROR");
  return res.status(500).json({
    status: "error",
    message: "Something went very wrong!",
  });
};

const globalErrorHandler = (
  err: any,
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (res.headersSent) {
    return next(err);
  }

  const normalized = normalizeError(err);

  if (environment.NODE_ENV === "development") {
    return sendErrorDev(normalized, res);
  }

  return sendErrorProd(normalized, err, res);
};

export default globalErrorHandler;
