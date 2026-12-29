import nodemailer from "nodemailer";
import environment from "../../../config/environment";

export interface SentEmailRecord {
  to: string;
  subject: string;
  html?: string;
  text?: string;
}

export const sentEmailsInTest: SentEmailRecord[] = [];

const transporter = nodemailer.createTransport({
  service: environment.EMAIL_HOST,
  auth: {
    user: environment.EMAIL_USER,
    pass: environment.EMAIL_PASSWORD,
  },
});

export async function sendEmail({
  to,
  subject,
  html,
  text,
}: SentEmailRecord) {
  if (environment.NODE_ENV === "test") {
    sentEmailsInTest.push({ to, subject, html, text });
    return;
  }

  await transporter.sendMail({
    from: environment.EMAIL_USER,
    to,
    subject,
    html,
    text,
  });
}
