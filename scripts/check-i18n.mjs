import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const sourceRoot = "src";
const allowed = new Set(["src/i18n/ja.ts"]);
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function filesBelow(directory) {
  const entries = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) entries.push(...filesBelow(path));
    else if (entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name)) entries.push(path);
  }
  return entries;
}

const violations = [];
for (const file of filesBelow(sourceRoot)) {
  const normalized = relative(".", file).split("\\").join("/");
  if (allowed.has(normalized)) continue;
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    if (japanese.test(line)) violations.push(`${normalized}:${index + 1}: ${line.trim()}`);
  });
}

if (violations.length > 0) {
  console.error("Japanese UI copy must live in src/i18n/ja.ts:");
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}

console.log("i18n check passed: no Japanese outside src/i18n/ja.ts");
