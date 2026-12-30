import User from "../models/user.model";
import { emailForgetPassword } from "./email-forgot-password.service";
import { issueOrResendToken } from "./token.service";

const requestPasswordReset = async (email: string) => {
  const user = await User.findOne({ email });
  if (!user || user.isActive !== true || user.deletedAt !== null) {
    return;
  }

  const issued = await issueOrResendToken(user._id, "reset", 30, {
    silentLimit: true,
  });
  if (issued.skipped) {
    return;
  }

  await emailForgetPassword(email, issued.raw);
};

export default requestPasswordReset;
