import { describe, expect, it } from "vitest";
import { resolveVaultPathCandidate } from "../src/export-paths";

describe("vault path candidate resolution", () => {
  it("accepts an absolute path inside the vault", () => {
    expect(resolveVaultPathCandidate("/vault/Notes/A.md", "/vault")).toEqual({
      vaultPath: "Notes/A.md",
      absolutePath: "/vault/Notes/A.md",
    });
  });

  it("rejects an absolute path outside the vault", () => {
    expect(resolveVaultPathCandidate("/other/Notes/A.md", "/vault")).toBeUndefined();
  });

  it("resolves a relative path from the session working directory", () => {
    expect(resolveVaultPathCandidate("A.md", "/vault", "/vault/Notes")).toEqual({
      vaultPath: "Notes/A.md",
      absolutePath: "/vault/Notes/A.md",
    });
  });

  it("resolves a relative path from the vault root without a working directory", () => {
    expect(resolveVaultPathCandidate("Notes/A.md", "/vault")).toEqual({
      vaultPath: "Notes/A.md",
      absolutePath: "/vault/Notes/A.md",
    });
  });

  it("rejects a relative path resolving outside the vault", () => {
    expect(resolveVaultPathCandidate("../../Secret.md", "/vault", "/vault/Notes")).toBeUndefined();
    expect(resolveVaultPathCandidate("../Secret.md", "/vault")).toBeUndefined();
  });

  it("rejects a relative path when the working directory is outside the vault", () => {
    expect(resolveVaultPathCandidate("A.md", "/vault", "/other")).toBeUndefined();
  });

  it("rejects the vault root itself", () => {
    expect(resolveVaultPathCandidate("/vault", "/vault")).toBeUndefined();
    expect(resolveVaultPathCandidate(".", "/vault")).toBeUndefined();
  });

  it("normalizes backslash separators for relative and absolute paths", () => {
    expect(resolveVaultPathCandidate("Notes\\Sub\\A.md", "/vault")).toEqual({
      vaultPath: "Notes/Sub/A.md",
      absolutePath: "/vault/Notes/Sub/A.md",
    });
    expect(resolveVaultPathCandidate("/vault\\Notes\\A.md", "/vault")).toEqual({
      vaultPath: "Notes/A.md",
      absolutePath: "/vault/Notes/A.md",
    });
  });

  it("normalizes dot segments inside the vault", () => {
    expect(resolveVaultPathCandidate("Notes/../Notes/A.md", "/vault")).toEqual({
      vaultPath: "Notes/A.md",
      absolutePath: "/vault/Notes/A.md",
    });
  });

  it("rejects empty paths", () => {
    expect(resolveVaultPathCandidate("", "/vault")).toBeUndefined();
    expect(resolveVaultPathCandidate("   ", "/vault")).toBeUndefined();
  });
});
