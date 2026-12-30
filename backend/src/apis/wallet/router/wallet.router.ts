import { Router } from "express";
import authorized from "../../../middlewares/authentication";
import { isAuthorized } from "../../../middlewares/authorized";
import { Role } from "../../auth/models/user.model";
import { getPlatformWalletOverviewHandler } from "../controllers/wallet.controller";

const walletRouter = Router();

walletRouter.use(authorized);

walletRouter.get(
  "/platform",
  isAuthorized(Role.ADMIN, Role.ACCOUNTING),
  getPlatformWalletOverviewHandler,
);

export default walletRouter;
