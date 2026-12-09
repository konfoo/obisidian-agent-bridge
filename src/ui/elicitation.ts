import type {
  ElicitationFormRequest,
  ElicitationProperty,
  ElicitationResponse,
} from "../acp/connection";

/** The small surface the chat view needs from an elicitation form. */
export interface ElicitationForm {
  dismiss(): void;
}

export interface PendingElicitationLike {
  key: number;
  request: ElicitationFormRequest;
}

export interface ElicitationCoordinatorOptions {
  open(
    request: ElicitationFormRequest,
    onSubmit: (response: ElicitationResponse) => void,
  ): ElicitationForm;
  answer(response: ElicitationResponse): void;
}

/**
 * Owns the currently displayed elicitation form. It opens one form per
 * request key and dismisses programmatically when the request disappears, so a
 * stale form can never answer the next queued question.
 */
export class ElicitationCoordinator {
  private key?: number;
  private answeredKey?: number;
  private form?: ElicitationForm;

  constructor(private readonly options: ElicitationCoordinatorOptions) {}

  sync(pending: PendingElicitationLike | undefined): void {
    if (!pending) {
      this.clear();
      return;
    }
    if (pending.key === this.answeredKey) return;
    if (pending.key === this.key) return;
    this.clear();
    this.key = pending.key;
    this.form = this.options.open(pending.request, (response) => {
      this.answeredKey = pending.key;
      this.key = undefined;
      this.form = undefined;
      this.options.answer(response);
    });
  }

  clear(): void {
    const form = this.form;
    this.key = undefined;
    this.form = undefined;
    form?.dismiss();
  }
}

export interface ElicitationAnswers {
  content: Record<string, unknown>;
  /** Labels of required fields that were left unanswered. */
  missing: string[];
}

/** Builds a form response and reports required fields that are still empty. */
export function collectElicitationAnswers(
  request: ElicitationFormRequest,
  values: ReadonlyMap<string, unknown>,
): ElicitationAnswers {
  const content: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const [name, property] of Object.entries(request.properties)) {
    const value = values.get(name);
    if (isEmpty(value)) {
      if (request.required.includes(name)) {
        missing.push(property.title?.trim() || name);
      }
      continue;
    }
    if (property.type === "number" || property.type === "integer") {
      const numeric = typeof value === "number" ? value : Number(value);
      if (Number.isNaN(numeric)) {
        if (request.required.includes(name)) {
          missing.push(property.title?.trim() || name);
        }
        continue;
      }
      content[name] = numeric;
      continue;
    }
    content[name] = value;
  }
  return { content, missing };
}

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}
