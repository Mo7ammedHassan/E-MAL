import dns from "dns/promises";
import net from "net";
import environment from "../../../config/environment";
import jobQueue from "../../../services/job-queue.service";
import logger from "../../../utils/logger";
import User from "../../auth/models/user.model";
import { sendEmail } from "../../auth/services/email.service";
import { NotificationEvent } from "../constants/notification.constants";
import PushSubscription from "../model/push-subscription.model";
import {
  isPrivateOrLocalHost,
  isSafePushEndpointUrl,
} from "../validations/notification.validation";

export interface SentPushRecord {
  userId: string;
  endpoint: string;
  title: string;
  message: string;
  type: string;
  entityType: string;
  entityId: string;
}

export const sentPushNotificationsInTest: SentPushRecord[] = [];

const EMAIL_ELIGIBLE_EVENTS = new Set<string>([
  NotificationEvent.order_created,
  NotificationEvent.order_ready,
  NotificationEvent.order_cancelled,
  NotificationEvent.missing_items,
  NotificationEvent.payment_success,
  NotificationEvent.payment_failed,
  NotificationEvent.out_for_delivery,
  NotificationEvent.order_delivered,
]);

const pendingDispatches = new Set<Promise<void>>();

class NonRetryableHttpError extends Error {
  constructor(public readonly status: number) {
    super(`Push webhook returned non-retryable HTTP ${status}`);
  }
}

const sleep = (ms: number) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

async function retryAsync<T>(
  fn: () => Promise<T>,
  maxRetries = 2,
  baseDelayMs = environment.NODE_ENV === "test" ? 0 : 200,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (err instanceof NonRetryableHttpError) {
        throw err;
      }
      if (attempt < maxRetries) {
        await sleep(baseDelayMs * Math.pow(2, attempt));
      }
    }
  }
  throw lastError;
}

export async function waitForPendingExternalNotifications(): Promise<void> {
  // Drain both jobQueue and external dispatches until completely idle (handles chained jobs).
  let madeProgress = true;
  while (madeProgress || pendingDispatches.size > 0) {
    madeProgress = false;
    if (jobQueue.getMetrics().pending > 0) {
      await jobQueue.waitForIdle();
      madeProgress = true;
    }
    if (pendingDispatches.size > 0) {
      await Promise.allSettled(Array.from(pendingDispatches));
      madeProgress = true;
    }
  }
}

