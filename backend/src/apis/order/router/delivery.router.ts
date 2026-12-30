import { Router } from "express";
import authorized from "../../../middlewares/authentication";
import { isAuthorized } from "../../../middlewares/authorized";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import { Role } from "../../auth/models/user.model";
import { getDeliveryOrdersHandler } from "../controllers/get-delivery-orders.controller";
import { assignDeliveryOrderHandler } from "../controllers/assign-delivery-order.controller";
import { reassignDeliveryOrderHandler } from "../controllers/reassign-delivery-order.controller";
import { collectDeliveryOrderHandler } from "../controllers/collect-delivery-order.controller";
import { startDeliveryOrderHandler } from "../controllers/start-delivery-order.controller";
import { deliverDeliveryOrderHandler } from "../controllers/deliver-delivery-order.controller";
import { pickupStoreOrderBagHandler } from "../controllers/pickup-store-order-bag.controller";
import {
  assignDeliverySchema,
  deliverDeliverySchema,
  reassignDeliverySchema,
} from "../validations/assign-delivery.validation";
import { orderIdParamsSchema } from "../validations/create-order.validation";
import { storeOrderParamsSchema } from "../../store/validations/create-store.validation";

const deliveryRouter = Router();

deliveryRouter.use(authorized, isAuthorized(Role.FULFILLMENT, Role.ADMIN));

deliveryRouter.get("/orders", getDeliveryOrdersHandler);
deliveryRouter.patch(
  "/orders/:orderId/assign",
  validateParams(orderIdParamsSchema),
  validate(assignDeliverySchema),
  assignDeliveryOrderHandler,
);
deliveryRouter.patch(
  "/orders/:orderId/reassign",
  isAuthorized(Role.ADMIN),
  validateParams(orderIdParamsSchema),
  validate(reassignDeliverySchema),
  reassignDeliveryOrderHandler,
);
deliveryRouter.patch(
  "/orders/:orderId/collect",
  validateParams(orderIdParamsSchema),
  collectDeliveryOrderHandler,
);
deliveryRouter.patch(
  "/orders/:orderId/stores/:storeId/pickup",
  validateParams(storeOrderParamsSchema),
  pickupStoreOrderBagHandler,
);
deliveryRouter.patch(
  "/orders/:orderId/start",
  validateParams(orderIdParamsSchema),
  startDeliveryOrderHandler,
);
deliveryRouter.patch(
  "/orders/:orderId/deliver",
  validateParams(orderIdParamsSchema),
  validate(deliverDeliverySchema),
  deliverDeliveryOrderHandler,
);

export default deliveryRouter;
