import mongoose from "mongoose";
import environment from "./config/environment";

async function connectDB(): Promise<void> {
  if (!environment.MONGODB_URI) {
    throw new Error("MONGODB_URI is not defined in environment variables");
  }

  try {
    await mongoose.connect(environment.MONGODB_URI);
    console.log("Connected successfully to database");
  } catch (err) {
    console.error("Database connection error:", err);
    throw err;
  }
}

export default connectDB;
