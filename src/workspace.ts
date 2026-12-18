import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type WorkspaceMode = "folder" | "vault";

export const DEFAULT_WORKSPACE_TEMPLATE = join(homedir(), "Documents", "agent-bridge", "{{vault}}");

/** Expands `{{vault}}`, `~`, and relative segments into an absolute working folder. */
export function resolveWorkspaceFolder(
  template: string,
  vaultName: string,
  homeDir: string = homedir(),
): string {
  const source = template.trim() || join(homeDir, "Documents", "agent-bridge", "{{vault}}");
  const substituted = source.replace(/\{\{\s*vault\s*\}\}/g, vaultName);
  const expanded = substituted === "~"
    ? homeDir
    : substituted.startsWith("~/")
      ? join(homeDir, substituted.slice(2))
      : substituted;
  return resolve(expanded);
}

/** Instructions appended to the agent's system prompt when the agent supports it. */
export function workspaceSystemPrompt(vaultRoot: string, cwd: string): string {
  const vault = resolve(vaultRoot);
  const working = resolve(cwd);
  const same = vault === working;
  return [
    "Agent Bridge workspace:",
    `- Vault root: ${vault}`,
    `- Working directory: ${working}`,
    "",
    "The Vault contains the user's Obsidian notes. Existing notes can be read and edited in place using their absolute paths under the Vault root.",
    ...(same
      ? []
      : ["Keep temporary files, scripts, downloads, and intermediate artifacts in the working directory, not in the Vault."]),
    "Only create or modify files in the Vault when the user asks for that note or file.",
  ].join("\n");
}

/** Vault roots to expose as additional workspace directories for a working folder. */
export function vaultAdditionalDirectories(vaultRoot: string, cwd: string): string[] {
  return resolve(vaultRoot) === resolve(cwd) ? [] : [vaultRoot];
}

export type TaskWorkspace = "configured" | "vault" | { cwd: string };

/** Resolves the task workspace modes without touching the filesystem. */
export function resolveTaskWorkingFolder(
  workspace: TaskWorkspace | undefined,
  defaultCwd: string,
  vaultRoot: string,
): string {
  if (!workspace || workspace === "configured") return defaultCwd;
  if (workspace === "vault") return vaultRoot;
  const cwd = workspace.cwd.trim();
  return resolve(expandHomePath(cwd));
}

function expandHomePath(path: string, homeDir: string = homedir()): string {
  if (path === "~") return homeDir;
  if (path.startsWith("~/")) return join(homeDir, path.slice(2));
  return path;
}

export interface WorkspaceSettingsSnapshot {
  workspaceMode: WorkspaceMode;
  workspaceDir: string;
}

/** Normalizes both the current and the legacy (useVaultAsWorkspace) settings shapes. */
export function migrateWorkspaceSettings(
  data: {
    workspaceMode?: unknown;
    workspaceDir?: unknown;
    useVaultAsWorkspace?: unknown;
  } | null | undefined,
): WorkspaceSettingsSnapshot {
  const mode = data?.workspaceMode === "folder" || data?.workspaceMode === "vault"
    ? data.workspaceMode
    : data?.useVaultAsWorkspace === true
      ? "vault"
      : "folder";
  return {
    workspaceMode: mode,
    workspaceDir: typeof data?.workspaceDir === "string" ? data.workspaceDir : "",
  };
}

/** A file URI for a vault-relative note path; falls back to the Obsidian URI without a vault root. */
export function vaultResourceUri(vaultRoot: string | undefined, vaultRelativePath: string): string {
  if (vaultRoot) return pathToFileURL(join(vaultRoot, vaultRelativePath)).href;
  return `obsidian://note/${encodeURI(vaultRelativePath)}`;
}
