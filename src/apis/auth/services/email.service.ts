import nodemailer from "nodemailer";
import environment from "../../../config/environment";
import jobQueue from "../../../services/job-queue.service";

export interface SentEmailRecord {
  to: string;
  subject: string;
  html?: string;
  text?: string;
}

export const sentEmailsInTest: SentEmailRecord[] = [];

const transporter = nodemailer.createTransport({
  service: environment.EMAIL_HOST,
  pool: true,
  maxConnections: 5,
  maxMessages: 100,
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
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

/**
 * Offloads email dispatch onto the async job queue so HTTP handlers never
 * block on SMTP network latency.
 */
export async function enqueueEmail(record: SentEmailRecord): Promise<void> {
  await jobQueue.enqueue("email.send", record);
}

export function closeEmailTransporter(): void {
  transporter.close();
}
