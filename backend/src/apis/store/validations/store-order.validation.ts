import { z } from "zod";
import { STORE_ORDER_FILTER_VIEWS } from "../services/store-order-workspace.util";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const storeOrdersQuerySchema = z.object({
  view: z.enum(STORE_ORDER_FILTER_VIEWS).optional(),
});

export const updateStoreOrderSchema = z
  .object({
    status: z.enum(["preparing", "ready", "rejected"]).optional(),
    rejectionReason: z.string().trim().min(1).max(500).optional(),
    missingItems: z
      .array(
        z.object({
          orderItemId: z
            .string()
            .trim()
            .regex(OBJECT_ID_HEX_REGEX, "Invalid orderItemId"),
          reason: z.string().trim().min(1).max(300),
        }),
      )
      .min(1)
      .max(100, "Cannot report more than 100 missing items")
      .optional(),
  })
  .superRefine((data, ctx) => {
    const hasRejectionDetails =
      Boolean(data.rejectionReason) ||
      Boolean(data.missingItems && data.missingItems.length > 0);
    const inferredStatus =
      data.status || (hasRejectionDetails ? "rejected" : undefined);

    if (!inferredStatus) {
      ctx.addIssue({
        code: "custom",
        path: ["status"],
        message: "Provide status, rejectionReason, or missingItems",
      });
      return;
    }

    if (inferredStatus === "rejected" && !hasRejectionDetails) {
      ctx.addIssue({
        code: "custom",
        path: ["rejectionReason"],
        message:
          "rejectionReason or missingItems is required when status is rejected",
      });
    }

    if (inferredStatus !== "rejected" && hasRejectionDetails) {
      ctx.addIssue({
        code: "custom",
        path: ["rejectionReason"],
        message:
          "rejectionReason and missingItems can only be used when rejecting an order",
      });
    }
  });

export type UpdateStoreOrderInput = z.infer<typeof updateStoreOrderSchema>;
