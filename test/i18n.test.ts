import { afterEach, describe, expect, it } from "vitest";
import { resolveLanguage, setLanguage, strings } from "../src/i18n";
import { validateTaskRequest } from "../src/api/validate";
import { formatButtonBlockError } from "../src/ui/button-block-text";
import { formatExportTemplateError } from "../src/ui/export-template-text";
import { displayTextOf } from "../src/ui/message-text";

afterEach(() => {
  setLanguage("en");
});

describe("language resolution", () => {
  it("selects Japanese for Japanese language values", () => {
    expect(resolveLanguage("ja")).toBe("ja");
    expect(resolveLanguage("ja-JP")).toBe("ja");
    expect(resolveLanguage("JA")).toBe("ja");
  });

  it("defaults to English", () => {
    expect(resolveLanguage("en")).toBe("en");
    expect(resolveLanguage("en-GB")).toBe("en");
    expect(resolveLanguage("fr")).toBe("en");
    expect(resolveLanguage(undefined)).toBe("en");
  });
});

describe("catalog switching", () => {
  it("updates the live strings binding", () => {
    expect(strings.status.idle).toBe("Idle");
    setLanguage("ja");
    expect(strings.status.idle).toBe("待機中");
    setLanguage("en");
    expect(strings.status.idle).toBe("Idle");
  });

  it("uses English plural forms", () => {
    expect(strings.status.autoApprovalCount(1)).toBe("1 auto-approval");
    expect(strings.status.autoApprovalCount(2)).toBe("2 auto-approvals");
    expect(strings.history.results(1)).toBe("1 result");
    expect(strings.history.results(2)).toBe("2 results");
  });

  it("uses a single Japanese form", () => {
    setLanguage("ja");
    expect(strings.status.autoApprovalCount(1)).toBe("自動承認 1件");
    expect(strings.status.autoApprovalCount(2)).toBe("自動承認 2件");
    expect(strings.history.results(2)).toBe("2件");
  });
});

describe("localized rendering helpers", () => {
  it("formats button-block errors in English and Japanese", () => {
    const error = { code: "configLocked" as const, params: { key: "mode" } };
    expect(formatButtonBlockError(error)).toBe("mode cannot be changed in a task.");
    setLanguage("ja");
    expect(formatButtonBlockError(error)).toBe("mode はタスクでは変更できません。");
  });

  it("formats export-template errors in English and Japanese", () => {
    const error = { field: "filename" as const, code: "unknownVariable" as const, params: { body: "mood" } };
    expect(formatExportTemplateError(error)).toBe('Unknown variable "{{mood}}".');
    setLanguage("ja");
    expect(formatExportTemplateError(error)).toBe("変数「{{mood}}」を解釈できません。");
  });

  it("localizes attachment markers for display", () => {
    const content = [{ type: "resource" as const, resource: { uri: "obsidian://note/Note.md" } }];
    expect(displayTextOf(content)).toBe("[Attachment: Note]");
    setLanguage("ja");
    expect(displayTextOf(content)).toBe("[添付: Note]");
  });

  it("localizes the tool error label for English and Japanese", () => {
    expect(strings.tool.errorLabel).toBe("Error");
    setLanguage("ja");
    expect(strings.tool.errorLabel).toBe("エラー");
  });

  it("keeps API errors in English", () => {
    setLanguage("ja");
    expect(validateTaskRequest({ prompt: "" })).toBe("Specify what to run in prompt.");
    expect(validateTaskRequest({ prompt: "x", config: { mode: "agent" } })).toBe("mode cannot be changed in a task.");
  });
});
