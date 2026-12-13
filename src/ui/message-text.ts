import { strings } from "../i18n";
import { formatText, type ContentBlock } from "../session/state";

function attachmentMarker(label: string): string {
  return strings.text.attachment(label || strings.text.resourceFallback);
}

/** Text for the chat view, with localized attachment markers. */
export function displayTextOf(content: ContentBlock[] | undefined): string {
  return formatText(content, attachmentMarker);
}

/** Text for exported Markdown, with localized attachment markers. */
export function exportTextOf(content: ContentBlock[] | undefined): string {
  return formatText(content, attachmentMarker);
}
