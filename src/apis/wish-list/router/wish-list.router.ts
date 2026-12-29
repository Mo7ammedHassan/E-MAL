import { Router } from "express";
import authOrGuest from "../../../middlewares/auth-or-guest";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import getWishList from "../controllers/get-wishlist.controller";
import addWishItem from "../controllers/add-wishlist-item.controller";
import removeWishItem from "../controllers/remove-wishlist.controller";
import clearWishList from "../controllers/clear-wishlist.controller";
import {
  addSchema,
  wishListVariantParamsSchema,
} from "../validation/add-item";

const wishRouter = Router();

wishRouter.use(authOrGuest);

wishRouter.get("/", getWishList);
wishRouter.post("/item", validate(addSchema), addWishItem);
wishRouter.delete(
  "/item/:variantId",
  validateParams(wishListVariantParamsSchema),
  removeWishItem,
);
wishRouter.delete("/", clearWishList);

export default wishRouter;
