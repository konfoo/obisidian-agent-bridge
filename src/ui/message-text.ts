import { classifyToolContent, formatText, type ContentBlock, type ToolCallContent } from "../session/state";
import { strings } from "../i18n";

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

/**
 * Text from standard and custom `ToolCallContent` items. Diff and terminal
 * items are rendered separately by the caller.
 */
export function toolContentTextOf(content: ToolCallContent[] | undefined): string {
  if (!content) return "";
  const parts: string[] = [];
  for (const item of content) {
    const classified = classifyToolContent(item);
    if (classified.kind === "content") {
      parts.push(formatText([classified.block], attachmentMarker));
    } else if (classified.kind === "unknown") {
      parts.push(`[${classified.type}]`);
    }
  }
  return parts.join("");
}
