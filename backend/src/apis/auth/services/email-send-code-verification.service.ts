import User from "../models/user.model";
import { enqueueEmail } from "./email.service";
import { loadEmailTemplate } from "./email-template.service";
import { issueOrResendToken } from "./token.service";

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

  const issued = await issueOrResendToken(user._id, "verify", 10, {
    silentLimit: true,
  });
  if (issued.skipped) {
    return;
  }

  const rawTemplate = await loadEmailTemplate("email.template.html");
  const emailTemplate = rawTemplate.replace(
    /{{\s*VerifyCode\s*}}/g,
    () => String(issued.raw),
  );

  await enqueueEmail({
    to: email,
    subject: "Verify your email",
    text: "Please verify your email using the code sent to you.",
    html: emailTemplate,
  });
}

export default sendCodeEmailVerification;
