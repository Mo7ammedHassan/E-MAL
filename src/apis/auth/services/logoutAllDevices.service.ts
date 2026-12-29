import mongoose from "mongoose";
import LoginSession from "../models/loginSession.model";
import { invalidateAuthUserCache } from "../../../services/cache-invalidation.util";

const logoutAllDevices = async (userId: mongoose.Types.ObjectId | string) => {
  const userid = typeof userId === "string" ? new mongoose.Types.ObjectId(userId) : userId;

  await LoginSession.updateMany(
    { userId: userid, revokedAt: null } as any,
    { $set: { revokedAt: new Date() } },
  );
  await invalidateAuthUserCache(userid);
};

export default logoutAllDevices;
