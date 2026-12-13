import type { ElicitationProperty } from "../acp/connection";

/** Estimates a field row's height without requiring a laid-out DOM. */
export function estimateElicitationFieldHeight(property: ElicitationProperty): number {
  if (property.type === "boolean") return 48;
  const choices = [...(property.anyOf ?? []), ...(property.oneOf ?? [])];
  const values = choices.length > 0 ? choices : (property.enum ?? []).map((value) => ({ value }));
  if (values.length > 0) {
    if (property.type !== "string") return 48 + Math.min(values.length, 6) * 28;
    return 64;
  }
  return property.type === "number" || property.type === "integer" ? 64 : 72;
}

/** Packs fields into steps so each step stays near the target height. */
export function packElicitationSteps<T>(
  fields: T[],
  measure: (field: T) => number,
  targetHeight: number,
): T[][] {
  const steps: T[][] = [];
  let current: T[] = [];
  let height = 0;
  for (const field of fields) {
    const fieldHeight = Math.max(0, measure(field));
    if (current.length > 0 && height + fieldHeight > targetHeight) {
      steps.push(current);
      current = [];
      height = 0;
    }
    current.push(field);
    height += fieldHeight;
  }
  if (current.length > 0) steps.push(current);
  return steps;
}

export interface DockScrollInput {
  scrollTop: number;
  previousScrollHeight: number;
  previousClientHeight: number;
  nextScrollHeight: number;
  nextClientHeight: number;
  bottomThreshold?: number;
}

/**
 * Keeps the conversation anchored when the interaction dock changes height.
 * At the bottom, follow the new bottom. Otherwise preserve the top anchor.
 */
export function adjustScrollForDockChange(input: DockScrollInput): number {
  const threshold = input.bottomThreshold ?? 24;
  const distanceFromBottom = input.previousScrollHeight - input.scrollTop - input.previousClientHeight;
  if (distanceFromBottom <= threshold) {
    return Math.max(0, input.nextScrollHeight - input.nextClientHeight);
  }
  return Math.max(0, Math.min(input.scrollTop, input.nextScrollHeight - input.nextClientHeight));
}

export interface TranscriptScrollInput extends DockScrollInput {
  /** The user is following the latest output; bottom wins over anchor preservation. */
  followBottom: boolean;
}

export interface AnchorScrollInput {
  scrollTop: number;
  previousAnchorTop: number;
  nextAnchorTop: number;
  maxScrollTop: number;
}

/**
 * Keeps an anchor element at the same viewport position when content above it
 * changes height, for example after a Markdown re-render.
 */
export function adjustScrollForAnchorChange(input: AnchorScrollInput): number {
  const shifted = input.scrollTop + (input.nextAnchorTop - input.previousAnchorTop);
  return Math.max(0, Math.min(input.maxScrollTop, shifted));
}

/** Resolves a dock-height change for the transcript scroll position. */
export function resolveTranscriptScroll(input: TranscriptScrollInput): number {
  if (input.followBottom) {
    return Math.max(0, input.nextScrollHeight - input.nextClientHeight);
  }
  return adjustScrollForDockChange(input);
}
