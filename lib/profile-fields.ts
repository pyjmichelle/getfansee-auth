import { z } from "zod";

/** Existing profile columns; omitted values are unchanged, null/empty values clear them. */
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

const avatarUrl = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (value) => {
      if (value === "") return true;
      try {
        const url = new URL(value);
        return (
          (url.protocol === "https:" || url.protocol === "http:") &&
          !url.username &&
          !url.password
        );
      } catch {
        return false;
      }
    },
    { message: "Avatar must be an absolute HTTP or HTTPS URL" }
  )
  .nullable()
  .optional();

// Zod strips unknown keys. Privileged fields never reach the persistence layer.
export const generalProfileSchema = z.object({
  display_name: optionalText(80),
  bio: optionalText(1000),
  avatar_url: avatarUrl,
});

// Category remains exclusive to the existing creator update endpoint.
export const creatorProfileSchema = generalProfileSchema.extend({
  category: optionalText(40),
});

export type GeneralProfileFields = z.infer<typeof generalProfileSchema>;
export type CreatorProfileFields = z.infer<typeof creatorProfileSchema>;
