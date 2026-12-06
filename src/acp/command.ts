import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** How the agent process is started. */
export interface SpawnSpec {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd?: string;
}

export function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

async function isExecutableFile(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return false;
    await access(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findOnPath(command: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(expandHome(dir), command);
    if (await isExecutableFile(candidate)) return candidate;
  }
  return undefined;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Resolves a user-configured command to an executable path.
 *
 * Obsidian is usually launched from the desktop and does not inherit the login
 * shell's PATH, so a bare command such as `codex-acp` may be invisible even when
 * it works in a terminal. When the command is not on the process PATH, the login
 * shell is asked once for its location.
 */
export async function resolveCommand(command: string, env: NodeJS.ProcessEnv): Promise<string> {
  const trimmed = command.trim();
  if (!trimmed) throw new Error("Agent command is empty.");
  const expanded = expandHome(trimmed);

  if (expanded.includes("/") || expanded.includes("\\")) {
    if (await isExecutableFile(expanded)) return isAbsolute(expanded) ? expanded : join(process.cwd(), expanded);
    throw new Error(`Agent command not found or not executable: ${trimmed}`);
  }

  const onPath = await findOnPath(expanded, env);
  if (onPath) return onPath;

  if (process.platform !== "win32") {
    const shell = env.SHELL || "/bin/zsh";
    try {
      const { stdout } = await execFileAsync(shell, ["-ilc", `command -v -- ${shellQuote(expanded)} 2>/dev/null`], {
        timeout: 15000,
        env,
      });
      const found = stdout
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line.includes("/"));
      if (found && (await isExecutableFile(found))) return found;
    } catch {
      // Fall through to the error below.
    }
  }

  throw new Error(`Agent command "${trimmed}" was not found. Install it, or enter its full path in Agent Bridge settings.`);
}
