import { MAX_MEDIA_FILES, pendingMediaUrl, validateFile } from "./media-contract";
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

const uniqueIds = (ids: string[]) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length;
export const saveCreatorDraft = fields
  .extend({
    version: uuid.nullable(),
    uploadIds: z
      .array(uuid.transform((id) => id.toLowerCase()))
      .max(MAX_MEDIA_FILES)
      .refine(uniqueIds)
      .optional(),
  })
  .refine(validDraft);

// Only accept metadata projected by the database, never client-supplied storage paths.
const attachment = z
  .object({
    uploadId: uuid,
    url: z.string(),
    type: z.enum(["image", "video"]),
    fileName: text(255).refine((name) => !!name.trim()),
    fileSize: z.number(),
    mimeType: z.string(),
  })
  .strict()
  .refine(
    (file) =>
      file.url === pendingMediaUrl(file.uploadId) &&
      file.mimeType.startsWith(file.type + "/") &&
      validateFile({ type: file.mimeType, size: file.fileSize }).valid
  );

export const deleteCreatorDraft = z.object({ version: uuid }).strict();
const saved = fields
  .extend({
    version: uuid,
    mediaFiles: z
      .array(attachment)
      .max(MAX_MEDIA_FILES)
      .refine((files) => uniqueIds(files.map((file) => file.uploadId)))
      .optional(),
  })
  .refine(validDraft);
export type CreatorDraft = z.infer<typeof saved>;

export function parseCreatorDraft(value: unknown): CreatorDraft {
  return saved.parse(value);
}
