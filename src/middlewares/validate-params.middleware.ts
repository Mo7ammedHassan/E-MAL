import { Request, Response, NextFunction } from "express";
import { ZodSchema, ZodError } from "zod";
import AppError from "../utils/app-error";

/**
 * Generic validation middleware
 * Works with:
 * - req.params
 * - Zod v4
 * - Global Error Handler
 */
const validate =
  (schema: ZodSchema) =>
  (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = schema.parse(req.params);

      // replace params with validated & sanitized data
      req.params = parsed as unknown as typeof req.params;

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

export default validate;
