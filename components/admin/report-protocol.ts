import { z } from "zod";

const reportSchema = z.object({
  id: z.string().uuid(),
  reporter_id: z.string().uuid(),
  reported_type: z.enum(["post", "user", "comment"]),
  reported_id: z.string().uuid(),
  reason: z.string(),
  description: z.string().nullable(),
  status: z.literal("pending"),
  created_at: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  reporter: z
    .object({
      display_name: z.string().nullish(),
      avatar_url: z.string().nullish(),
    })
    .nullish(),
});

export type Report = z.infer<typeof reportSchema>;
export type ResolutionAction = "delete" | "ban" | "no_violation";

export function canResolveReport(type: Report["reported_type"], action: ResolutionAction) {
  return (
    action === "no_violation" ||
    (type === "post" && action === "delete") ||
    (type === "user" && action === "ban")
  );
}

export async function readReports(response: Response): Promise<Report[]> {
  if (!response.ok) throw new Error(reportRequestError(response.status));
  const body: unknown = await response.json().catch(() => null);
  const parsed = z.object({ reports: z.array(reportSchema) }).safeParse(body);
  if (!parsed.success) throw new Error("The reports response was invalid. Please retry.");
  return parsed.data.reports;
}

export async function readResolution(response: Response): Promise<void> {
  if (!response.ok) throw new Error(reportRequestError(response.status));
  const body: unknown = await response.json().catch(() => null);
  if (response.status !== 200 || !z.object({ success: z.literal(true) }).safeParse(body).success) {
    throw new Error("The resolution was not confirmed. Refresh reports before trying again.");
  }
}

export function reportRequestError(status: number): string {
  switch (status) {
    case 400:
      return "This resolution is invalid. Check the action and notes, then retry.";
    case 401:
      return "Your session has expired. Sign in again to continue.";
    case 403:
      return "You no longer have permission to review reports.";
    case 404:
      return "This report is no longer available. Refresh the reports list.";
    case 409:
      return "This report has already been handled. Refresh the reports list.";
    default:
      return "Reports are temporarily unavailable. Please retry.";
  }
}

/** Each inbox owns its requests. Aborts also invalidate callbacks if a transport ignores abort. */
export class ReportRequests {
  private load: AbortController | null = null;
  private mutation: AbortController | null = null;

  beginLoad() {
    this.load?.abort();
    this.load = new AbortController();
    return this.load;
  }

  beginMutation() {
    if (this.mutation) return null;
    this.load?.abort();
    this.mutation = new AbortController();
    return this.mutation;
  }

  finishMutation(request: AbortController) {
    if (this.mutation === request) this.mutation = null;
  }

  cancel() {
    this.load?.abort();
    this.mutation?.abort();
    this.mutation = null;
  }
}
