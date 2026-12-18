import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORKSPACE_TEMPLATE,
  migrateWorkspaceSettings,
  resolveTaskWorkingFolder,
  resolveWorkspaceFolder,
  vaultAdditionalDirectories,
  vaultResourceUri,
  workspaceSystemPrompt,
} from "../src/workspace";

describe("workspace folder template", () => {
  it("defaults to the vault name under the user's Documents folder", () => {
    expect(DEFAULT_WORKSPACE_TEMPLATE).toBe(join(homedir(), "Documents", "agent-bridge", "{{vault}}"));
  });

  it("replaces every vault variable in a custom folder path", () => {
    expect(resolveWorkspaceFolder("/tmp/work/{{vault}}/{{ vault }}/scratch", "My Vault", "/home/user"))
      .toBe("/tmp/work/My Vault/My Vault/scratch");
  });

  it("uses the default template when the folder path is empty", () => {
    expect(resolveWorkspaceFolder("   ", "Notes", "/home/user")).toBe("/home/user/Documents/agent-bridge/Notes");
    expect(resolveWorkspaceFolder("", "Notes", "/home/user")).toBe("/home/user/Documents/agent-bridge/Notes");
  });

  it("expands a leading home folder", () => {
    expect(resolveWorkspaceFolder("~/agent/{{vault}}", "Notes", "/home/user")).toBe("/home/user/agent/Notes");
    expect(resolveWorkspaceFolder("~", "Notes", "/home/user")).toBe("/home/user");
  });
});

describe("workspace instructions and directories", () => {
  it("names the vault root and working directory and keeps intermediates out of the vault", () => {
    const prompt = workspaceSystemPrompt("/vault/notes", "/home/user/Documents/agent-bridge/Notes");
    expect(prompt).toContain("/vault/notes");
    expect(prompt).toContain("/home/user/Documents/agent-bridge/Notes");
    expect(prompt).toContain("edited in place");
    expect(prompt).toContain("temporary");
    expect(prompt).toContain("not in the Vault");
  });

  it("does not ask for intermediates outside the vault when the vault is the working folder", () => {
    const prompt = workspaceSystemPrompt("/vault/notes", "/vault/notes");
    expect(prompt).toContain("Vault root: /vault/notes");
    expect(prompt).toContain("Working directory: /vault/notes");
    expect(prompt).not.toContain("not in the Vault");
  });

  it("adds the vault only when the working folder is outside it", () => {
    expect(vaultAdditionalDirectories("/vault", "/work/scratch")).toEqual(["/vault"]);
    expect(vaultAdditionalDirectories("/vault", "/vault/")).toEqual([]);
  });
});

describe("task workspace modes", () => {
  it("uses the configured folder when workspace is omitted or configured", () => {
    expect(resolveTaskWorkingFolder(undefined, "/work/scratch", "/vault")).toBe("/work/scratch");
    expect(resolveTaskWorkingFolder("configured", "/work/scratch", "/vault")).toBe("/work/scratch");
  });

  it("uses the vault root when workspace is vault", () => {
    expect(resolveTaskWorkingFolder("vault", "/work/scratch", "/vault")).toBe("/vault");
  });

  it("resolves a custom task folder", () => {
    expect(resolveTaskWorkingFolder({ cwd: "/tmp/project" }, "/work/scratch", "/vault")).toBe("/tmp/project");
  });
});

describe("settings migration", () => {
  it("maps the legacy vault-workspace flag to the vault mode", () => {
    expect(migrateWorkspaceSettings({ useVaultAsWorkspace: true, workspaceDir: "" })).toEqual({
      workspaceMode: "vault",
      workspaceDir: "",
    });
  });

  it("keeps a saved external folder path in folder mode", () => {
    expect(migrateWorkspaceSettings({ useVaultAsWorkspace: false, workspaceDir: "/tmp/old-work" })).toEqual({
      workspaceMode: "folder",
      workspaceDir: "/tmp/old-work",
    });
  });

  it("falls back to folder mode and the default template", () => {
    expect(migrateWorkspaceSettings({})).toEqual({ workspaceMode: "folder", workspaceDir: "" });
    expect(migrateWorkspaceSettings(null)).toEqual({ workspaceMode: "folder", workspaceDir: "" });
  });

  it("preserves the new mode when present", () => {
    expect(migrateWorkspaceSettings({ workspaceMode: "vault", workspaceDir: "/tmp/work" })).toEqual({
      workspaceMode: "vault",
      workspaceDir: "/tmp/work",
    });
  });
});

describe("vault note resource URIs", () => {
  it("points a note at its absolute vault path", () => {
    expect(vaultResourceUri("/vault", "Folder/My Note.md")).toBe(pathToFileURL("/vault/Folder/My Note.md").href);
  });

  it("falls back to the Obsidian URI when no vault root is available", () => {
    expect(vaultResourceUri(undefined, "Folder/My Note.md")).toBe("obsidian://note/Folder/My%20Note.md");
  });
});
