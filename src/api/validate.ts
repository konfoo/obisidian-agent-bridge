import type { AgentBridgeTaskRequest } from "./types";

/** Returns an error message when the request cannot be started. */
export function validateTaskRequest(request: AgentBridgeTaskRequest): string | undefined {
  if (!request || typeof request !== "object") return "A request is required.";
  if (typeof request.prompt !== "string" || request.prompt.trim().length === 0) {
    return "Specify what to run in prompt.";
  }
  if (request.title !== undefined && typeof request.title !== "string") {
    return "title must be a string.";
  }
  if (request.owner !== undefined && (typeof request.owner !== "string" || request.owner.trim().length === 0)) {
    return "owner must be a non-empty string.";
  }
  if (
    request.presentation !== undefined
    && request.presentation !== "tab"
    && request.presentation !== "on-demand"
  ) {
    return "presentation must be tab or on-demand.";
  }
  if (
    request.notify !== undefined
    && request.notify !== "always"
    && request.notify !== "when-hidden"
    && request.notify !== "none"
  ) {
    return "notify must be always, when-hidden, or none.";
  }
  if (
    request.terminalNotify !== undefined
    && request.terminalNotify !== "always"
    && request.terminalNotify !== "when-hidden"
    && request.terminalNotify !== "none"
  ) {
    return "terminalNotify must be always, when-hidden, or none.";
  }
  if (
    request.approval !== undefined
    && request.approval !== "manual"
    && request.approval !== "auto"
  ) {
    return "approval must be manual or auto.";
  }
  if (request.metadata !== undefined && (typeof request.metadata !== "object" || request.metadata === null || Array.isArray(request.metadata))) {
    return "metadata must be an object.";
  }
  if (request.workspace !== undefined) {
    const workspace = request.workspace;
    if (workspace !== "configured" && workspace !== "vault") {
      if (typeof workspace !== "object" || workspace === null || typeof (workspace as { cwd?: unknown }).cwd !== "string") {
        return "workspace must be configured, vault, or { cwd: ... }.";
      }
    }
  }
  if (request.config !== undefined) {
    if (typeof request.config !== "object" || request.config === null || Array.isArray(request.config)) {
      return "config must be an object.";
    }
    for (const [configId, value] of Object.entries(request.config)) {
      if (!configId.trim()) return "A config key cannot be empty.";
      if (configId === "mode" || configId === "collaboration_mode") {
        return `${configId} cannot be changed in a task.`;
      }
      if (typeof value !== "string" && typeof value !== "boolean") {
        return `config.${configId} must be a string or true/false.`;
      }
    }
  }
  return undefined;
}
