import { Router } from "express";
import authorized from "../../../middlewares/authentication";
import { isAuthorized } from "../../../middlewares/authorized";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import { Role } from "../../auth/models/user.model";
import {
  createReportSchema,
  reportIdParamsSchema,
  reviewReportSchema,
} from "../validations/report.validation";
import {
  createReportHandler,
  listAdminReportsHandler,
  listMyReportsHandler,
  reviewReportHandler,
} from "../controllers/report.controller";

const reportRouter = Router();

reportRouter.use(authorized);

reportRouter.post("/", validate(createReportSchema), createReportHandler);
reportRouter.get("/my", listMyReportsHandler);
reportRouter.get("/admin", isAuthorized(Role.ADMIN), listAdminReportsHandler);
reportRouter.patch(
  "/admin/:id",
  isAuthorized(Role.ADMIN),
  validateParams(reportIdParamsSchema),
  validate(reviewReportSchema),
  reviewReportHandler,
);

export default reportRouter;
