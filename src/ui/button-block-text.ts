import type { ButtonBlockError } from "../button-block";
import { strings } from "../i18n";

/** Formats a button-block parser error with the active catalog. */
export function formatButtonBlockError(error: ButtonBlockError): string {
  const messages = strings.buttonBlockError;
  switch (error.code) {
    case "invalidYaml":
      return messages.invalidYaml;
    case "type":
      return messages.type;
    case "text":
      return messages.text;
    case "prompt":
      return messages.prompt;
    case "id":
      return messages.id;
    case "approval":
      return messages.approval;
    case "workspace":
      return messages.workspace;
    case "context":
      return messages.context;
    case "configMap":
      return messages.configMap;
    case "configKey":
      return messages.configKey;
    case "configLocked":
      return messages.configLocked(error.params?.key ?? "");
    case "configValue":
      return messages.configValue(error.params?.key ?? "");
  }
}
