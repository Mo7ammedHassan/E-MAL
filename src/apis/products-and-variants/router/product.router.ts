import { Router } from "express";
import listProducts from "../controllers/list-products.controller";
import getProductBySlug from "../controllers/get-product-by-slug.controller";
import { publicHttpCache } from "../../../middlewares/http-cache.middleware";

const productRouter = Router();

// public endpoints
const catalogCache = publicHttpCache({
  maxAgeSeconds: 60,
  staleWhileRevalidateSeconds: 120,
});
productRouter.get("/", catalogCache, listProducts);
productRouter.get("/:slug", catalogCache, getProductBySlug);

// protected endpoints

export default productRouter;
