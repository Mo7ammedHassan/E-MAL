import { ObjectId } from "mongoose";
import { Session } from "../interfaces/session.interface";

declare module "express" {
  interface Request {
    session?: Session;
    guestSession?: {
      id: ObjectId;
    };
  }
}

export {};
