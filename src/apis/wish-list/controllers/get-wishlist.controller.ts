import { Request, Response, NextFunction } from "express";
import { getUserWishList } from "../services/get-wishlist.service";
import { resolveOwnerFromRequest } from "../../../utils/cart-owner.util";

const getWishList: any = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const owner = resolveOwnerFromRequest(req);
    const list = await getUserWishList(owner);
    res.status(200).json({ status: "success", data: list });
  } catch (err: any) {
    next(err);
  }
};

export default getWishList;
