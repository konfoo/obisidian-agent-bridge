// Copies the build into a development vault and enables the plugin there.
// Usage: node scripts/install-dev.mjs   (set AGENT_BRIDGE_DEV_VAULT to override the vault)
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const vault = process.env.AGENT_BRIDGE_DEV_VAULT ?? join(homedir(), "Documents", "obsidian-codex-dev");
const configDir = join(vault, ".obsidian");
const pluginDir = join(configDir, "plugins", "agent-bridge");

mkdirSync(pluginDir, { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) {
  copyFileSync(join(projectDir, file), join(pluginDir, file));
}

// Listing the plugin in community-plugins.json enables it the next time the vault loads.
const communityFile = join(configDir, "community-plugins.json");
let enabled = [];
if (existsSync(communityFile)) {
  try {
    enabled = JSON.parse(readFileSync(communityFile, "utf8"));
  } catch {
    enabled = [];
  }
}
if (!Array.isArray(enabled)) enabled = [];
if (!enabled.includes("agent-bridge")) enabled.push("agent-bridge");
writeFileSync(communityFile, JSON.stringify(enabled, null, 2));

console.log(`Agent Bridge installed to ${pluginDir}`);
