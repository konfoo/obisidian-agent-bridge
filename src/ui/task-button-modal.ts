import { App, Modal, Notice, Setting } from "obsidian";
import { parseButtonBlockConfig, type TaskConfigValue } from "../button-block";
import { formatButtonBlockError } from "./button-block-text";
import { buildButtonBlock, createButtonId, draftFromConfig } from "../button-block-builder";
import { strings } from "../i18n";

interface TaskButtonModalOptions {
  defaultPrompt?: string;
  onSubmit(block: string): void;
}

/** Collects the fields of a task button and inserts a generated code block. */
export class TaskButtonModal extends Modal {
  private text = "";
  private prompt: string;
  private title = "";
  private workspace: "configured" | "vault" = "configured";
  private context = false;
  private configText = "";

  constructor(
    app: App,
    private readonly options: TaskButtonModalOptions,
  ) {
    super(app);
    this.prompt = options.defaultPrompt ?? "";
  }

  override onOpen(): void {
    this.setTitle(strings.taskButton.heading);
    const { contentEl } = this;

    new Setting(contentEl)
      .setName(strings.taskButton.textLabel)
      .addText((text) =>
        text.setPlaceholder(strings.taskButton.textPlaceholder).onChange((value) => {
          this.text = value;
        }),
      );

    new Setting(contentEl)
      .setName(strings.taskButton.promptLabel)
      .addTextArea((area) => {
        area.setValue(this.prompt);
        area.inputEl.rows = 6;
        area.setPlaceholder(strings.taskButton.promptPlaceholder);
        area.onChange((value) => {
          this.prompt = value;
        });
      });

    new Setting(contentEl)
      .setName(strings.taskButton.titleLabel)
      .addText((text) =>
        text.setPlaceholder(strings.taskButton.titlePlaceholder).onChange((value) => {
          this.title = value;
        }),
      );

    new Setting(contentEl)
      .setName(strings.taskButton.workspaceLabel)
      .addDropdown((dropdown) =>
        dropdown
          .addOption("configured", strings.taskButton.workspaceConfigured)
          .addOption("vault", strings.taskButton.workspaceVault)
          .setValue(this.workspace)
          .onChange((value) => {
            this.workspace = value === "vault" ? "vault" : "configured";
          }),
      );

    new Setting(contentEl)
      .setName(strings.taskButton.contextLabel)
      .addToggle((toggle) =>
        toggle.setValue(false).onChange((value) => {
          this.context = value;
        }),
      );

    const configSetting = new Setting(contentEl)
      .setName(strings.taskButton.configLabel)
      .setDesc(strings.taskButton.configHint)
      .addTextArea((area) => {
        area.inputEl.rows = 3;
        area.setPlaceholder("model=gpt-6-luna\nreasoning_effort=high");
        area.onChange((value) => {
          this.configText = value;
        });
      });
    configSetting.settingEl.addClass("agent-bridge-task-button-config");

    new Setting(contentEl)
      .addButton((button) => button.setButtonText(strings.taskButton.cancel).onClick(() => this.close()))
      .addButton((button) =>
        button
          .setButtonText(strings.taskButton.create)
          .setCta()
          .onClick(() => this.submit()),
      );
  }

  private submit(): void {
    const text = this.text.trim();
    const prompt = this.prompt.trim();
    if (!text) {
      new Notice(strings.taskButton.missingText);
      return;
    }
    if (!prompt) {
      new Notice(strings.taskButton.missingPrompt);
      return;
    }

    const configResult = parseConfig(this.configText);
    if (configResult.error) {
      new Notice(configResult.error);
      return;
    }

    const id = createButtonId();
    const candidate = {
      type: "button",
      id,
      text,
      prompt,
      ...(this.title.trim() ? { title: this.title.trim() } : {}),
      workspace: this.workspace,
      ...(this.context ? { context: "hosting" } : {}),
      ...(configResult.config ? { config: configResult.config } : {}),
    };
    const validated = parseButtonBlockConfig(candidate);
    if ("error" in validated) {
      new Notice(`${strings.taskButton.failed} ${formatButtonBlockError(validated.error)}`);
      return;
    }

    try {
      this.options.onSubmit(buildButtonBlock(draftFromConfig(validated.config, id)));
      new Notice(strings.taskButton.created);
      this.close();
    } catch (error) {
      new Notice(`${strings.taskButton.failed} ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function parseConfig(text: string): { config?: Record<string, TaskConfigValue>; error?: string } {
  const config: Record<string, TaskConfigValue> = {};
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim() ?? "";
    if (!line) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) {
      return { error: strings.taskButton.invalidConfig(index + 1) };
    }
    const configId = line.slice(0, separator).trim();
    if (configId === "mode" || configId === "collaboration_mode") {
      return { error: strings.taskButton.modeLocked(configId) };
    }
    const raw = line.slice(separator + 1).trim();
    if (raw === "true") config[configId] = true;
    else if (raw === "false") config[configId] = false;
    else config[configId] = raw;
  }
  return { config: Object.keys(config).length > 0 ? config : undefined };
}
