import { z } from "zod";
export const forgotPasswordSchema = z.object({
  email: z
    .email({ message: "Invalid email format" })
    .max(254, "Email is too long")
    .transform((v) => v.trim().toLowerCase()),
});

export default forgotPasswordSchema;
