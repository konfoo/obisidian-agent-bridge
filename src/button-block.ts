export type TaskConfigValue = string | boolean;

export interface ButtonBlockConfig {
  type: "button";
  id?: string;
  text: string;
  prompt: string;
  title?: string;
  workspace?: "configured" | "vault" | { cwd: string };
  context?: "hosting";
  config?: Record<string, TaskConfigValue>;
}

export type ButtonBlockParseResult =
  | { config: ButtonBlockConfig }
  | { error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates the YAML body of an `agent-bridge` button block. */
export function parseButtonBlockConfig(value: unknown): ButtonBlockParseResult {
  if (!isRecord(value)) return { error: "YAML の本文は key: value 形式で書いてください。" };
  if (value.type !== "button") return { error: "type: button を指定してください。" };
  if (typeof value.text !== "string" || value.text.trim().length === 0) {
    return { error: "text にボタンの表示名を指定してください。" };
  }
  if (typeof value.prompt !== "string" || value.prompt.trim().length === 0) {
    return { error: "prompt に実行する内容を指定してください。" };
  }
  if (value.id !== undefined && (typeof value.id !== "string" || value.id.trim().length === 0)) {
    return { error: "id は空でない文字列で指定してください。" };
  }
  if (value.approval !== undefined) {
    return { error: "approval はノート内ボタンでは指定できません。" };
  }

  const workspace = parseWorkspace(value.workspace);
  if (workspace.error) return { error: workspace.error };
  if (value.context !== undefined && value.context !== "hosting") {
    return { error: "context は hosting だけ指定できます。" };
  }
  const config = parseConfig(value.config);
  if (config.error) return { error: config.error };

  return {
    config: {
      type: "button",
      ...(typeof value.id === "string" && value.id.trim() ? { id: value.id.trim() } : {}),
      text: value.text.trim(),
      prompt: value.prompt.trim(),
      ...(typeof value.title === "string" && value.title.trim()
        ? { title: value.title.trim() }
        : {}),
      ...(workspace.value ? { workspace: workspace.value } : {}),
      ...(value.context === "hosting" ? { context: "hosting" as const } : {}),
      ...(config.value ? { config: config.value } : {}),
    },
  };
}

function parseConfig(
  value: unknown,
): { value?: Record<string, TaskConfigValue>; error?: string } {
  if (value === undefined) return {};
  if (!isRecord(value)) return { error: "config は key: value 形式のマップで指定してください。" };
  const config: Record<string, TaskConfigValue> = {};
  for (const [key, raw] of Object.entries(value)) {
    const configId = key.trim();
    if (!configId) return { error: "config のキーを空にすることはできません。" };
    if (configId === "mode" || configId === "collaboration_mode") {
      return { error: `${configId} はタスクでは変更できません。` };
    }
    if (typeof raw !== "string" && typeof raw !== "boolean") {
      return { error: `config.${configId} は文字列または true/false で指定してください。` };
    }
    config[configId] = raw;
  }
  return { value: config };
}

function parseWorkspace(
  value: unknown,
): { value?: ButtonBlockConfig["workspace"]; error?: string } {
  if (value === undefined) return {};
  if (value === "configured" || value === "vault") return { value };
  if (isRecord(value) && typeof value.cwd === "string" && value.cwd.trim()) {
    return { value: { cwd: value.cwd.trim() } };
  }
  return { error: "workspace は configured、vault、または { cwd: ... } を指定してください。" };
}
