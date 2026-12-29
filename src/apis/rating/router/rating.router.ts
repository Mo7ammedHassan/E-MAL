import { Router } from "express";
import authorized from "../../../middlewares/authentication";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import {
  createRatingSchema,
  ratingIdParamsSchema,
  ratingProductParamsSchema,
  ratingStoreParamsSchema,
  updateRatingSchema,
} from "../validations/rating.validation";
import {
  createRatingHandler,
  deleteRatingHandler,
  listMyRatingsHandler,
  listProductRatingsHandler,
  listStoreRatingsHandler,
  updateRatingHandler,
} from "../controllers/rating.controller";

const ratingRouter = Router();

ratingRouter.get(
  "/store/:storeId",
  validateParams(ratingStoreParamsSchema),
  listStoreRatingsHandler,
);
ratingRouter.get(
  "/product/:productId",
  validateParams(ratingProductParamsSchema),
  listProductRatingsHandler,
);

ratingRouter.use(authorized);

ratingRouter.get("/my", listMyRatingsHandler);
ratingRouter.post("/", validate(createRatingSchema), createRatingHandler);
ratingRouter.patch(
  "/:id",
  validateParams(ratingIdParamsSchema),
  validate(updateRatingSchema),
  updateRatingHandler,
);
ratingRouter.delete(
  "/:id",
  validateParams(ratingIdParamsSchema),
  deleteRatingHandler,
);

export default ratingRouter;
