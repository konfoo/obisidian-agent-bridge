import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const scriptPath = join(repoRoot, "scripts/build-api-types.mjs");
const tscPath = join(repoRoot, "node_modules/typescript/bin/tsc");
const sourcePath = join(repoRoot, "src/api/types.ts");

function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function withTempDir<T>(callback: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "agent-bridge-api-types-"));
  try {
    return callback(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function generateDeclarations(dir: string): { outputPath: string; content: string } {
  const outputPath = join(dir, "agent-bridge-api.d.ts");
  const result = run(
    process.execPath,
    [scriptPath, "--input", sourcePath, "--output", outputPath],
    repoRoot,
  );
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  expect(existsSync(outputPath)).toBe(true);
  const content = readFileSync(outputPath, "utf8");
  expect(content.trim().length).toBeGreaterThan(0);
  return { outputPath, content };
}

describe("Agent Bridge API type definitions", () => {
  it("generates the complete public API declaration file from public types", () => {
    withTempDir((dir) => {
      const { content } = generateDeclarations(dir);
      for (const name of [
        "AgentBridgeApi",
        "AgentBridgeScopedApi",
        "AgentBridgeApiCapabilities",
        "AgentBridgePluginIdentity",
        "AgentBridgeTaskRequest",
        "AgentBridgeTaskHandle",
        "AgentBridgeTaskState",
        "AgentBridgeTaskResult",
        "AgentBridgeApiError",
      ]) {
        expect(content).toContain(`export interface ${name}`);
      }
      expect(content).toContain("export type AgentBridgeApiErrorCode");
      expect(content).toContain('readonly name: "AgentBridgeApiError";');
      expect(content).toContain("readonly code: AgentBridgeApiErrorCode;");
      expect(content.match(/readonly version: 1;/g)).toHaveLength(2);
      expect(content).toContain("forPlugin(plugin: AgentBridgePluginIdentity): AgentBridgeScopedApi;");
      expect(content).toContain("pluginScopedTasks: true;");
    });
  });

  it("emits type-only, self-contained declarations without runtime values or classes", () => {
    withTempDir((dir) => {
      const { content } = generateDeclarations(dir);
      expect(content).not.toMatch(/^\s*import\b/m);
      expect(content).not.toMatch(/^\s*export\s+declare\s+(const|let|var|function|class|enum|namespace)\b/m);
      expect(content).not.toMatch(/^\s*export\s+(const|let|var|function|class|enum|namespace)\b/m);
      expect(content).not.toMatch(/^\s*declare\s+(const|let|var|function|class|enum|namespace)\b/m);
      expect(content).not.toMatch(/^\s*class\s+AgentBridgeApiError\b/m);
      expect(content).not.toContain("AGENT_BRIDGE_API_VERSION");
      expect(content).not.toContain("require(");
    });
  });

  it("rejects public type sources containing runtime declarations or imports", () => {
    withTempDir((dir) => {
      const cases: Array<[string, string]> = [
        ["runtime-value.ts", "export const runtimeValue = 1;\n"],
        ["runtime-class.ts", "export class RuntimeError extends Error {}\n"],
        [
          "internal-import.ts",
          'import type { Internal } from "./internal";\nexport interface PublicType { value: Internal; }\n',
        ],
      ];
      writeFileSync(join(dir, "internal.ts"), "export interface Internal { value: string; }\n");

      for (const [name, source] of cases) {
        const inputPath = join(dir, name);
        const outputPath = join(dir, name.replace(/\.ts$/, ".d.ts"));
        writeFileSync(inputPath, source);
        const result = run(
          process.execPath,
          [scriptPath, "--input", inputPath, "--output", outputPath],
          repoRoot,
        );
        expect(result.status, name).not.toBe(0);
        expect(`${result.stdout}\n${result.stderr}`, name).toMatch(/type-only|runtime declaration|import/i);
        expect(existsSync(outputPath), name).toBe(false);
      }
    });
  });

  it("typechecks a consumer using only the published declarations and a structural error guard", () => {
    withTempDir((dir) => {
      generateDeclarations(dir);
      writeFileSync(
        join(dir, "consumer.ts"),
        `import type {
  AgentBridgeApi,
  AgentBridgeApiCapabilities,
  AgentBridgeApiError,
  AgentBridgeApiErrorCode,
  AgentBridgePluginIdentity,
  AgentBridgeScopedApi,
  AgentBridgeTaskHandle,
  AgentBridgeTaskRequest,
  AgentBridgeTaskResult,
  AgentBridgeTaskState,
} from "./agent-bridge-api";

const API_ERROR_CODES: readonly AgentBridgeApiErrorCode[] = [
  "unavailable",
  "invalid-request",
  "not-found",
  "failed",
];

function isAgentBridgeApiError(error: unknown): error is AgentBridgeApiError {
  if (!(error instanceof Error) || error.name !== "AgentBridgeApiError") return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && (API_ERROR_CODES as readonly string[]).includes(code);
}

const expectedName: AgentBridgeApiError["name"] = "AgentBridgeApiError";
// @ts-expect-error name must be the literal AgentBridgeApiError
const wrongName: AgentBridgeApiError["name"] = "OtherError";
void expectedName;
void wrongName;

export function readErrorCode(error: unknown): AgentBridgeApiErrorCode | undefined {
  if (!isAgentBridgeApiError(error)) return undefined;
  const code: AgentBridgeApiErrorCode = error.code;
  const message: string = error.message;
  void message;
  return code;
}

export async function useApi(api: AgentBridgeApi): Promise<AgentBridgeTaskState | undefined> {
  const capabilities: AgentBridgeApiCapabilities = api.capabilities;
  const identity: AgentBridgePluginIdentity = { manifest: { id: "consumer-plugin" } };
  const scope: AgentBridgeScopedApi = api.forPlugin(identity);
  const request: AgentBridgeTaskRequest = { prompt: "Run" };
  const handle: AgentBridgeTaskHandle = await scope.runTask(request);
  const result: Promise<AgentBridgeTaskResult> = handle.result;
  const state: AgentBridgeTaskState = handle.getState();
  void capabilities;
  void result;
  return state;
}
`,
      );

      const result = run(
        process.execPath,
        [
          tscPath,
          "--noEmit",
          "--strict",
          "--skipLibCheck",
          "--target",
          "ES2022",
          "--module",
          "ESNext",
          "--moduleResolution",
          "Bundler",
          "consumer.ts",
        ],
        dir,
      );
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    });
  });
});
