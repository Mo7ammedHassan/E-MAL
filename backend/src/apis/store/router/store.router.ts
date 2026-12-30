import { Router } from "express";
import createStore from "../controller/create-store.controller";
import { getDashboardHandler } from "../controller/dashboard.controller";
import { listAllStores } from "../controller/get-all-stores.controller";
import { listStoresByCategory } from "../controller/get-stores-by-category.controller";
import { getMyStoreByOwnerHandler } from "../controller/get-my-store-by-owner.controller";
import { updateMyStoreHandler } from "../controller/update-store.controller";
import {
  getMyOrdersCountsHandler,
  getMyOrdersHandler,
} from "../controller/get-my-orders.controller";
import { getMyOrderHandler } from "../controller/get-my-order.controller";
import { updateMyOrderHandler } from "../controller/update-my-order.controller";
import { hardDeleteStoreHandler } from "../controller/delete-store.controller";
import authorized from "../../../middlewares/authentication";
import { isAuthorized } from "../../../middlewares/authorized";
import { Role } from "../../auth/models/user.model";
import {
  createStoreSchema,
  storeCategoryParamsSchema,
  storeIdParamSchema,
  storeOrderParamsSchema,
  updateStoreSchema,
} from "../validations/create-store.validation";
import { updateStoreOrderSchema } from "../validations/store-order.validation";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import {
  createStoreProductHandler,
  deleteMyStoreProductHandler,
  getMyStoreProductHandler,
  getStoreProductPublicHandler,
  listMyStoreProductsHandler,
  listStoreProductsPublicHandler,
  updateMyStoreProductHandler,
} from "../products/controllers";
import {
  createStoreProductSchema,
  storeProductParamsSchema,
  updateStoreProductSchema,
} from "../products/validations/store-product.validation";
import getStoreByIdHandler from "../controller/get-store-by-id.controller";
import {
  getStorePaymentSplitsHandler,
  getStoreWalletSummaryHandler,
  getStoreWalletTransactionsHandler,
} from "../../wallet/controllers/wallet.controller";
import {
  createStorePayoutMethodHandler,
  createStorePayoutRequestHandler,
  deleteStorePayoutMethodHandler,
  listStorePayoutMethodsHandler,
  listStorePayoutRequestsHandler,
  updateStorePayoutMethodHandler,
} from "../../wallet/controllers/payout.controller";
import {
  createPayoutMethodSchema,
  createPayoutRequestSchema,
  payoutMethodParamsSchema,
  updatePayoutMethodSchema,
} from "../../wallet/validations/payout.validation";
import { publicHttpCache } from "../../../middlewares/http-cache.middleware";

const storeRouter = Router();

const publicStoreCache = publicHttpCache({
  maxAgeSeconds: 60,
  staleWhileRevalidateSeconds: 120,
});

/* Public */
storeRouter.get("/", publicStoreCache, listAllStores);
storeRouter.get(
  "/category/:categoryId",
  publicStoreCache,
  validateParams(storeCategoryParamsSchema),
  listStoresByCategory,
);

/* Admin & Owner static routes (MUST be before /:storeId) */
storeRouter.get("/admin", authorized, isAuthorized(Role.ADMIN), listAllStores);

storeRouter.get(
  "/my-store",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  getMyStoreByOwnerHandler,
);

/* Public Store */
storeRouter.get(
  "/:storeId",
  publicStoreCache,
  validateParams(storeIdParamSchema),
  getStoreByIdHandler,
);
storeRouter.get(
  "/:storeId/products",
  publicStoreCache,
  validateParams(storeIdParamSchema),
  listStoreProductsPublicHandler,
);
storeRouter.get(
  "/:storeId/products/:productId",
  publicStoreCache,
  validateParams(storeProductParamsSchema),
  getStoreProductPublicHandler,
);

storeRouter.post(
  "/",
  authorized,
  isAuthorized(Role.ADMIN),
  validate(createStoreSchema),
  createStore,
);

