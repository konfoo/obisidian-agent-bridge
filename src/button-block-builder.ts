import type { ButtonBlockConfig, TaskConfigValue } from "./button-block";

export interface ButtonBlockDraft {
  id: string;
  text: string;
  prompt: string;
  title?: string;
  workspace?: "configured" | "vault" | { cwd: string };
  context?: "hosting";
  config?: Record<string, TaskConfigValue>;
}

/** Builds the YAML body of an `agent-bridge` button block. */
export function buildButtonBlock(draft: ButtonBlockDraft): string {
  const lines = [
    "```agent-bridge",
    "type: button",
    `id: ${yamlScalar(draft.id)}`,
    `text: ${yamlScalar(draft.text)}`,
    `prompt: ${blockScalar(draft.prompt)}`,
  ];
  if (draft.title?.trim()) lines.push(`title: ${yamlScalar(draft.title.trim())}`);
  if (draft.workspace === "vault" || draft.workspace === "configured") {
    lines.push(`workspace: ${draft.workspace}`);
  } else if (draft.workspace && typeof draft.workspace === "object") {
    lines.push("workspace:", `  cwd: ${yamlScalar(draft.workspace.cwd)}`);
  }
  if (draft.context === "hosting") lines.push("context: hosting");
  if (draft.config && Object.keys(draft.config).length > 0) {
    lines.push("config:");
    for (const [key, value] of Object.entries(draft.config)) {
      lines.push(`  ${key}: ${typeof value === "boolean" ? String(value) : yamlScalar(value)}`);
    }
  }
  lines.push("```");
  return lines.join("\n");
}

/** Converts a parsed config map into the block format. */
export function draftFromConfig(
  config: ButtonBlockConfig,
  id = config.id ?? createButtonId(),
): ButtonBlockDraft {
  return {
    id,
    text: config.text,
    prompt: config.prompt,
    ...(config.title ? { title: config.title } : {}),
    ...(config.workspace ? { workspace: config.workspace } : {}),
    ...(config.context ? { context: config.context } : {}),
    ...(config.config ? { config: config.config } : {}),
  };
}

let sequence = 0;

export function createButtonId(): string {
  sequence = (sequence + 1) % 36 ** 4;
  const random = Math.random().toString(36).slice(2, 8);
  return `task-${Date.now().toString(36)}-${sequence.toString(36).padStart(4, "0")}-${random}`;
}

function yamlScalar(value: string): string {
  return JSON.stringify(value);
}

function blockScalar(value: string): string {
  const normalized = value.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  return ["|-", ...normalized.split("\n").map((line) => `  ${line}`)].join("\n");
}
