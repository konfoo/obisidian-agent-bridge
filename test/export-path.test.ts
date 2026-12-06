import { describe, expect, it } from "vitest";
import { exportBaseName, exportFolderPath, exportTimestamp } from "../src/export-path";

describe("export paths", () => {
  it("normalizes the configured folder to a safe vault path", () => {
    expect(exportFolderPath(" Agent Bridge/Chats ")).toBe("Agent Bridge/Chats");
    expect(exportFolderPath("/Agent Bridge//Chats/")).toBe("Agent Bridge/Chats");
    expect(exportFolderPath("../outside")).toBe("outside");
    expect(exportFolderPath("C:\\Users\\me")).toBe("C/Users/me");
    expect(exportFolderPath("")).toBe("Agent Bridge");
  });

  it("makes a filename-safe base from the title", () => {
    expect(exportBaseName('Fix: "beta" #1 [draft]')).toBe("Fix beta 1 draft");
    expect(exportBaseName("a/b\\c")).toBe("a b c");
    expect(exportBaseName("   ")).toBe("会話");
  });

  it("formats a local timestamp", () => {
    expect(exportTimestamp(new Date(2026, 11, 6, 15, 30))).toBe("2026-12-06 1530");
  });
});
