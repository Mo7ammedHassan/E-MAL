import { z } from "zod";

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const EGYPT_MOBILE_REGEX = /^01[0125]\d{8}$/;

const requiredString = (fieldName: string, maxLength: number) =>
  z
    .string()
    .trim()
    .min(1, `${fieldName} is required`)
    .max(maxLength, `${fieldName} is too long`);

export const addressIdParamsSchema = z.object({
  id: z.string().regex(OBJECT_ID_HEX_REGEX, "Invalid address id"),
});

export const createAddressSchema = z.object({
  street: requiredString("street", 200),
  city: requiredString("city", 100),
  distanceMark: requiredString("distanceMark", 200),
  phone: z
    .string()
    .trim()
    .regex(
      EGYPT_MOBILE_REGEX,
      "Phone number must be a valid 11-digit Egyptian mobile number",
    ),
  notes: z.string().trim().max(500, "notes is too long").optional(),
  isDefault: z.boolean().optional(),
});

export const updateAddressSchema = z
  .object({
    street: requiredString("street", 200).optional(),
    city: requiredString("city", 100).optional(),
    distanceMark: requiredString("distanceMark", 200).optional(),
    phone: z
      .string()
      .trim()
      .regex(
        EGYPT_MOBILE_REGEX,
        "Phone number must be a valid 11-digit Egyptian mobile number",
      )
      .optional(),
    notes: z.string().trim().max(500, "notes is too long").optional(),
  })
  .refine(
    (data) =>
      data.street !== undefined ||
      data.city !== undefined ||
      data.distanceMark !== undefined ||
      data.phone !== undefined ||
      data.notes !== undefined,
    {
      message: "At least one field is required",
    },
  );

export const setDefaultAddressSchema = z.object({
  isDefault: z.boolean().optional(),
});