/* Store Settings */
storeRouter.patch(
  "/:storeId/manage/settings",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeIdParamSchema),
  validate(updateStoreSchema),
  updateMyStoreHandler,
);

/* Store Dashboard */
storeRouter.get(
  "/:storeId/manage/dashboard",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeIdParamSchema),
  getDashboardHandler,
);

storeRouter.delete(
  "/:storeId/manage/delete",
  authorized,
  isAuthorized(Role.ADMIN),
  validateParams(storeIdParamSchema),
  hardDeleteStoreHandler,
);

/* Store Products Management */
storeRouter.get(
  "/:storeId/manage/products",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeIdParamSchema),
  listMyStoreProductsHandler,
);

storeRouter.get(
  "/:storeId/manage/products/:productId",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeProductParamsSchema),
  getMyStoreProductHandler,
);

storeRouter.post(
  "/:storeId/manage/products",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeIdParamSchema),
  validate(createStoreProductSchema),
  createStoreProductHandler,
);

storeRouter.patch(
  "/:storeId/manage/products/:productId",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeProductParamsSchema),
  validate(updateStoreProductSchema),
  updateMyStoreProductHandler,
);

storeRouter.delete(
  "/:storeId/manage/products/:productId",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeProductParamsSchema),
  deleteMyStoreProductHandler,
);

/* Orders */
storeRouter.get(
  "/:storeId/manage/orders",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeIdParamSchema),
  getMyOrdersHandler,
);

// MUST be mounted before /:storeId/manage/orders/:orderId so "counts" isn't validated as ObjectId.
storeRouter.get(
  "/:storeId/manage/orders/counts",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeIdParamSchema),
  getMyOrdersCountsHandler,
);

storeRouter.get(
  "/:storeId/manage/orders/:orderId",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeOrderParamsSchema),
  getMyOrderHandler,
);

storeRouter.patch(
  "/:storeId/manage/orders/:orderId",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeOrderParamsSchema),
  validate(updateStoreOrderSchema),
  updateMyOrderHandler,
);

/* Store Wallet & Ledger (read-only) */
storeRouter.get(
  "/:storeId/manage/wallet",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN, Role.ACCOUNTING),
  validateParams(storeIdParamSchema),
  getStoreWalletSummaryHandler,
);

storeRouter.get(
  "/:storeId/manage/wallet/transactions",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN, Role.ACCOUNTING),
  validateParams(storeIdParamSchema),
  getStoreWalletTransactionsHandler,
);

storeRouter.get(
  "/:storeId/manage/wallet/splits",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN, Role.ACCOUNTING),
  validateParams(storeIdParamSchema),
  getStorePaymentSplitsHandler,
);

/* Store Payout Methods */
storeRouter.get(
  "/:storeId/manage/payout-methods",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN, Role.ACCOUNTING),
  validateParams(storeIdParamSchema),
  listStorePayoutMethodsHandler,
);

storeRouter.post(
  "/:storeId/manage/payout-methods",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeIdParamSchema),
  validate(createPayoutMethodSchema),
  createStorePayoutMethodHandler,
);

storeRouter.patch(
  "/:storeId/manage/payout-methods/:methodId",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(payoutMethodParamsSchema),
  validate(updatePayoutMethodSchema),
  updateStorePayoutMethodHandler,
);

storeRouter.delete(
  "/:storeId/manage/payout-methods/:methodId",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(payoutMethodParamsSchema),
  deleteStorePayoutMethodHandler,
);

/* Store Payout Requests */
storeRouter.get(
  "/:storeId/manage/payouts",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN, Role.ACCOUNTING),
  validateParams(storeIdParamSchema),
  listStorePayoutRequestsHandler,
);

storeRouter.post(
  "/:storeId/manage/payouts",
  authorized,
  isAuthorized(Role.OWNER, Role.ADMIN),
  validateParams(storeIdParamSchema),
  validate(createPayoutRequestSchema),
  createStorePayoutRequestHandler,
);

export default storeRouter;
