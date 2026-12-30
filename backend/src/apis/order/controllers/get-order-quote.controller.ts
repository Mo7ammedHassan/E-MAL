import { NextFunction, Request, RequestHandler, Response } from "express";
import AppError from "../../../utils/app-error";
import { orderQuoteQuerySchema } from "../validations/create-order.validation";
import { getOrderQuote } from "../services/get-order-quote.service";

export const getOrderQuoteHandler: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError("Unauthorized", 401);

    const { addressId } = orderQuoteQuerySchema.parse(req.query);
    const quote = await getOrderQuote({ userId: String(userId), addressId });

    res.status(200).json({
      status: "success",
      data: quote,
    });
  } catch (err: any) {
    next(err);
  }
};
