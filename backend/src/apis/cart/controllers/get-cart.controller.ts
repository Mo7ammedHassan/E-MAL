import { Request, Response, NextFunction } from "express";
import * as cartService from "../services/cart.service";
import { resolveOwnerFromRequest } from "../../../utils/cart-owner.util";

const getCart: any = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const owner = resolveOwnerFromRequest(req);
    const cart = await cartService.getUserCart(owner);
    res.status(200).json({ status: "success", data: cart });
  } catch (err: any) {
    next(err);
  }
};

export default getCart;
