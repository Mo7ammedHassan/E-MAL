import { z } from "zod";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

export const assignDeliverySchema = z.object({
  riderId: z
    .string()
    .trim()
    .regex(OBJECT_ID_HEX_REGEX, "Invalid riderId")
    .optional(),
});

export const reassignDeliverySchema = z.object({
  riderId: z
    .string()
    .trim()
    .regex(OBJECT_ID_HEX_REGEX, "Invalid riderId")
    .nullable(),
});

export type AssignDeliveryInput = z.infer<typeof assignDeliverySchema>;
export type ReassignDeliveryInput = z.infer<typeof reassignDeliverySchema>;
