import { Router } from "express";
import validate from "../../../middlewares/validate-body.middleware";
import validateParams from "../../../middlewares/validate-params.middleware";
import authorized from "../../../middlewares/authentication";
import { isAuthorized } from "../../../middlewares/authorized";
import { Role } from "../../auth/models/user.model";
import {
  categoryIdParamsSchema,
  createCategorySchema,
  updateCategorySchema,
  replaceCategorySchema,
} from "../validations/category.validation";
import {
  listCategories,
  getCategory,
  createCategory,
  updateCategoryHandler,
  replaceCategoryHandler,
  getCategoryUsage,
  deleteCategory,
} from "../controllers/category.controller";
import { publicHttpCache } from "../../../middlewares/http-cache.middleware";

const categoryRouter = Router();

/**
 * Public routes (no auth required)
 */
const publicCategoryCache = publicHttpCache({
  maxAgeSeconds: 120,
  staleWhileRevalidateSeconds: 300,
});

categoryRouter.get("/", publicCategoryCache, listCategories);

/**
 * Specific routes (before :id routes)
 */
categoryRouter.get(
  "/:id/usage",
  authorized,
  isAuthorized(Role.ADMIN),
  validateParams(categoryIdParamsSchema),
  getCategoryUsage,
);

/**
 * Generic routes by ID
 */
categoryRouter.get(
  "/:id",
  publicCategoryCache,
  validateParams(categoryIdParamsSchema),
  getCategory,
);

/**
 * Admin only routes
 */
categoryRouter.post(
  "/",
  authorized,
  isAuthorized(Role.ADMIN),
  validate(createCategorySchema),
  createCategory,
);

categoryRouter.patch(
  "/:id",
  authorized,
  isAuthorized(Role.ADMIN),
  validateParams(categoryIdParamsSchema),
  validate(updateCategorySchema),
  updateCategoryHandler,
);

categoryRouter.post(
  "/:id/replace",
  authorized,
  isAuthorized(Role.ADMIN),
  validateParams(categoryIdParamsSchema),
  validate(replaceCategorySchema),
  replaceCategoryHandler,
);

categoryRouter.delete(
  "/:id",
  authorized,
  isAuthorized(Role.ADMIN),
  validateParams(categoryIdParamsSchema),
  deleteCategory,
);

export default categoryRouter;
