import { Router } from "express";
import changePassword from "../controller/change-password.controller";
import authorized from "../../../middlewares/authentication";
import { createAuthLimiter } from "../../../middlewares/auth-rate-limit";
import { changePasswordSchema } from "../validation/change-password.validation";
import validate from "../../../middlewares/validate-body.middleware";

const userRouter = Router();

userRouter.use(authorized);

userRouter.post(
  "/change-password",
  createAuthLimiter(5),
  validate(changePasswordSchema),
  changePassword,
);

export default userRouter;
