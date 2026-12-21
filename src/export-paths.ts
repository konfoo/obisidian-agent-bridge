import { isAbsolute, relative, resolve, sep } from "node:path";

export interface VaultPathCandidate {
  /** Vault-relative path with forward slashes. */
  vaultPath: string;
  /** Resolved filesystem path. */
  absolutePath: string;
}

function normalizeSeparators(value: string): string {
  return value.replace(/\\/g, "/");
}

/**
 * Resolves a reported path to a strict descendant of the vault root.
 * Relative paths resolve against `cwd` when given, otherwise the vault root.
 * Returns undefined for empty paths, the vault root itself, and escapes.
 */
export function resolveVaultPathCandidate(
  reportedPath: string,
  vaultRoot: string,
  cwd?: string,
): VaultPathCandidate | undefined {
  if (reportedPath.trim().length === 0 || vaultRoot.trim().length === 0) return undefined;
  const root = resolve(normalizeSeparators(vaultRoot));
  const reported = normalizeSeparators(reportedPath);
  const base = cwd && cwd.trim().length > 0 ? resolve(normalizeSeparators(cwd)) : root;
  const absolutePath = isAbsolute(reported) ? resolve(reported) : resolve(base, reported);
  const rel = relative(root, absolutePath);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
  const vaultPath = rel.split(/[\\/]+/).join("/");
  if (!vaultPath) return undefined;
  return { vaultPath, absolutePath };
}
