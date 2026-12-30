import { Request, Response, NextFunction } from "express";
import * as cartService from "../services/cart.service";
import { resolveOwnerFromRequest } from "../../../utils/cart-owner.util";

const clearCart: any = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const owner = resolveOwnerFromRequest(req);
    await cartService.clearUserCart(owner);
    res.status(200).json({ status: "success", message: "Cart cleared" });
  } catch (err: any) {
    next(err);
  }
};

export default clearCart;
