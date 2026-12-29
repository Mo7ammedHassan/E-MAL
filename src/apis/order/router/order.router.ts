import { Router } from "express";
import authorized from "../../../middlewares/authentication";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import { createOrderHandler } from "../controllers/create-order.controller";
import { getUserOrdersHandler } from "../controllers/get-user-orders.controller";
import { getOrderQuoteHandler } from "../controllers/get-order-quote.controller";
import { getUserOrderHandler } from "../controllers/get-user-order.controller";
import { acceptPartialOrderHandler } from "../controllers/accept-partial-order.controller";
import { cancelOrderHandler } from "../controllers/cancel-order.controller";
import { createPaymentIntentHandler } from "../controllers/create-payment-intent.controller";
import { regenerateDeliveryOtpHandler } from "../controllers/regenerate-delivery-otp.controller";
import {
  createOrderSchema,
  orderIdParamsSchema,
} from "../validations/create-order.validation";

const orderRouter = Router();

orderRouter.use(authorized);

orderRouter.get("/", getUserOrdersHandler);

// Static route MUST be mounted before /:orderId.
orderRouter.get("/quote", getOrderQuoteHandler);

orderRouter.get(
  "/:orderId",
  validateParams(orderIdParamsSchema),
  getUserOrderHandler,
);

orderRouter.post("/", validate(createOrderSchema), createOrderHandler);

orderRouter.patch(
  "/:orderId/accept-partial",
  validateParams(orderIdParamsSchema),
  acceptPartialOrderHandler,
);

orderRouter.patch(
  "/:orderId/cancel",
  validateParams(orderIdParamsSchema),
  cancelOrderHandler,
);

orderRouter.post(
  "/:orderId/pay",
  validateParams(orderIdParamsSchema),
  createPaymentIntentHandler,
);

orderRouter.post(
  "/:orderId/delivery-otp/regenerate",
  validateParams(orderIdParamsSchema),
  regenerateDeliveryOtpHandler,
);

export default orderRouter;
