import User from "../models/user.model";
import VerifyTokens, { TokenTypes } from "../models/verify-tokens.model";
import { emailForgetPassword } from "./email-forgot-password.service";
import { createToken } from "./token.service";

const requestPasswordReset = async (email: string) => {
  const user = await User.findOne({ email });
  if (!user || user.isActive !== true || user.deletedAt !== null) {
    return;
  }

  await VerifyTokens.deleteMany({
    userId: user._id,
    type: TokenTypes.PASSWORD_RESET,
  });

  const { raw } = await createToken(user._id, "reset", 30);

  await emailForgetPassword(email, raw);
};

export default requestPasswordReset;
