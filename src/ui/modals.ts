import { App, Modal, Setting } from "obsidian";
import type { ElicitationFormRequest, ElicitationProperty, ElicitationResponse } from "../acp/connection";
import { strings } from "./strings";

type FieldValue = string | number | boolean | string[];

interface Field {
  name: string;
  label: string;
  required: boolean;
  values: { value: unknown; label: string }[] | null;
  multiple: boolean;
}

/** Maps the restricted JSON Schema of a form elicitation onto simple controls. */
function toField(name: string, property: ElicitationProperty, required: string[]): Field {
  const choices = [...(property.anyOf ?? []), ...(property.oneOf ?? [])].filter((option) => option.const !== undefined);
  const fromEnum = (property.enum ?? []).map((value) => ({ value, label: String(value) }));
  const values = choices.length > 0
    ? choices.map((option) => ({ value: option.const as unknown, label: option.title ?? String(option.const) }))
    : fromEnum.length > 0
      ? fromEnum
      : null;
  const multiple = property.type !== "string" && values !== null;
  return {
    name,
    label: property.title ?? name,
    required: required.includes(name),
    values,
    multiple,
  };
}

/**
 * Form-mode elicitation. The user can review and change every answer before it
 * is sent, and can decline or cancel instead.
 */
export class ElicitationModal extends Modal {
  private readonly values = new Map<string, FieldValue>();
  private resolved = false;

  constructor(
    app: App,
    private readonly request: ElicitationFormRequest,
    private readonly onSubmit: (response: ElicitationResponse) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.setTitle(strings.elicitation.heading);
    const { contentEl } = this;
    if (this.request.message) {
      contentEl.createDiv({ cls: "agent-bridge-elicitation-message" }).textContent = this.request.message;
    }
    const properties = Object.keys(this.request.properties);
    for (const name of properties) {
      const property = this.request.properties[name] as ElicitationProperty;
      const field = toField(name, property, this.request.required);
      const setting = new Setting(contentEl).setName(field.label).setDesc(field.required ? "必須" : "");
      if (property.type === "boolean") {
        this.values.set(name, Boolean(property.default));
        setting.addToggle((toggle) => toggle.setValue(Boolean(property.default)).onChange((value) => this.values.set(name, value)));
      } else if (field.values) {
        const options = field.values;
        this.values.set(name, field.multiple ? [] : "");
        if (field.multiple) {
          for (const option of options) {
            const line = new Setting(contentEl).setName(option.label).setClass("agent-bridge-elicitation-option");
            line.addToggle((toggle) =>
              toggle.setValue((property.default as unknown[] | undefined)?.includes(option.value) ?? false).onChange((selected) => {
                const current = [...(this.values.get(name) as string[])];
                this.values.set(name, selected ? [...current, option.value as string] : current.filter((value) => value !== option.value));
              }),
            );
          }
          setting.settingEl.toggleClass("agent-bridge-elicitation-group", true);
        } else {
          setting.addDropdown((dropdown) => {
            dropdown.addOption("", "選択してください");
            for (const option of options) dropdown.addOption(String(option.value), option.label);
            dropdown.setValue(String(property.default ?? "")).onChange((value) => this.values.set(name, value));
          });
        }
      } else {
        setting.addText((text) => {
          const initial = property.default === undefined || property.default === null ? "" : String(property.default);
          text.setValue(initial).onChange((value) => this.values.set(name, value));
        });
      }
    }

    new Setting(contentEl)
      .addButton((button) => button.setButtonText(strings.elicitation.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(strings.elicitation.decline).onClick(() => this.finish({ action: "decline" })))
      .addButton((button) => button.setButtonText(strings.elicitation.submit).setCta().onClick(() => this.accept()));
  }

  override onClose(): void {
    if (!this.resolved) this.finish({ action: "cancel" });
  }

  private accept(): void {
    const content: Record<string, unknown> = {};
    for (const [name, value] of this.values) {
      // Unanswered properties are omitted rather than sent as empty values.
      if (value === "" || (Array.isArray(value) && value.length === 0)) continue;
      const property = this.request.properties[name] as ElicitationProperty | undefined;
      content[name] = property?.type === "number" || property?.type === "integer" ? Number(value) : value;
    }
    this.finish({ action: "accept", content });
  }

  private finish(response: ElicitationResponse): void {
    this.resolved = true;
    this.close();
    this.onSubmit(response);
  }
}

export interface ConsentRequest {
  title: string;
  /** Shown as label/value rows; values are shown verbatim as text. */
  lines: { label: string; value: string }[];
  approveLabel: string;
  declineLabel: string;
  /** Offers a "do not ask again for this" option; its meaning is up to the caller. */
  rememberLabel?: string;
}

/**
 * Asks the user to approve an action requested by an MCP App, such as running
 * a tool or opening a link. Closing the dialog counts as declining.
 */
export class ConsentModal extends Modal {
  private resolved = false;
  private remember = false;

  constructor(
    app: App,
    private readonly request: ConsentRequest,
    private readonly onDecide: (approved: boolean, remember: boolean) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.setTitle(this.request.title);
    const { contentEl } = this;
    for (const line of this.request.lines) {
      const setting = new Setting(contentEl).setName(line.label);
      setting.descEl.createEl("pre", { cls: "agent-bridge-consent-value", text: line.value });
    }
    if (this.request.rememberLabel) {
      new Setting(contentEl).setName(this.request.rememberLabel).addToggle((toggle) =>
        toggle.setValue(false).onChange((value) => {
          this.remember = value;
        }),
      );
    }
    new Setting(contentEl)
      .addButton((button) => button.setButtonText(this.request.declineLabel).onClick(() => this.finish(false)))
      .addButton((button) => button.setButtonText(this.request.approveLabel).setCta().onClick(() => this.finish(true)));
  }

  override onClose(): void {
    if (!this.resolved) this.finish(false);
  }

  private finish(approved: boolean): void {
    this.resolved = true;
    this.close();
    this.onDecide(approved, approved && this.remember);
  }
}
