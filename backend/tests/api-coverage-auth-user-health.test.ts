import crypto from "crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { Role } from "../src/apis/auth/models/user.model";
import VerifyTokens from "../src/apis/auth/models/verify-tokens.model";
import { sentEmailsInTest } from "../src/apis/auth/services/email.service";
import { sentSmsInTest } from "../src/apis/auth/services/sms.service";
import { setIsShuttingDown } from "../src/services/shutdown-state.service";
import jobQueue from "../src/services/job-queue.service";
import hashWithCrypto from "../src/utils/hash-with-crypto";
import { createCoverageTracker } from "./helpers/route-coverage";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const FAKE_HEX_64 = "a".repeat(64);
const extractOtp = (htmlOrText: string): string => {
  const codeTagMatch = htmlOrText.match(/class="code">\s*(\d{6})\s*</);
  if (codeTagMatch) return codeTagMatch[1];
  const stripped = htmlOrText.replace(/<style[\s\S]*?<\/style>/gi, "");
  const m = stripped.match(/(?<!#)\b(\d{6})\b/);
  if (!m) throw new Error(`OTP not found in message: ${stripped}`);
  return m[1];
};
const extractResetToken = (htmlOrText: string): string => {
  const m = htmlOrText.match(/reset-password\/([a-fA-F0-9]{64})/);
  if (!m) throw new Error(`Reset token not found in message: ${htmlOrText}`);
  return m[1];
};

describe("API Coverage — Health (2), Auth (12), User (1) = 15 ops", () => {
  const tracker = createCoverageTracker(["Health", "Auth", "User"]);

  beforeEach(async () => {
    setIsShuttingDown(false);
    await resetTestDatabase();
  });

  afterAll(async () => {
    setIsShuttingDown(false);
    await disconnectTestDb();
    tracker.assertCovered();
  });

  it("covers Health probes: GET /health and GET /ready", async () => {
    tracker.expectStatus("GET /health", "success", await request(app).get("/health"), 200);
    tracker.expectStatus("GET /ready", "success", await request(app).get("/ready"), 200);

    try {
      setIsShuttingDown(true);
      tracker.expectStatus("GET /health", "failure", await request(app).get("/health"), 503);
      tracker.expectStatus("GET /ready", "failure", await request(app).get("/ready"), 503);
    } finally {
      setIsShuttingDown(false);
    }
  });

  it("covers Auth lifecycle: register, email OTP, login, refresh, logout, forgot/reset password, change-password", async () => {
    // POST /auth/register
    tracker.expectStatus(
      "POST /auth/register",
      "validation",
      await request(app).post("/auth/register").send({ email: "bad", password: "123" }),
      400,
    );
    const regRes = await request(app).post("/auth/register").send({
      name: "Nadia Hassan",
      email: "nadia@test.eg",
      password: "Password@123",
      phoneNumber: "01012345678",
    });
    tracker.expectStatus("POST /auth/register", "success", regRes, 201);
    tracker.expectStatus(
      "POST /auth/register",
      "failure",
      await request(app).post("/auth/register").send({
        name: "Nadia Hassan",
        email: "nadia@test.eg",
        password: "Password@123",
        phoneNumber: "01012345678",
      }),
      400,
    );

    // POST /auth/send-code-email-verification (validation, success, cooldown 429)
    tracker.expectStatus(
      "POST /auth/send-code-email-verification",
      "validation",
      await request(app).post("/auth/send-code-email-verification").send({ email: "not-an-email" }),
      400,
    );
    sentEmailsInTest.length = 0;
    tracker.expectStatus(
      "POST /auth/send-code-email-verification",
      "success",
      await request(app)
        .post("/auth/send-code-email-verification")
        .send({ email: "nadia@test.eg" }),
      200,
    );
    await jobQueue.waitForIdle();
    const latestOtp = extractOtp(
      `${sentEmailsInTest[0]?.html || ""} ${sentEmailsInTest[0]?.text || ""}`,
    );
    sentEmailsInTest.length = 0;
    const cooldownRes = await request(app)
      .post("/auth/send-code-email-verification")
      .send({ email: "nadia@test.eg" });
    expect(cooldownRes.status).toBe(200);
    await jobQueue.waitForIdle();
    // Anti-enumeration silentLimit suppresses duplicate email dispatch during cooldown.
    expect(sentEmailsInTest).toHaveLength(0);

    // PATCH /auth/email-verification
    tracker.expectStatus(
      "PATCH /auth/email-verification",
      "validation",
      await request(app).patch("/auth/email-verification").send({ email: "bad", verifyCode: "12" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /auth/email-verification",
      "failure",
      await request(app)
        .patch("/auth/email-verification")
        .send({ email: "nadia@test.eg", verifyCode: "000000" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /auth/email-verification",
      "success",
      await request(app)
        .patch("/auth/email-verification")
        .send({ email: "nadia@test.eg", verifyCode: latestOtp }),
      200,
    );

    // POST /auth/login
    tracker.expectStatus(
      "POST /auth/login",
      "validation",
      await request(app).post("/auth/login").send({ email: "bad" }),
      400,
    );
    tracker.expectStatus(
      "POST /auth/login",
      "auth",
      await request(app)
        .post("/auth/login")
        .send({ email: "nadia@test.eg", password: "WrongPassword@1" }),
      401,
    );
    const loginRes = await request(app)
      .post("/auth/login")
      .send({ email: "nadia@test.eg", password: "Password@123" });
    tracker.expectStatus("POST /auth/login", "success", loginRes, 200);
    const accessToken = loginRes.body.token as string;
    const setCookieHeader = loginRes.headers["set-cookie"] as string[] | undefined;
    expect(setCookieHeader?.length).toBeGreaterThan(0);
    const refreshCookie = setCookieHeader![0].split(";")[0];

    // POST /auth/refresh
    tracker.expectStatus(
      "POST /auth/refresh",
      "auth",
      await request(app).post("/auth/refresh"),
      401,
    );
    const refreshRes = await request(app)
      .post("/auth/refresh")
      .set("Cookie", [refreshCookie]);
    tracker.expectStatus("POST /auth/refresh", "success", refreshRes, 200);
    const rotatedCookie = (refreshRes.headers["set-cookie"] as string[])[0].split(";")[0];

    // POST /user/change-password
    tracker.expectStatus(
      "POST /user/change-password",
      "auth",
      await request(app).post("/user/change-password").send({}),
      401,
    );
    tracker.expectStatus(
      "POST /user/change-password",
      "validation",
      await request(app)
        .post("/user/change-password")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({
          oldPassword: "Password@123",
          newPassword: "short",
          confirmNewPassword: "diff",
        }),
      400,
    );
    // Wrong oldPassword with valid token returns 400.
    tracker.expectStatus(
      "POST /user/change-password",
      "failure",
      await request(app)
        .post("/user/change-password")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({
          oldPassword: "WrongOldPassword@1",
          newPassword: "NewPassword@456",
          confirmNewPassword: "NewPassword@456",
        }),
      [400, 401],
    );
    const cpRes = await request(app)
      .post("/user/change-password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        oldPassword: "Password@123",
        newPassword: "NewPassword@456",
        confirmNewPassword: "NewPassword@456",
      });
    tracker.expectStatus("POST /user/change-password", "success", cpRes, 200);
    const postChangeToken = cpRes.body.token as string;
    const postChangeCookie = (cpRes.headers["set-cookie"] as string[])[0].split(";")[0];

    // POST /auth/logout (success with cookie + idempotent invalid-cookie clear check)
    tracker.expectStatus(
      "POST /auth/logout",
      "success",
      await request(app).post("/auth/logout").set("Cookie", [postChangeCookie]),
      200,
    );
    // Refresh using revoked cookie fails with 401
    tracker.expectStatus(
      "POST /auth/refresh",
      "failure",
      await request(app).post("/auth/refresh").set("Cookie", [rotatedCookie]),
      401,
    );
    // Logout with invalid cookie remains idempotent 200 and clears refreshToken cookie.
    const invalidLogoutRes = await request(app)
      .post("/auth/logout")
      .set("Cookie", ["refreshToken=invalid-tok"]);
    expect(invalidLogoutRes.status).toBe(200);
    const logoutSetCookie = (invalidLogoutRes.headers["set-cookie"] as string[] | undefined) || [];
    expect(logoutSetCookie.some((c) => c.startsWith("refreshToken="))).toBe(true);

    // POST /auth/forgot-password
    tracker.expectStatus(
      "POST /auth/forgot-password",
      "validation",
      await request(app).post("/auth/forgot-password").send({ email: "invalid" }),
      400,
    );
    sentEmailsInTest.length = 0;
    tracker.expectStatus(
      "POST /auth/forgot-password",
      "success",
      await request(app).post("/auth/forgot-password").send({ email: "nadia@test.eg" }),
      200,
    );
    await jobQueue.waitForIdle();
    const resetToken = extractResetToken(
      `${sentEmailsInTest[0]?.html || ""} ${sentEmailsInTest[0]?.text || ""}`,
    );
    // Anti-enumeration: unknown email returns 200 without dispatching any email.
    sentEmailsInTest.length = 0;
    const unknownForgotRes = await request(app)
      .post("/auth/forgot-password")
      .send({ email: "nobody@test.eg" });
    expect(unknownForgotRes.status).toBe(200);
    await jobQueue.waitForIdle();
    expect(sentEmailsInTest).toHaveLength(0);

    // POST /auth/reset-password/{token}
    tracker.expectStatus(
      "POST /auth/reset-password/{token}",
      "validation",
      await request(app)
        .post("/auth/reset-password/not-hex-64")
        .send({ newPassword: "ResetPassword@789", confirmPassword: "ResetPassword@789" }),
      400,
    );
    tracker.expectStatus(
      "POST /auth/reset-password/{token}",
      "failure",
      await request(app)
        .post(`/auth/reset-password/${FAKE_HEX_64}`)
        .send({ newPassword: "ResetPassword@789", confirmPassword: "ResetPassword@789" }),
      400,
    );
    tracker.expectStatus(
      "POST /auth/reset-password/{token}",
      "success",
      await request(app)
        .post(`/auth/reset-password/${resetToken}`)
        .send({ newPassword: "ResetPassword@789", confirmPassword: "ResetPassword@789" }),
      200,
    );

    // Revoked token after password reset is rejected with 401 on protected route.
    tracker.expectStatus(
      "POST /user/change-password",
      "auth",
      await request(app)
        .post("/user/change-password")
        .set("Authorization", `Bearer ${postChangeToken}`)
        .send({
          oldPassword: "bad",
          newPassword: "NewPassword@456",
          confirmNewPassword: "NewPassword@456",
        }),
      401,
    );
  });

  it("covers Phone Verification & Guest Session routes", async () => {
    const buyer = await createTestUser({ role: Role.USER, phoneNumber: "01055556666" });

    // POST /auth/send-phone-verification
    tracker.expectStatus(
      "POST /auth/send-phone-verification",
      "auth",
      await request(app).post("/auth/send-phone-verification"),
      401,
    );
    tracker.expectStatus(
      "POST /auth/send-phone-verification",
      "validation",
      await request(app)
        .post("/auth/send-phone-verification")
        .set("Authorization", buyer.authHeader)
        .send({ channel: "pigeon" }),
      400,
    );
    sentSmsInTest.length = 0;
    tracker.expectStatus(
      "POST /auth/send-phone-verification",
      "success",
      await request(app)
        .post("/auth/send-phone-verification")
        .set("Authorization", buyer.authHeader)
        .send({ channel: "sms" }),
      200,
    );
    const smsOtp = extractOtp(sentSmsInTest[0]?.message || "");

    // PATCH /auth/phone-verification
    tracker.expectStatus(
      "PATCH /auth/phone-verification",
      "auth",
      await request(app).patch("/auth/phone-verification").send({ verifyCode: "123456" }),
      401,
    );
    tracker.expectStatus(
      "PATCH /auth/phone-verification",
      "validation",
      await request(app)
        .patch("/auth/phone-verification")
        .set("Authorization", buyer.authHeader)
        .send({ verifyCode: "abc" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /auth/phone-verification",
      "failure",
      await request(app)
        .patch("/auth/phone-verification")
        .set("Authorization", buyer.authHeader)
        .send({ verifyCode: "000000" }),
      400,
    );
    tracker.expectStatus(
      "PATCH /auth/phone-verification",
      "success",
      await request(app)
        .patch("/auth/phone-verification")
        .set("Authorization", buyer.authHeader)
        .send({ verifyCode: smsOtp }),
      200,
    );

    // POST /auth/guest
    const guestRes = await request(app).post("/auth/guest");
    tracker.expectStatus("POST /auth/guest", "success", guestRes, 201);
    const guestToken = guestRes.body.data.guestToken as string;

    // POST /auth/guest/merge
    tracker.expectStatus(
      "POST /auth/guest/merge",
      "auth",
      await request(app).post("/auth/guest/merge").send({ guestToken }),
      401,
    );
    tracker.expectStatus(
      "POST /auth/guest/merge",
      "validation",
      await request(app)
        .post("/auth/guest/merge")
        .set("Authorization", buyer.authHeader)
        .send({ guestToken: "short" }),
      400,
    );
    const unknownMergeRes = await request(app)
      .post("/auth/guest/merge")
      .set("Authorization", buyer.authHeader)
      .send({ guestToken: crypto.randomBytes(32).toString("hex") });
    expect(unknownMergeRes.status).toBe(200);
    expect(unknownMergeRes.body.data.merged).toBe(false);
    tracker.expectStatus(
      "POST /auth/guest/merge",
      "success",
      await request(app)
        .post("/auth/guest/merge")
        .set("Authorization", buyer.authHeader)
        .set("x-guest-session", guestToken),
      200,
    );

    // Inactive user cannot reset password or log in.
    const inactive = await createTestUser({ role: Role.USER, isActive: false });
    const rawReset = crypto.randomBytes(32).toString("hex");
    await VerifyTokens.create({
      userId: inactive.user._id,
      token: hashWithCrypto(rawReset),
      type: "reset",
      expiresAt: new Date(Date.now() + 60_000),
      used: false,
    } as any);
    const inactiveResetRes = await request(app)
      .post(`/auth/reset-password/${rawReset}`)
      .send({ newPassword: "ResetPassword@789", confirmPassword: "ResetPassword@789" });
    expect(inactiveResetRes.status).toBe(403);
    const inactiveLoginRes = await request(app)
      .post("/auth/login")
      .send({ email: inactive.user.email, password: inactive.password });
    expect([401, 403]).toContain(inactiveLoginRes.status);
  });
});
