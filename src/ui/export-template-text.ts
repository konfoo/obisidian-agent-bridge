import type { ExportTemplateError } from "../export-template";
import { strings } from "../i18n";

/** Formats one export-template validation error with the active catalog. */
export function formatExportTemplateError(error: ExportTemplateError): string {
  const messages = strings.exportTemplateError;
  switch (error.code) {
    case "unclosedBraces":
      return messages.unclosedBraces;
    case "invalidUnit":
      return messages.invalidUnit(error.params?.unit ?? "");
    case "invalidBoundary":
      return messages.invalidBoundary(error.params?.boundary ?? "");
    case "invalidModifier":
      return messages.invalidModifier(error.params?.modifier ?? "");
    case "unknownVariable":
      return messages.unknownVariable(error.params?.body ?? "");
    case "emptyFilename":
      return messages.emptyFilename;
    case "missingMarkdownExtension":
      return messages.missingMarkdownExtension;
  }
}

/** Formats every error, optionally for one field. */
export function formatExportTemplateErrors(
  errors: ExportTemplateError[],
  field?: ExportTemplateError["field"],
): string[] {
  return errors
    .filter((error) => field === undefined || error.field === field)
    .map(formatExportTemplateError);
}
