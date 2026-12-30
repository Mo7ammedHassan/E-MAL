import { AddressInfo } from "net";
import jwt from "jsonwebtoken";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, server } from "../src/app";
import environment from "../src/config/environment";
import User, { Role } from "../src/apis/auth/models/user.model";
import PushSubscription from "../src/apis/notifications/model/push-subscription.model";
import cacheService from "../src/services/cache.service";
import logoutAllDevices from "../src/apis/auth/services/logoutAllDevices.service";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const ensureListening = async (): Promise<number> => {
  if (!server.listening) {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  }
  return (server.address() as AddressInfo).port;
};

/**
 * Minimal Engine.IO v4 / Socket.IO v4 WebSocket client using Node's native WebSocket.
 */
const connectSocketIo = (port: number, token: string) =>
  new Promise<{ ws: WebSocket; closed: Promise<void> }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    let connected = false;

    const timer = setTimeout(() => {
      if (!connected) {
        try {
          ws.close();
        } catch {}
        reject(new Error("Timed out waiting for Socket.IO connect"));
      }
    }, 4000);

    const closed = new Promise<void>((resClose) => {
      ws.addEventListener("close", () => resClose(), { once: true });
    });

    ws.addEventListener("message", (evt) => {
      const data = String(evt.data);
      if (data.startsWith("0")) {
        // Engine.IO open -> send Socket.IO CONNECT packet with auth token.
        ws.send(`40${JSON.stringify({ token })}`);
      } else if (data.startsWith("40")) {
        connected = true;
        clearTimeout(timer);
        resolve({ ws, closed });
      } else if (data.startsWith("44")) {
        clearTimeout(timer);
        reject(new Error(`Socket.IO connect rejected: ${data}`));
      } else if (data === "2") {
        // Respond to Engine.IO ping with pong.
        ws.send("3");
      }
    });

    ws.addEventListener("error", () => {
      if (!connected) {
        clearTimeout(timer);
        reject(new Error("WebSocket error during Socket.IO connect"));
      }
    });
  });

const waitWithTimeout = (promise: Promise<void>, timeoutMs = 4000) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`Timed out after ${timeoutMs}ms waiting for close`)),
      timeoutMs,
    );
    promise.then(
      () => {
        clearTimeout(t);
        resolve();
      },
      (err) => {
        clearTimeout(t);
        reject(err);
      },
    );
  });

describe("Batch 22 — Auth, Socket.IO Revocation, Cache/Redis Consistency, CORS & Logout", () => {
  beforeEach(async () => {
    await cacheService.clearAll();
    await resetTestDatabase();
  });

  afterAll(async () => {
    if (server.listening) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await disconnectTestDb();
  });

  it("disconnects active Socket.IO clients on logoutAllDevices and password change", async () => {
    const port = await ensureListening();
    const userCtx = await createTestUser({ role: Role.USER });

    const s1 = await connectSocketIo(port, userCtx.accessToken);
    await logoutAllDevices(userCtx.user._id);
    await waitWithTimeout(s1.closed);

    const s2 = await connectSocketIo(port, userCtx.accessToken);
    try {
      const changeRes = await request(app)
        .post("/user/change-password")
        .set("Authorization", userCtx.authHeader)
        .send({
          oldPassword: userCtx.password,
          newPassword: "NewStrongPassword!123",
          confirmNewPassword: "NewStrongPassword!123",
        });
      expect(changeRes.status).toBe(200);
      await waitWithTimeout(s2.closed);
    } finally {
      try {
        s2.ws.close();
      } catch {}
    }
  });

  it("auto-disconnects Socket.IO client when its access JWT expires", async () => {
    const port = await ensureListening();
    const userCtx = await createTestUser({ role: Role.USER });

    const shortToken = jwt.sign(
      {
        id: String(userCtx.user._id),
        role: userCtx.user.role,
        type: "access",
        tokenVersion: userCtx.user.tokenVersion,
      },
      environment.JWT_SECRET_KEY,
      { algorithm: "HS256", expiresIn: "1s" },
    );

    const s = await connectSocketIo(port, shortToken);
    await waitWithTimeout(s.closed, 3500);
  });

  it("uses v0 -> v1 namespace version transition and avoids false-positive del() suffix eviction", async () => {
    const ns = "batch22_test_ns";
    await cacheService.set(ns, "foo", { v: 1 }, 60);
    await cacheService.set(ns, "bar:r:foo", { v: 2 }, 60);

    const internal = cacheService as any;
    expect(internal.buildMemoryKeySync(ns, "foo", true)).toContain(":v0:");

    // Deleting "foo" must NOT delete unrelated "bar:r:foo".
    await cacheService.del(ns, "foo");
    expect(await cacheService.get(ns, "foo")).toBeNull();
    expect(await cacheService.get(ns, "bar:r:foo")).toEqual({ v: 2 });

    await cacheService.invalidateNamespace(ns);
    expect(await cacheService.get(ns, "bar:r:foo")).toBeNull();
    expect(internal.buildMemoryKeySync(ns, "foo", true)).toContain(":v1:");
  });

  it("allows x-guest-session header in CORS preflight for allowed origins", async () => {
    const allowedOrigin = environment.CORS_ORIGINS[0] || "http://localhost:3000";
    const res = await request(app)
      .options("/cart")
      .set("Origin", allowedOrigin)
      .set("Access-Control-Request-Method", "GET")
      .set("Access-Control-Request-Headers", "x-guest-session");

    expect([200, 204]).toContain(res.status);
    expect(
      String(res.headers["access-control-allow-headers"] || "").toLowerCase(),
    ).toContain("x-guest-session");
  });

  it("handles j:-prefixed JSON refreshToken cookie on POST /auth/logout without 500 and clears cookie", async () => {
    const res = await request(app)
      .post("/auth/logout")
      .set("Cookie", ['refreshToken=j:{"a":1}']);

    expect(res.status).toBe(200);
    const setCookies = ([] as string[]).concat(res.headers["set-cookie"] || []);
    expect(setCookies.some((c) => c.startsWith("refreshToken=;"))).toBe(true);
  });

  it("deactivates PushSubscriptions when a user is deactivated", async () => {
    const userCtx = await createTestUser({ role: Role.USER });
    await PushSubscription.create({
      userId: userCtx.user._id,
      endpoint: "https://fcm.googleapis.com/fcm/send/deactivate-test",
      keys: { p256dh: "p256dh_deactivate_key", auth: "auth_deactivate" },
      isActive: true,
    } as any);

    await User.updateOne(
      { _id: userCtx.user._id },
      { $set: { isActive: false } },
    );

    await new Promise((r) => setTimeout(r, 150));
    const sub: any = await PushSubscription.findOne({
      userId: userCtx.user._id,
    }).lean();
    expect(sub.isActive).toBe(false);
  });
});
