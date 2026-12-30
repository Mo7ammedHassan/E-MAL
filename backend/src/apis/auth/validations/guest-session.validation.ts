import { z } from "zod";

export const mergeGuestSessionSchema = z.object({
  guestToken: z.string().trim().min(16).max(256).optional(),
});
