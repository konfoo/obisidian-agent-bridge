import type { AgentBridgeTaskRequest } from "./types";

/** Returns an error message when the request cannot be started. */
export function validateTaskRequest(request: AgentBridgeTaskRequest): string | undefined {
  if (!request || typeof request !== "object") return "request が必要です。";
  if (typeof request.prompt !== "string" || request.prompt.trim().length === 0) {
    return "prompt に実行する内容を指定してください。";
  }
  if (request.title !== undefined && typeof request.title !== "string") {
    return "title は文字列で指定してください。";
  }
  if (request.owner !== undefined && (typeof request.owner !== "string" || request.owner.trim().length === 0)) {
    return "owner は空でない文字列で指定してください。";
  }
  if (
    request.presentation !== undefined
    && request.presentation !== "tab"
    && request.presentation !== "on-demand"
  ) {
    return "presentation は tab または on-demand を指定してください。";
  }
  if (
    request.notify !== undefined
    && request.notify !== "always"
    && request.notify !== "when-hidden"
    && request.notify !== "none"
  ) {
    return "notify は always、when-hidden、none のいずれかを指定してください。";
  }
  if (
    request.approval !== undefined
    && request.approval !== "manual"
    && request.approval !== "auto"
  ) {
    return "approval は manual または auto を指定してください。";
  }
  if (request.metadata !== undefined && (typeof request.metadata !== "object" || request.metadata === null || Array.isArray(request.metadata))) {
    return "metadata はオブジェクトで指定してください。";
  }
  if (request.workspace !== undefined) {
    const workspace = request.workspace;
    if (workspace !== "configured" && workspace !== "vault") {
      if (typeof workspace !== "object" || workspace === null || typeof (workspace as { cwd?: unknown }).cwd !== "string") {
        return "workspace は configured、vault、または { cwd: ... } を指定してください。";
      }
    }
  }
  if (request.config !== undefined) {
    if (typeof request.config !== "object" || request.config === null || Array.isArray(request.config)) {
      return "config はオブジェクトで指定してください。";
    }
    for (const [configId, value] of Object.entries(request.config)) {
      if (!configId.trim()) return "config のキーを空にすることはできません。";
      if (configId === "mode" || configId === "collaboration_mode") {
        return `${configId} はタスクでは変更できません。`;
      }
      if (typeof value !== "string" && typeof value !== "boolean") {
        return `config.${configId} は文字列または true/false で指定してください。`;
      }
    }
  }
  return undefined;
}
