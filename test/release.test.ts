import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const verifyScript = join(repoRoot, "scripts/verify-release.mjs");
const workflowPath = join(repoRoot, ".github/workflows/release.yml");

const BASE_RELEASE_FILES = [
  "main.js",
  "styles.css",
  "LICENSE",
  "NOTICE",
  "THIRD_PARTY_NOTICES.md",
];

function runVerify(dir: string) {
  const result = spawnSync(process.execPath, [verifyScript, "v1.0.0"], {
    cwd: dir,
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function withReleaseFixture(
  callback: (dir: string, writeAsset: (content: string | null) => void) => void,
): void {
  const dir = mkdtempSync(join(tmpdir(), "agent-bridge-release-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "1.0.0" }));
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: "1.0.0" }));
    writeFileSync(join(dir, "versions.json"), JSON.stringify({ "1.0.0": "0.0.0" }));
    for (const file of BASE_RELEASE_FILES) {
      writeFileSync(join(dir, file), "content");
    }
    const writeAsset = (content: string | null) => {
      const path = join(dir, "agent-bridge-api.d.ts");
      if (content === null) {
        rmSync(path, { force: true });
        return;
      }
      writeFileSync(path, content);
    };
    callback(dir, writeAsset);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("API type definition release delivery", () => {
  it("passes release verification when agent-bridge-api.d.ts is present and non-empty", () => {
    withReleaseFixture((dir, writeAsset) => {
      writeAsset("export interface AgentBridgeApi {}\n");
      const result = runVerify(dir);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    });
  });

  it("fails release verification when agent-bridge-api.d.ts is missing", () => {
    withReleaseFixture((dir, writeAsset) => {
      writeAsset(null);
      const result = runVerify(dir);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("agent-bridge-api.d.ts");
    });
  });

  it("fails release verification when agent-bridge-api.d.ts is empty", () => {
    withReleaseFixture((dir, writeAsset) => {
      writeAsset("");
      const result = runVerify(dir);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("agent-bridge-api.d.ts");
    });
  });

  it("includes agent-bridge-api.d.ts in the release workflow assets", () => {
    const workflow = readFileSync(workflowPath, "utf8");
    expect(workflow).toMatch(/^\s*agent-bridge-api\.d\.ts\s*$/m);
  });

  it("triggers releases for version tags without a v prefix", () => {
    const workflow = readFileSync(workflowPath, "utf8");
    expect(workflow).not.toMatch(/^\s*-\s*["']?v\*["']?\s*$/m);
    expect(workflow).toMatch(/^\s*-\s*["']?\[0-9\]\*\.\[0-9\]\*\.\[0-9\]\*["']?\s*$/m);
  });
});
