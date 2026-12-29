import fs from "fs/promises";
import path from "path";
import environment from "../../../config/environment";
import { sendEmail } from "./email.service";

export async function emailForgetPassword(email: string, token: string) {
  const resetUrl = `${environment.FRONTEND_URL}/reset-password/${token}`;

  const templatePath = path.join(
    __dirname,
    "../templates/email-forget-password.html",
  );
  let emailTemplate = await fs.readFile(templatePath, "utf-8");
  emailTemplate = emailTemplate.replace(
    /{{\s*RESET_URL\s*}}/g,
    String(resetUrl),
  );

  await sendEmail({
    to: email,
    subject: "Reset your password",
    text: `Use this link to reset your password: ${resetUrl}`,
    html: emailTemplate,
  });
}
