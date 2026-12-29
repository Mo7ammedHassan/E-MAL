import fs from "fs/promises";
import path from "path";
import User from "../models/user.model";
import VerifyTokens, { TokenTypes } from "../models/verify-tokens.model";
import { sendEmail } from "./email.service";
import { createToken } from "./token.service";

const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

async function sendCodeEmailVerification(email: string) {
  const user = await User.findOne({ email });
  if (
    !user ||
    user.isActive !== true ||
    user.deletedAt !== null ||
    user.isEmailVerified === true
  ) {
    return;
  }

  const cooldownCutoff = new Date(Date.now() - OTP_RESEND_COOLDOWN_MS);
  const recentToken = await VerifyTokens.findOne({
    userId: user._id,
    type: TokenTypes.VERIFICATION,
    expiresAt: { $gt: new Date() },
    createdAt: { $gt: cooldownCutoff },
  } as any).lean();
  if (recentToken) {
    return;
  }

  await VerifyTokens.deleteMany({
    userId: user._id,
    type: TokenTypes.VERIFICATION,
  });

  const { raw: verifyCode } = await createToken(user._id, "verify", 10);

  const templatePath = path.join(__dirname, "../templates/email.template.html");
  let emailTemplate = await fs.readFile(templatePath, "utf-8");
  emailTemplate = emailTemplate.replace(
    /{{\s*VerifyCode\s*}}/g,
    String(verifyCode),
  );

  await sendEmail({
    to: email,
    subject: "Verify your email",
    text: "Please verify your email using the code sent to you.",
    html: emailTemplate,
  });
}

export default sendCodeEmailVerification;
