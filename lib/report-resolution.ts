export type ReportAction = "delete" | "ban" | "no_violation";
export type ReportResolution = { reportId: string; action: ReportAction; notes?: string };

export function parseReportResolution(body: unknown): ReportResolution | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((key) => !["reportId", "action", "notes"].includes(key))) return null;
  if (
    typeof value.reportId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.reportId)
  )
    return null;
  if (typeof value.action !== "string" || !["delete", "ban", "no_violation"].includes(value.action))
    return null;
  if (
    value.notes !== undefined &&
    (typeof value.notes !== "string" || [...value.notes].length > 2000)
  )
    return null;
  return {
    reportId: value.reportId,
    action: value.action as ReportAction,
    ...(value.notes === undefined
      ? {}
      : { notes: (value.notes as string).replace(/^ +| +$/g, "") }),
  };
}
