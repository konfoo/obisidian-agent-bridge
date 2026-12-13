import moment from "moment";
import { describe, expect, it } from "vitest";
import {
  type MomentLike,
  DEFAULT_EXPORT_FILENAME,
  DEFAULT_EXPORT_FOLDER,
  resolveExportDestination,
  sanitizeSessionName,
} from "../src/export-template";

const date = new Date(2026, 11, 6, 15, 30, 0);
const factory = (value: Date): MomentLike => moment(value) as unknown as MomentLike;
const context = { date, session: "Test chat", moment: factory };

describe("export templates", () => {
  it("resolves the default folder and filename", () => {
    const result = resolveExportDestination(DEFAULT_EXPORT_FOLDER, DEFAULT_EXPORT_FILENAME, context);
    expect(result).toMatchObject({
      folder: "Agent Bridge",
      filename: "2026-12-06_15-30_Test chat.md",
      path: "Agent Bridge/2026-12-06_15-30_Test chat.md",
      errors: [],
    });
  });

  it("applies date shifts and boundaries before the Moment format", () => {
    const result = resolveExportDestination(
      "{{date:YYYY}}/{{date:MM}}",
      "{{date+1w<startOf=week>:YYYY-MM-DD}}_{{session}}.md",
      context,
    );
    expect(result.folder).toBe("2026/12");
    expect(result.filename).toBe(`${moment(date).add(1, "weeks").startOf("week").format("YYYY-MM-DD")}_Test chat.md`);
    expect(result.errors).toEqual([]);
  });

  it("applies shifts before boundaries regardless of their order", () => {
    const shiftedFirst = resolveExportDestination("", "{{date+1d<startOf=week>:YYYY-MM-DD}}.md", context);
    const boundaryFirst = resolveExportDestination("", "{{date<startOf=week>+1d:YYYY-MM-DD}}.md", context);
    expect(boundaryFirst.filename).toBe(shiftedFirst.filename);
    expect(shiftedFirst.filename).toBe(`${moment(date).add(1, "days").startOf("week").format("YYYY-MM-DD")}.md`);
  });

  it("uses the default date format when none is given", () => {
    expect(resolveExportDestination("", "{{date}}.md", context).filename).toBe("2026-12-06.md");
  });

  it("supports time variables", () => {
    const result = resolveExportDestination("", "{{current_date:YYYY-MM-DD}}_{{time:HH-mm-ss}}.md", context);
    expect(result.filename).toBe("2026-12-06_15-30-00.md");
  });

  it("reports unknown variables and malformed date modifiers", () => {
    const unknown = resolveExportDestination("Agent Bridge", "{{mood}}.md", context);
    expect(unknown.errors).toContainEqual({
      field: "filename",
      code: "unknownVariable",
      params: { body: "mood" },
    });

    const modifier = resolveExportDestination("Agent Bridge", "{{date+1x}}.md", context);
    expect(modifier.errors[0]).toMatchObject({ field: "filename", code: "invalidModifier" });
  });

  it("replaces characters Obsidian forbids and keeps nested folders", () => {
    const separator = resolveExportDestination("Agent Bridge", "{{date:YYYY/MM}}/note.md", context);
    expect(separator.filename).toBe("2026-12-note.md");
    expect(separator.errors).toEqual([]);

    const nested = resolveExportDestination("Agent Bridge/{{date:YYYY}}/{{date:MM}}", "note.md", context);
    expect(nested.folder).toBe("Agent Bridge/2026/12");
    expect(nested.errors).toEqual([]);
  });

  it("adds .md when missing and rejects another extension", () => {
    expect(resolveExportDestination("Agent Bridge", "note", context).filename).toBe("note.md");
    expect(resolveExportDestination("Agent Bridge", "note.txt", context).errors).toContainEqual({
      field: "filename",
      code: "missingMarkdownExtension",
    });
  });

  it("sanitizes the session name for a path segment", () => {
    expect(sanitizeSessionName('a/b:c*"d"')).toBe("a b c d");
    expect(sanitizeSessionName("   ")).toBe("Session");
  });

  it("detects unclosed braces", () => {
    const result = resolveExportDestination("Agent Bridge", "{{date:YYYY}.md", context);
    expect(result.errors.some((error) => error.code === "unclosedBraces")).toBe(true);
  });
});
