import nodemailer, { type Transporter } from "nodemailer";
import environment from "../../../config/environment";
import jobQueue from "../../../services/job-queue.service";

export interface SentEmailRecord {
  to: string;
  subject: string;
  html?: string;
  text?: string;
}

export const sentEmailsInTest: SentEmailRecord[] = [];

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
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
  }
  return transporter;
}

export async function sendEmail({
  to,
  subject,
  html,
  text,
}: SentEmailRecord) {
  if (typeof to !== "string" || to.trim().length === 0 || to.length > 254) {
    throw new Error("Invalid recipient email address");
  }

  if (environment.NODE_ENV === "test") {
    sentEmailsInTest.push({ to, subject, html, text });
    return;
  }

  await getTransporter().sendMail({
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
  if (transporter) {
    transporter.close();
    transporter = null;
  }
}
