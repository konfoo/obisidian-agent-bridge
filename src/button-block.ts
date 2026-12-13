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

export type ButtonBlockErrorCode =
  | "invalidYaml"
  | "type"
  | "text"
  | "prompt"
  | "id"
  | "approval"
  | "workspace"
  | "context"
  | "configMap"
  | "configKey"
  | "configLocked"
  | "configValue";

export interface ButtonBlockError {
  code: ButtonBlockErrorCode;
  params?: Record<string, string>;
}

export type ButtonBlockParseResult =
  | { config: ButtonBlockConfig }
  | { error: ButtonBlockError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates the YAML body of an `agent-bridge` button block. */
export function parseButtonBlockConfig(value: unknown): ButtonBlockParseResult {
  if (!isRecord(value)) return { error: { code: "invalidYaml" } };
  if (value.type !== "button") return { error: { code: "type" } };
  if (typeof value.text !== "string" || value.text.trim().length === 0) {
    return { error: { code: "text" } };
  }
  if (typeof value.prompt !== "string" || value.prompt.trim().length === 0) {
    return { error: { code: "prompt" } };
  }
  if (value.id !== undefined && (typeof value.id !== "string" || value.id.trim().length === 0)) {
    return { error: { code: "id" } };
  }
  if (value.approval !== undefined) {
    return { error: { code: "approval" } };
  }

  const workspace = parseWorkspace(value.workspace);
  if (workspace.error) return { error: workspace.error };
  if (value.context !== undefined && value.context !== "hosting") {
    return { error: { code: "context" } };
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
): { value?: Record<string, TaskConfigValue>; error?: ButtonBlockError } {
  if (value === undefined) return {};
  if (!isRecord(value)) return { error: { code: "configMap" } };
  const config: Record<string, TaskConfigValue> = {};
  for (const [key, raw] of Object.entries(value)) {
    const configId = key.trim();
    if (!configId) return { error: { code: "configKey" } };
    if (configId === "mode" || configId === "collaboration_mode") {
      return { error: { code: "configLocked", params: { key: configId } } };
    }
    if (typeof raw !== "string" && typeof raw !== "boolean") {
      return { error: { code: "configValue", params: { key: configId } } };
    }
    config[configId] = raw;
  }
  return { value: config };
}

function parseWorkspace(
  value: unknown,
): { value?: ButtonBlockConfig["workspace"]; error?: ButtonBlockError } {
  if (value === undefined) return {};
  if (value === "configured" || value === "vault") return { value };
  if (isRecord(value) && typeof value.cwd === "string" && value.cwd.trim()) {
    return { value: { cwd: value.cwd.trim() } };
  }
  return { error: { code: "workspace" } };
}
