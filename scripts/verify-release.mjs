import { existsSync, readFileSync, statSync } from "node:fs";

const tag = process.argv[2];
if (!tag) {
  console.error("Usage: node scripts/verify-release.mjs <tag>");
  process.exit(1);
}

const version = tag.replace(/^v/, "");
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const versions = JSON.parse(readFileSync("versions.json", "utf8"));

const failures = [];
if (manifest.version !== version) {
  failures.push(`manifest.json version ${manifest.version} does not match tag ${tag}`);
}
if (pkg.version !== version) {
  failures.push(`package.json version ${pkg.version} does not match tag ${tag}`);
}
if (!(version in versions)) {
  failures.push(`versions.json has no entry for ${version}`);
}

const required = [
  "main.js",
  "manifest.json",
  "styles.css",
  "versions.json",
  "LICENSE",
  "NOTICE",
  "THIRD_PARTY_NOTICES.md",
  "agent-bridge-api.d.ts",
];
for (const file of required) {
  if (!existsSync(file) || statSync(file).size === 0) {
    failures.push(`${file} is missing or empty`);
  }
}

if (failures.length > 0) {
  console.error("Release verification failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Release verification passed for ${tag}: ${required.join(", ")}`);
