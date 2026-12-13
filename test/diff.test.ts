import { describe, expect, it } from "vitest";
import { classifyPatch } from "../src/ui/diff";
import { resourceLabel, textOf } from "../src/session/state";

describe("diff rendering helpers", () => {
  it("classifies git patch lines", () => {
    const lines = classifyPatch("diff --git /a /a\n@@ -1 +1 @@\n-old\n+new\n same");
    expect(lines.map((line) => line.kind)).toEqual(["meta", "hunk", "remove", "add", "context"]);
    expect(lines[3]?.text).toBe("+new");
  });
});

describe("resource labels", () => {
  it("shows the note name for attachments", () => {
    expect(resourceLabel("obsidian://note/%E3%83%86%E3%82%B9%E3%83%88%E3%83%8E%E3%83%BC%E3%83%88.md")).toBe("テストノート");
    expect(textOf([{ type: "resource", resource: { uri: "obsidian://note/Note.md" } }])).toBe("[attachment: Note]");
  });
});
