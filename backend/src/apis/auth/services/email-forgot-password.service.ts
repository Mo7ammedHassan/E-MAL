import environment from "../../../config/environment";
import { enqueueEmail } from "./email.service";
import { loadEmailTemplate } from "./email-template.service";

export async function emailForgetPassword(email: string, token: string) {
  const resetUrl = `${environment.FRONTEND_URL}/reset-password/${token}`;

  const rawTemplate = await loadEmailTemplate("email-forget-password.html");
  const emailTemplate = rawTemplate.replace(
    /{{\s*RESET_URL\s*}}/g,
    () => String(resetUrl),
  );

  await enqueueEmail({
    to: email,
    subject: "Reset your password",
    text: `Use this link to reset your password: ${resetUrl}`,
    html: emailTemplate,
  });
}