async function deliverSinglePushSubscription(
  sub: any,
  record: SentPushRecord,
): Promise<void> {
  if (environment.NODE_ENV === "test") {
    sentPushNotificationsInTest.push(record);
    return;
  }

  if (
    environment.PUSH_PROVIDER_MODE === "webhook" &&
    environment.PUSH_WEBHOOK_URL
  ) {
    // Re-validate endpoint right before webhook dispatch (guards mode switches from sandbox -> webhook).
    // Note: webhook relay servers must still enforce SSRF protection on the outbound connection (no IP pinning here).
    if (
      !isSafePushEndpointUrl(sub.endpoint, {
        requireHttps: environment.NODE_ENV === "production",
        blockPrivate: true,
      })
    ) {
      await PushSubscription.updateOne(
        { _id: sub._id } as any,
        { $set: { isActive: false } },
      );
      return;
    }

    const parsedUrl = new URL(sub.endpoint);
    const host = parsedUrl.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "");
    if (!net.isIP(host)) {
      let resolved;
      try {
        resolved = await dns.lookup(host, { all: true });
      } catch (dnsErr: any) {
        // Never deactivate valid subscriptions on transient DNS failures.
        throw new Error(
          `Transient DNS failure resolving push host: ${dnsErr?.code || dnsErr?.message || "unknown"}`,
        );
      }
      if (resolved.length === 0) {
        throw new Error("Push host DNS lookup returned no addresses");
      }
      if (resolved.some((entry) => isPrivateOrLocalHost(entry.address))) {
        await PushSubscription.updateOne(
          { _id: sub._id } as any,
          { $set: { isActive: false } },
        );
        return;
      }
    }

    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (environment.PUSH_WEBHOOK_TOKEN) {
      headers.authorization = `Bearer ${environment.PUSH_WEBHOOK_TOKEN}`;
    }

    try {
      await retryAsync(async () => {
        const res = await fetch(environment.PUSH_WEBHOOK_URL!, {
          method: "POST",
          headers,
          redirect: "error",
          body: JSON.stringify({
            subscription: { endpoint: sub.endpoint, keys: sub.keys },
            payload: record,
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          if (res.status >= 400 && res.status < 500 && res.status !== 429) {
            throw new NonRetryableHttpError(res.status);
          }
          throw new Error(`Push webhook returned HTTP ${res.status}`);
        }
      });
    } catch (err) {
      if (
        err instanceof NonRetryableHttpError &&
        (err.status === 404 || err.status === 410)
      ) {
        await PushSubscription.updateOne(
          { _id: sub._id } as any,
          { $set: { isActive: false } },
        );
      }
      throw err;
    }
    return;
  }

  if (environment.NODE_ENV === "development") {
    logger.info(
      { type: record.type, subscriptionId: String(sub._id) },
      "[Push Sandbox] Delivered notification",
    );
  }
}

async function runExternalDispatch(notification: any): Promise<void> {
  const recipientId = String(notification.recipientId);
  const type = String(notification.type);

  // Guard both email and push channels against deactivated or soft-deleted users.
  const user: any = await User.findById(recipientId)
    .select("email name isActive deletedAt")
    .lean();
  if (!user || user.isActive !== true || user.deletedAt !== null) {
    return;
  }

  const tasks: Promise<unknown>[] = [];

  if (EMAIL_ELIGIBLE_EVENTS.has(type) && user.email) {
    tasks.push(
      retryAsync(() =>
        sendEmail({
          to: user.email,
          subject: `[E-Mall] ${notification.title}`,
          text: String(notification.message),
        }),
      ),
    );
  }

  tasks.push(
    (async () => {
      const subscriptions: any[] = await PushSubscription.find({
        userId: recipientId,
        isActive: true,
      } as any)
        .select("endpoint keys")
        .lean();

      if (subscriptions.length === 0) return;

      const subResults = await Promise.allSettled(
        subscriptions.map((sub) =>
          deliverSinglePushSubscription(sub, {
            userId: recipientId,
            endpoint: sub.endpoint,
            title: String(notification.title),
            message: String(notification.message),
            type,
            entityType: String(notification.entityType),
            entityId: String(notification.entityId),
          }),
        ),
      );
      for (const res of subResults) {
        if (res.status === "rejected") {
          logger.error(
            { type, err: res.reason?.message || String(res.reason) },
            "[ExternalNotification] Push delivery failed",
          );
        }
      }
    })(),
  );

  const results = await Promise.allSettled(tasks);
  for (const res of results) {
    if (res.status === "rejected") {
      logger.error(
        { type, err: res.reason?.message || String(res.reason) },
        "[ExternalNotification] Dispatch failed",
      );
    }
  }
}

export function dispatchExternalNotificationChannels(notification: any): void {
  if (!environment.EXTERNAL_NOTIFICATIONS_ENABLED) {
    return;
  }

  let taskPromise!: Promise<void>;
  taskPromise = new Promise<void>((resolve) => {
    setImmediate(async () => {
      try {
        await runExternalDispatch(notification);
      } catch (err: any) {
        logger.error(
          { err: err?.message || String(err) },
          "[ExternalNotification] Unexpected error",
        );
      } finally {
        resolve();
      }
    });
  });

  pendingDispatches.add(taskPromise);
  taskPromise.finally(() => {
    pendingDispatches.delete(taskPromise);
  });
}
