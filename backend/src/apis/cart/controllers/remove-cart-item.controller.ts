import { Request, Response, NextFunction } from "express";
import * as cartService from "../services/cart.service";
import AppError from "../../../utils/app-error";
import { resolveOwnerFromRequest } from "../../../utils/cart-owner.util";

const removeCartItem: any = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const owner = resolveOwnerFromRequest(req);
    const variantId = String(req.params.variantId);
    if (!variantId) throw new AppError("variantId is required", 400);

    await cartService.removeCartItem(owner, variantId);
    res.status(200).json({ status: "success", message: "Item removed from cart successfully" });
  } catch (err: any) {
    next(err);
  }
};

export default removeCartItem;
