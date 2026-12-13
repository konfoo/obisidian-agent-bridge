export const DEFAULT_EXPORT_FOLDER = "Agent Bridge";
export const DEFAULT_EXPORT_FILENAME = "{{date:YYYY-MM-DD_HH:mm}}_{{session}}.md";

export interface MomentLike {
  add(amount: number, unit: string): MomentLike;
  startOf(unit: string): MomentLike;
  endOf(unit: string): MomentLike;
  format(format: string): string;
}

export type MomentFactory = (date: Date) => MomentLike;

export interface ExportTemplateContext {
  date: Date;
  session: string;
  moment: MomentFactory;
}

export type ExportTemplateField = "folder" | "filename";

export type ExportTemplateErrorCode =
  | "unclosedBraces"
  | "invalidUnit"
  | "invalidBoundary"
  | "invalidModifier"
  | "unknownVariable"
  | "emptyFilename"
  | "missingMarkdownExtension";

export interface ExportTemplateError {
  field: ExportTemplateField;
  code: ExportTemplateErrorCode;
  params?: Record<string, string>;
}

export interface ExportDestination {
  folder: string;
  filename: string;
  path: string;
  errors: ExportTemplateError[];
}

interface TemplateIssue {
  code: ExportTemplateErrorCode;
  params?: Record<string, string>;
}

const SHIFT_UNITS: Record<string, string> = {
  y: "years",
  q: "quarters",
  m: "months",
  w: "weeks",
  d: "days",
  h: "hours",
};

const BOUNDARY_UNITS = new Set(["decade", "year", "quarter", "month", "week", "day", "hour"]);

/** A session title reduced to characters that are safe in a vault path segment. */
export function sanitizeSessionName(value: string): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|#^\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || "Session";
}

function variableMatches(template: string): {
  matches: { raw: string; body: string; start: number; end: number }[];
  issues: TemplateIssue[];
} {
  const matches: { raw: string; body: string; start: number; end: number }[] = [];
  let masked = "";
  let last = 0;
  const pattern = /\{\{([\s\S]*?)\}\}/g;
  for (let match = pattern.exec(template); match; match = pattern.exec(template)) {
    const start = match.index;
    const end = pattern.lastIndex;
    matches.push({ raw: match[0], body: match[1] ?? "", start, end });
    masked += template.slice(last, start) + " ".repeat(match[0].length);
    last = end;
  }
  masked += template.slice(last);
  const issues: TemplateIssue[] = [];
  if (masked.includes("{{") || masked.includes("}}")) issues.push({ code: "unclosedBraces" });
  return { matches, issues };
}

function dateValue(
  expression: string,
  kind: "date" | "time",
  context: ExportTemplateContext,
): { value?: string; issue?: TemplateIssue } {
  let rest = expression.slice(kind === "date" ? "date".length : "time".length);
  const colon = rest.indexOf(":");
  const modifiers = colon >= 0 ? rest.slice(0, colon) : rest;
  const format = colon >= 0 ? rest.slice(colon + 1) : "";

  const shifts: { amount: number; unit: string }[] = [];
  const boundaries: { kind: "startOf" | "endOf"; unit: string }[] = [];
  let remaining = modifiers;
  while (remaining.length > 0) {
    const shift = /^([+-])(\d+)([yqmwdh])/.exec(remaining);
    if (shift) {
      const unit = SHIFT_UNITS[shift[3] ?? ""];
      if (!unit) {
        return { issue: { code: "invalidUnit", params: { unit: shift[3] ?? "" } } };
      }
      shifts.push({ amount: (shift[1] === "-" ? -1 : 1) * Number(shift[2]), unit });
      remaining = remaining.slice(shift[0].length);
      continue;
    }
    const boundary = /^<(startOf|endOf)=([a-zA-Z]+)>/.exec(remaining);
    if (boundary) {
      if (!BOUNDARY_UNITS.has(boundary[2] ?? "")) {
        return { issue: { code: "invalidBoundary", params: { boundary: boundary[2] ?? "" } } };
      }
      boundaries.push({ kind: boundary[1] as "startOf" | "endOf", unit: boundary[2] ?? "" });
      remaining = remaining.slice(boundary[0].length);
      continue;
    }
    return { issue: { code: "invalidModifier", params: { modifier: remaining } } };
  }

  let value = context.moment(context.date);
  for (const shift of shifts) value = value.add(shift.amount, shift.unit);
  for (const boundary of boundaries) {
    value = boundary.kind === "startOf" ? value.startOf(boundary.unit) : value.endOf(boundary.unit);
  }
  const actualFormat = format || (kind === "date" ? "YYYY-MM-DD" : "HH:mm");
  return { value: value.format(actualFormat) };
}

function substitute(
  template: string,
  context: ExportTemplateContext,
): { value: string; issues: TemplateIssue[] } {
  const { matches, issues } = variableMatches(template);
  let value = "";
  let cursor = 0;
  for (const match of matches) {
    value += template.slice(cursor, match.start);
    cursor = match.end;
    const body = match.body.trim();
    if (body === "session") {
      value += sanitizeSessionName(context.session);
      continue;
    }
    const dateLike = /^(current_date|current_time|date|time)([\s\S]*)$/.exec(body);
    if (dateLike) {
      const kind = dateLike[1] === "time" || dateLike[1] === "current_time" ? "time" : "date";
      const resolved = dateValue(`${kind === "date" ? "date" : "time"}${dateLike[2] ?? ""}`, kind, context);
      if (resolved.issue) issues.push(resolved.issue);
      value += resolved.value ?? match.raw;
      continue;
    }
    issues.push({ code: "unknownVariable", params: { body } });
    value += match.raw;
  }
  value += template.slice(cursor);
  return { value, issues };
}

function normalizeFolder(value: string): string {
  const parts = value
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim().replace(/[:*?"<>|]/g, "-").replace(/\s+/g, " ").trim())
    .filter((part) => part && part !== "." && part !== "..");
  return parts.join("/") || DEFAULT_EXPORT_FOLDER;
}

/** Resolves folder and filename templates into a vault path and validation errors. */
export function resolveExportDestination(
  folderTemplate: string,
  filenameTemplate: string,
  context: ExportTemplateContext,
): ExportDestination {
  const folder = substitute(folderTemplate || DEFAULT_EXPORT_FOLDER, context);
  const filename = substitute(filenameTemplate || DEFAULT_EXPORT_FILENAME, context);
  const errors: ExportTemplateError[] = [
    ...folder.issues.map((issue) => ({ field: "folder" as const, ...issue })),
    ...filename.issues.map((issue) => ({ field: "filename" as const, ...issue })),
  ];

  const normalizedFolder = normalizeFolder(folder.value);
  let name = filename.value
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) {
    errors.push({ field: "filename", code: "emptyFilename" });
  } else if (!/\.md$/i.test(name)) {
    if (/\.[a-z0-9]{1,5}$/i.test(name)) {
      errors.push({ field: "filename", code: "missingMarkdownExtension" });
    } else {
      name += ".md";
    }
  }

  return {
    folder: normalizedFolder,
    filename: name,
    path: name ? `${normalizedFolder}/${name}` : "",
    errors,
  };
}
