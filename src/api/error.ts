import type { AgentBridgeApiErrorCode } from "./types";

export class AgentBridgeApiError extends Error {
  override readonly name = "AgentBridgeApiError" as const;

  constructor(
    readonly code: AgentBridgeApiErrorCode,
    message: string,
  ) {
    super(message);
  }
}
