import { z } from "zod";

const uuid = z.string().uuid();
const text = (length: number) =>
  z
    .string()
    .max(length)
    .refine((s) => !s.includes("\0"));
const fields = z
  .object({
    title: text(200),
    content: text(5000),
    visibility: z.enum(["free", "subscribers", "ppv"]),
    priceCents: z.number().int().min(100).max(2147483647).nullable(),
    previewEnabled: z.boolean(),
    watermarkEnabled: z.boolean(),
    tagIds: z
      .array(uuid)
      .max(5)
      .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length),
  })
  .strict();

function validDraft(value: z.infer<typeof fields>) {
  return (
    Boolean(value.title.trim() || value.content.trim()) &&
    (value.visibility === "ppv" || value.priceCents === null)
  );
}

export const saveCreatorDraft = fields.extend({ version: uuid.nullable() }).refine(validDraft);
export const deleteCreatorDraft = z.object({ version: uuid }).strict();
const saved = fields.extend({ version: uuid }).refine(validDraft);
export type CreatorDraft = z.infer<typeof saved>;

export function parseCreatorDraft(value: unknown): CreatorDraft {
  return saved.parse(value);
}
