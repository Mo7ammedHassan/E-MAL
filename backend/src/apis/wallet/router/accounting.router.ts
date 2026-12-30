import { Router } from "express";
import authorized from "../../../middlewares/authentication";
import { isAuthorized } from "../../../middlewares/authorized";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import { Role } from "../../auth/models/user.model";
import {
  approvePayoutHandler,
  getAccountingDashboardHandler,
  getAccountingLedgerHandler,
  listAccountingPayoutsHandler,
  listRidersUnsettledCodHandler,
  markPayoutPaidHandler,
  rejectPayoutHandler,
  settleRiderCodHandler,
} from "../controllers/accounting.controller";
import {
  payoutIdParamsSchema,
  payPayoutSchema,
  rejectPayoutSchema,
  settleCodSchema,
} from "../validations/payout.validation";

const accountingRouter = Router();

accountingRouter.use(authorized, isAuthorized(Role.ACCOUNTING, Role.ADMIN));

accountingRouter.get("/dashboard", getAccountingDashboardHandler);
accountingRouter.get("/ledger", getAccountingLedgerHandler);

accountingRouter.get("/payouts", listAccountingPayoutsHandler);
accountingRouter.patch(
  "/payouts/:payoutId/approve",
  validateParams(payoutIdParamsSchema),
  approvePayoutHandler,
);
accountingRouter.patch(
  "/payouts/:payoutId/reject",
  validateParams(payoutIdParamsSchema),
  validate(rejectPayoutSchema),
  rejectPayoutHandler,
);
accountingRouter.patch(
  "/payouts/:payoutId/pay",
  validateParams(payoutIdParamsSchema),
  validate(payPayoutSchema),
  markPayoutPaidHandler,
);

accountingRouter.get("/cod/riders", listRidersUnsettledCodHandler);
accountingRouter.post(
  "/cod/settle",
  validate(settleCodSchema),
  settleRiderCodHandler,
);

export default accountingRouter;
