import { Router } from "express";
import register from "../controllers/register.controller";
import login from "../controllers/login.controller";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import { loginSchema } from "../validations/login.validation";
import { registerSchema } from "../validations/register.validation";
import refreshToken from "../controllers/refresh.controller";
import logout from "../controllers/logout.controller";
import forgotPassword from "../controllers/forgot.controller";
import resetPassword from "../controllers/reset-password.controller";
import forgotPasswordSchema from "../validations/forgot-password.validation";
import emailVerification from "../controllers/email-verification.controller";
import {
  createAuthLimiter,
  refreshLimiter,
} from "../../../middlewares/auth-rate-limit";
import sendCodeEmailVerification from "../controllers/email-send-code-verification.controller";
import {
  emailVerificationSchema,
  sendCodeEmailVerificationSchema,
} from "../validations/email-verification.validation";
import {
  sendPhoneVerificationSchema,
  verifyPhoneSchema,
} from "../validations/phone-verification.validation";
import {
  sendPhoneVerificationHandler,
  verifyPhoneHandler,
} from "../controllers/phone-verification.controller";
import {
  createGuestSessionHandler,
  mergeGuestSessionHandler,
} from "../controllers/guest-session.controller";
import { mergeGuestSessionSchema } from "../validations/guest-session.validation";
import authorized from "../../../middlewares/authentication";
import {
  resetPasswordParamsSchema,
  resetPasswordSchema,
} from "../validations/reset-password.validation";

const authRouter = Router();

// Dedicated per-route buckets so legitimate flows (register -> verify -> login -> logout)
// do not exhaust a single shared IP quota.
authRouter.post(
  "/register",
  createAuthLimiter(10),
  validate(registerSchema),
  register,
);

authRouter.post(
  "/login",
  createAuthLimiter(10),
  validate(loginSchema),
  login,
);

authRouter.post("/refresh", refreshLimiter, refreshToken);

authRouter.post("/logout", createAuthLimiter(30), logout);

authRouter.post(
  "/forgot-password",
  createAuthLimiter(5),
  validate(forgotPasswordSchema),
  forgotPassword,
);

authRouter.post(
  "/reset-password/:token",
  createAuthLimiter(5),
  validateParams(resetPasswordParamsSchema),
  validate(resetPasswordSchema),
  resetPassword,
);

authRouter.post(
  "/send-code-email-verification",
  createAuthLimiter(5),
  validate(sendCodeEmailVerificationSchema),
  sendCodeEmailVerification,
);

authRouter.patch(
  "/email-verification",
  createAuthLimiter(10),
  validate(emailVerificationSchema),
  emailVerification,
);

authRouter.post(
  "/send-phone-verification",
  authorized,
  createAuthLimiter(5),
  validate(sendPhoneVerificationSchema),
  sendPhoneVerificationHandler,
);

authRouter.patch(
  "/phone-verification",
  authorized,
  createAuthLimiter(10),
  validate(verifyPhoneSchema),
  verifyPhoneHandler,
);

authRouter.post(
  "/guest",
  createAuthLimiter(30),
  createGuestSessionHandler,
);

authRouter.post(
  "/guest/merge",
  authorized,
  createAuthLimiter(20),
  validate(mergeGuestSessionSchema),
  mergeGuestSessionHandler,
);

export default authRouter;
