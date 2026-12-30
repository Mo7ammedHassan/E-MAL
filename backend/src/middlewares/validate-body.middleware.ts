import { Request, Response, NextFunction } from "express";
import { ZodSchema, ZodError } from "zod";
import AppError from "../utils/app-error";

/**
 * Generic validation middleware
 * Works with:
 * - req.body
 * - Zod v4
 * - Global Error Handler
 */
const validate = (schema: ZodSchema) => {
  const middleware = (req: Request, _res: Response, next: NextFunction) => {
    try {
      // Express 5 leaves req.body undefined when no body/Content-Type is sent.
      const parsed = schema.parse(req.body ?? {});

      // replace body with validated & sanitized data
      req.body = parsed;

      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const message = error.issues
          .slice(0, 10)
          .map((err) => err.message.slice(0, 200))
          .join(", ")
          .slice(0, 1000);

        return next(new AppError(message, 400));
      }

      // unexpected error → pass to global handler
      next(error);
    }
  };
  (middleware as unknown as { zodSchema?: ZodSchema }).zodSchema = schema;
  return middleware;
};

export default validate;
