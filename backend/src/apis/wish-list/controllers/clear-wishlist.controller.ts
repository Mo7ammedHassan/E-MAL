import { Request, Response, NextFunction } from "express";
import { clearUserWishList } from "../services/clear-wishlist.service";
import { resolveOwnerFromRequest } from "../../../utils/cart-owner.util";

const clearWishList: any = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const owner = resolveOwnerFromRequest(req);
    await clearUserWishList(owner);
    res.status(200).json({ status: "success", message: "Wishlist cleared" });
  } catch (err: any) {
    next(err);
  }
};

export default clearWishList;
