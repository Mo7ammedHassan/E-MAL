import fs from "fs/promises";
import path from "path";
import User from "../models/user.model";
import { sendEmail } from "./email.service";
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

  const templatePath = path.join(__dirname, "../templates/email.template.html");
  let emailTemplate = await fs.readFile(templatePath, "utf-8");
  emailTemplate = emailTemplate.replace(
    /{{\s*VerifyCode\s*}}/g,
    String(issued.raw),
  );

  await sendEmail({
    to: email,
    subject: "Verify your email",
    text: "Please verify your email using the code sent to you.",
    html: emailTemplate,
  });
}

export default sendCodeEmailVerification;
