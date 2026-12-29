import { Request, Response, NextFunction } from "express";
import AppError from "../../../utils/app-error";
import { addItemToWishList } from "../services/add-wishlist-item.service";
import { resolveOwnerFromRequest } from "../../../utils/cart-owner.util";

const addWishItem: any = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const owner = resolveOwnerFromRequest(req);
    const variantId = String(req.body.variantId);
    if (!variantId) throw new AppError("variantId is required", 400);
    await addItemToWishList({ owner, variantId });
    res.status(200).json({ status: "success", message: "Item added to wishlist successfully" });
  } catch (err: any) {
    next(err);
  }
};

export default addWishItem;
