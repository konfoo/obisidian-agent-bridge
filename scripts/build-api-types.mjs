import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const tscPath = join(repoRoot, "node_modules/typescript/bin/tsc");

function parseArgs(argv) {
  let input = resolve(process.cwd(), "src/api/types.ts");
  let output = resolve(process.cwd(), "agent-bridge-api.d.ts");
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--input" || arg === "--output") {
      const value = argv[index + 1];
      if (!value) throw new Error(`${arg} requires a path.`);
      index += 1;
      if (arg === "--input") input = resolve(process.cwd(), value);
      else output = resolve(process.cwd(), value);
      continue;
    }
    if (arg?.startsWith("--input=")) {
      input = resolve(process.cwd(), arg.slice("--input=".length));
      continue;
    }
    if (arg?.startsWith("--output=")) {
      output = resolve(process.cwd(), arg.slice("--output=".length));
      continue;
    }
    throw new Error(`Unknown argument: ${arg ?? ""}`);
  }
  return { input, output };
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function validateSource(source, inputPath) {
  const code = stripComments(source);
  const checks = [
    {
      pattern: /^\s*import\b/m,
      message: "Public API type source must be type-only: import declarations are not supported.",
    },
    {
      pattern: /^\s*export\s+.*\bfrom\s+["']/m,
      message: "Public API type source must be type-only: re-exports are not supported.",
    },
    {
      pattern: /^\s*(?:export\s+)?(?:default\s+)?(?:class|const|let|var|function|enum|namespace)\b/m,
      message: "Public API type source must be type-only: runtime declaration is not allowed.",
    },
    {
      pattern: /^\s*export\s+default\b/m,
      message: "Public API type source must be type-only: default exports are not supported.",
    },
  ];
  for (const check of checks) {
    if (check.pattern.test(code)) {
      throw new Error(`${check.message} (${inputPath})`);
    }
  }
}

function validateDeclarations(declarations, outputPath) {
  const code = stripComments(declarations);
  const checks = [
    {
      pattern: /^\s*import\b/m,
      message: "Generated declarations must be type-only: imports are not allowed.",
    },
    {
      pattern: /\b(?:import|require)\s*\(/,
      message: "Generated declarations must be self-contained: no imported types are allowed.",
    },
    {
      pattern: /^\s*export\s+default\b/m,
      message: "Generated declarations must be type-only: default exports are not allowed.",
    },
    {
      pattern: /^\s*export\s*=/m,
      message: "Generated declarations must be type-only: export assignment is not allowed.",
    },
    {
      pattern: /^\s*(?:export\s+)?(?:declare\s+)?(?:class|const|let|var|function|enum|namespace)\b/m,
      message: "Generated declarations must be type-only: runtime declarations are not allowed.",
    },
  ];
  for (const check of checks) {
    if (check.pattern.test(code)) {
      throw new Error(`${check.message} (${outputPath})`);
    }
  }
}

function generate() {
  const { input, output } = parseArgs(process.argv.slice(2));
  rmSync(output, { force: true });
  const source = readFileSync(input, "utf8");
  validateSource(source, input);

  const tempDir = mkdtempSync(join(tmpdir(), "agent-bridge-api-types-"));
  try {
    const result = spawnSync(
      process.execPath,
      [
        tscPath,
        "--declaration",
        "--emitDeclarationOnly",
        "--ignoreConfig",
        "--strict",
        "--skipLibCheck",
        "--target",
        "ES2022",
        "--module",
        "ESNext",
        "--moduleResolution",
        "Bundler",
        "--rootDir",
        dirname(input),
        "--outDir",
        tempDir,
        input,
      ],
      { encoding: "utf8" },
    );
    if (result.status !== 0) {
      throw new Error(
        `TypeScript declaration emit failed:\n${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
      );
    }

    const emittedPath = join(
      tempDir,
      basename(input).replace(/\.(ts|tsx|mts|cts)$/, ".d.ts"),
    );
    if (!existsSync(emittedPath)) {
      throw new Error(`TypeScript did not emit declarations for ${input}.`);
    }
    const declarations = `${readFileSync(emittedPath, "utf8").trimEnd()}\n`;
    validateDeclarations(declarations, output);

    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, declarations);
    console.log(`Generated ${output}`);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

try {
  generate();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
