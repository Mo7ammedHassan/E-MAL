import mongoose from "mongoose";
import AppError from "./app-error";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

/**
 * Validates a 24-character hex ObjectId string and returns a mongoose ObjectId instance.
 */
export const toObjectId = (value: string, label: string) => {
  if (typeof value !== "string" || !OBJECT_ID_HEX_REGEX.test(value)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return new mongoose.Types.ObjectId(value);
};
