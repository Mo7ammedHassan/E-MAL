import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import User, { Role } from "../src/apis/auth/models/user.model";
import Cart from "../src/apis/cart/models/cart.model";
import WishList from "../src/apis/wish-list/models/wish-list.model";
import { sentEmailsInTest } from "../src/apis/auth/services/email.service";
import jobQueue from "../src/services/job-queue.service";
import {
  createTestUser,
  disconnectTestDb,
  resetTestDatabase,
} from "./helpers/test-db";

const extractOtpCode = (emailBody: string): string => {
  const codeTagMatch = emailBody.match(/class="code">\s*(\d{6})\s*</);
  if (codeTagMatch) return codeTagMatch[1];
  const stripped = emailBody.replace(/<style[\s\S]*?<\/style>/gi, "");
  const match = stripped.match(/(?<!#)\b(\d{6})\b/);
  if (!match) {
    throw new Error(`Could not find 6-digit OTP in email body: ${stripped}`);
  }
  return match[1];
};

const extractResetToken = (emailBody: string): string => {
  const match = emailBody.match(/reset-password\/([a-fA-F0-9]{20,})/);
  if (!match) {
    throw new Error(`Could not find reset token in email body: ${emailBody}`);
  }
  return match[1];
};

describe("Auth & Account Security", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("registers atomically, rejects cross-user OTP, verifies email, and logs in", async () => {
    const regA = await request(app).post("/auth/register").send({
      name: "User Alpha",
      email: "alpha@emall-test.eg",
      password: "Password@123",
      phoneNumber: "01012345671",
    });
    expect(regA.status).toBe(201);

    const userA = await User.findOne({ email: "alpha@emall-test.eg" }).lean();
    expect(userA).toBeTruthy();
    expect(await Cart.countDocuments({ userId: userA!._id } as any)).toBe(1);
    expect(await WishList.countDocuments({ userId: userA!._id } as any)).toBe(1);

    // Register User B
    const regB = await request(app).post("/auth/register").send({
      name: "User Beta",
      email: "beta@emall-test.eg",
      password: "Password@123",
      phoneNumber: "01012345672",
    });
    expect(regB.status).toBe(201);

    // Trigger verification email for User A
    const sendA = await request(app)
      .post("/auth/send-code-email-verification")
      .send({ email: "alpha@emall-test.eg" });
    expect(sendA.status).toBe(200);
    await jobQueue.waitForIdle();
    const otpEmailA = sentEmailsInTest.find(
      (e) => e.to === "alpha@emall-test.eg",
    );
    expect(otpEmailA).toBeTruthy();
    const otpA = extractOtpCode(`${otpEmailA!.html || ""} ${otpEmailA!.text || ""}`);

    // Cross-user OTP bypass MUST fail with 400
    const crossVerify = await request(app)
      .patch("/auth/email-verification")
      .send({ email: "beta@emall-test.eg", verifyCode: otpA });
    expect(crossVerify.status).toBe(400);

    const userBAfter = await User.findOne({ email: "beta@emall-test.eg" }).lean();
    expect(userBAfter!.isEmailVerified).toBe(false);

    // Valid verification for User A succeeds
    const verifyA = await request(app)
      .patch("/auth/email-verification")
      .send({ email: "alpha@emall-test.eg", verifyCode: otpA });
    expect(verifyA.status).toBe(200);

    // Login returns access token and refresh cookie
    const loginRes = await request(app).post("/auth/login").send({
      email: "alpha@emall-test.eg",
      password: "Password@123",
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token || loginRes.body.data?.token).toBeTruthy();
    expect(loginRes.headers["set-cookie"]).toBeTruthy();
  });

  it("rotates refresh token and revokes sessions on reuse detection", async () => {
    const { user, password } = await createTestUser({
      email: "rotate@emall-test.eg",
      password: "Password@123",
      role: Role.USER,
    });

    const loginRes = await request(app).post("/auth/login").send({
      email: user.email,
      password,
    });
    expect(loginRes.status).toBe(200);
    const cookie1 = loginRes.headers["set-cookie"][0].split(";")[0];

    // Rotate refresh token
    const refresh1 = await request(app)
      .post("/auth/refresh")
      .set("Cookie", [cookie1]);
    expect(refresh1.status).toBe(200);
    const accessTokenAfterRotate = refresh1.body.token;
    expect(accessTokenAfterRotate).toBeTruthy();

    // Verify new access token works
    const cartOk = await request(app)
      .get("/cart")
      .set("Authorization", `Bearer ${accessTokenAfterRotate}`);
    expect(cartOk.status).toBe(200);

    // Replay OLD refresh cookie -> reuse detection revokes all tokens
    const replay = await request(app)
      .post("/auth/refresh")
      .set("Cookie", [cookie1]);
    expect(replay.status).toBe(401);

    // Active access token issued before reuse must now be rejected
    const cartRevoked = await request(app)
      .get("/cart")
      .set("Authorization", `Bearer ${accessTokenAfterRotate}`);
    expect(cartRevoked.status).toBe(401);
  });

  it("resets active user password, revokes existing sessions, and allows login with new password", async () => {
    const { user, password } = await createTestUser({
      email: "active-reset@emall-test.eg",
      password: "OldPassword@1",
    });

    const loginBefore = await request(app).post("/auth/login").send({
      email: user.email,
      password,
    });
    expect(loginBefore.status).toBe(200);
    const oldAccess = loginBefore.body.token;
    const oldCookie = loginBefore.headers["set-cookie"][0].split(";")[0];

    const forgotRes = await request(app)
      .post("/auth/forgot-password")
      .send({ email: user.email });
    expect(forgotRes.status).toBe(200);
    await jobQueue.waitForIdle();

    const resetMail = sentEmailsInTest.find((e) => e.to === user.email);
    expect(resetMail).toBeTruthy();
    const token = extractResetToken(`${resetMail!.html || ""} ${resetMail!.text || ""}`);

    const resetRes = await request(app)
      .post(`/auth/reset-password/${token}`)
      .send({ newPassword: "NewPassword@2", confirmPassword: "NewPassword@2" });
    expect(resetRes.status).toBe(200);

    const freshUser = await User.findById(user._id).lean();
    expect(freshUser!.tokenVersion).toBeGreaterThan(0);

    expect(
      (
        await request(app)
          .get("/cart")
          .set("Authorization", `Bearer ${oldAccess}`)
      ).status,
    ).toBe(401);

    expect(
      (
        await request(app)
          .post("/auth/refresh")
          .set("Cookie", [oldCookie])
      ).status,
    ).toBe(401);

    const loginNew = await request(app).post("/auth/login").send({
      email: user.email,
      password: "NewPassword@2",
    });
    expect(loginNew.status).toBe(200);
  });

  it("does NOT reactivate deactivated accounts on password reset (A2)", async () => {
    const { user, authHeader } = await createTestUser({
      email: "reset@emall-test.eg",
      password: "OldPassword@1",
    });

    const forgotRes = await request(app)
      .post("/auth/forgot-password")
      .send({ email: user.email });
    expect(forgotRes.status).toBe(200);
    await jobQueue.waitForIdle();

    const resetMail = sentEmailsInTest.find((e) => e.to === user.email);
    expect(resetMail).toBeTruthy();
    const token = extractResetToken(`${resetMail!.html || ""} ${resetMail!.text || ""}`);

    // Deactivate account before reset (decision A2)
    await User.updateOne({ _id: user._id }, { $set: { isActive: false } });

    const resetRes = await request(app)
      .post(`/auth/reset-password/${token}`)
      .send({ newPassword: "NewPassword@2", confirmPassword: "NewPassword@2" });
    expect(resetRes.status).toBe(403);

    const freshUser = await User.findById(user._id).lean();
    expect(freshUser!.isActive).toBe(false);

    // Protected route rejects deactivated user with 401
    const blocked = await request(app)
      .get("/cart")
      .set("Authorization", authHeader);
    expect(blocked.status).toBe(401);
  });

  it("changes password and returns usable rotated tokens while revoking old token", async () => {
    const { password, authHeader } = await createTestUser({
      email: "chg@emall-test.eg",
      password: "OldPassword@1",
    });

    const chgRes = await request(app)
      .post("/user/change-password")
      .set("Authorization", authHeader)
      .send({
        oldPassword: password,
        newPassword: "NewPassword@9",
        confirmNewPassword: "NewPassword@9",
      });
    expect(chgRes.status).toBe(200);
    const newToken = chgRes.body.token;
    expect(newToken).toBeTruthy();

    // Old token invalidated
    const oldCheck = await request(app)
      .get("/cart")
      .set("Authorization", authHeader);
    expect(oldCheck.status).toBe(401);

    // New rotated token works
    const newCheck = await request(app)
      .get("/cart")
      .set("Authorization", `Bearer ${newToken}`);
    expect(newCheck.status).toBe(200);
  });
});
