import { Router } from "express";
import authOrGuest from "../../../middlewares/auth-or-guest";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import {
  addCartItemSchema,
  cartVariantParamsSchema,
  decreaseCartItemSchema,
} from "../validations/cart.validation";
import getCart from "../controllers/get-cart.controller";
import addCartItem from "../controllers/add-cart-item.controller";
import decreaseCartItem from "../controllers/decrease-cart-item.controller";
import removeCartItem from "../controllers/remove-cart-item.controller";
import clearCart from "../controllers/clear-cart.controller";

const cartRouter = Router();

// Supports both authenticated users and active guest sessions.
cartRouter.use(authOrGuest);

cartRouter.get("/", getCart);
cartRouter.post("/item", validate(addCartItemSchema), addCartItem);
cartRouter.patch(
  "/item/:variantId/decrease",
  validateParams(cartVariantParamsSchema),
  validate(decreaseCartItemSchema),
  decreaseCartItem,
);
// Backward-compatible alias for previous plural path.
cartRouter.patch(
  "/items/:variantId/decrease",
  validateParams(cartVariantParamsSchema),
  validate(decreaseCartItemSchema),
  decreaseCartItem,
);
cartRouter.delete(
  "/item/:variantId",
  validateParams(cartVariantParamsSchema),
  removeCartItem,
);
cartRouter.delete("/", clearCart);

export default cartRouter;
