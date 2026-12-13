import { App, Modal, Notice, SearchComponent, Setting, moment, setTooltip } from "obsidian";
import type { SessionPage, SessionSummary } from "../acp/connection";
import type { ElicitationFormRequest, ElicitationProperty, ElicitationResponse } from "../acp/connection";
import { filterSessionsByQuery } from "./history-search";
import { collectElicitationAnswers } from "./elicitation";
import { strings } from "../i18n";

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
  private errorEl?: HTMLElement;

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
    this.errorEl = contentEl.createDiv({ cls: "agent-bridge-elicitation-error" });
    this.errorEl.hide();
    const properties = Object.keys(this.request.properties);
    for (const name of properties) {
      const property = this.request.properties[name] as ElicitationProperty;
      const field = toField(name, property, this.request.required);
      const setting = new Setting(contentEl).setName(field.label).setDesc(field.required ? strings.modal.required : "");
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
            dropdown.addOption("", strings.elicitation.selectPlaceholder);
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

  /** Closes the form without sending a response. */
  dismiss(): void {
    if (this.resolved) return;
    this.resolved = true;
    this.close();
  }

  private accept(): void {
    const { content, missing } = collectElicitationAnswers(this.request, this.values);
    if (missing.length > 0) {
      this.errorEl?.setText(strings.elicitation.required(missing.join("、")));
      this.errorEl?.show();
      return;
    }
    this.finish({ action: "accept", content });
  }

  private finish(response: ElicitationResponse): void {
    this.resolved = true;
    this.close();
    this.onSubmit(response);
  }
}

export class ConfirmModal extends Modal {
  private resolved = false;

  constructor(
    app: App,
    private readonly request: { title: string; message: string; confirmLabel: string; cancelLabel: string },
    private readonly onDecide: (confirmed: boolean) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.setTitle(this.request.title);
    this.contentEl.createDiv({ cls: "agent-bridge-confirm-message", text: this.request.message });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(this.request.cancelLabel).onClick(() => this.finish(false)))
      .addButton((button) => button.setButtonText(this.request.confirmLabel).setCta().onClick(() => this.finish(true)));
  }

  override onClose(): void {
    if (!this.resolved) this.finish(false);
  }

  private finish(confirmed: boolean): void {
    this.resolved = true;
    this.close();
    this.onDecide(confirmed);
  }
}

export interface SessionHistoryDeps {
  cwd: string;
  currentSessionId(): string | undefined;
  running(): boolean;
  canFork: boolean;
  canDelete: boolean;
  list(params: { cwd?: string; cursor?: string }): Promise<SessionPage>;
  /** Opens the session; returns false when it could not be restored. */
  choose(session: SessionSummary): Promise<boolean>;
  /** Deletes the session from the agent's history. */
  delete(session: SessionSummary): Promise<boolean>;
  /** Copies the session and opens the copy. */
  fork(session: SessionSummary): Promise<boolean>;
  /** Message to show when `choose` fails. */
  failureDetail(): string;
}

/**
 * Lists the sessions the agent knows about (its own history, not a plugin-side
 * copy) and opens one by replaying it.
 */
type MomentLike = { fromNow(): string };

/** Relative time using the moment instance Obsidian provides. */
function relativeTime(iso: string): string {
  try {
    return (moment as unknown as (value: string) => MomentLike)(iso).fromNow();
  } catch {
    return "";
  }
}

export class SessionHistoryModal extends Modal {
  private allDirectories = false;
  private sessions: SessionSummary[] = [];
  private cursor?: string;
  private loading = false;
  private loadingAll = false;
  private loadAllError?: string;
  private limitReached = false;
  private query = "";
  private searchTimer?: number;
  private errorText?: string;
  private listEl?: HTMLElement;
  private footerEl?: HTMLElement;

  constructor(
    app: App,
    private readonly deps: SessionHistoryDeps,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.setTitle(strings.history.heading);
    const { contentEl } = this;
    const search = new SearchComponent(contentEl);
    search.setPlaceholder(strings.history.searchPlaceholder);
    search.inputEl.addClass("agent-bridge-history-search");
    search.onChange((value) => {
      this.query = value;
      if (this.searchTimer) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => {
        this.searchTimer = undefined;
        this.render();
      }, 120);
    });
    new Setting(contentEl)
      .setName(strings.history.allDirectories)
      .addToggle((toggle) =>
        toggle.setValue(false).onChange((value) => {
          this.allDirectories = value;
          void this.load(true);
        }),
      )
      .addButton((button) => button.setButtonText(strings.history.refresh).onClick(() => void this.load(true)));
    this.listEl = contentEl.createDiv({ cls: "agent-bridge-history" });
    this.footerEl = contentEl.createDiv({ cls: "agent-bridge-history-footer" });
    void this.load(true);
  }

  override onClose(): void {
    if (this.searchTimer) window.clearTimeout(this.searchTimer);
    this.searchTimer = undefined;
  }

  private async load(reset: boolean): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    this.errorText = undefined;
    if (reset) {
      this.sessions = [];
      this.cursor = undefined;
      this.limitReached = false;
      this.loadAllError = undefined;
    }
    this.render();
    try {
      const page = await this.deps.list({
        ...(this.allDirectories ? {} : { cwd: this.deps.cwd }),
        ...(this.cursor ? { cursor: this.cursor } : {}),
      });
      this.appendSessions(page.sessions);
      this.cursor = page.nextCursor;
    } catch (error) {
      this.errorText = `${strings.history.failed} ${String(error)}`;
    } finally {
      this.loading = false;
      this.render();
    }
  }

  private appendSessions(sessions: SessionSummary[]): number {
    const known = new Set(this.sessions.map((session) => session.sessionId));
    let added = 0;
    for (const session of sessions) {
      if (known.has(session.sessionId)) continue;
      known.add(session.sessionId);
      this.sessions.push(session);
      added += 1;
    }
    return added;
  }

  private async loadAll(): Promise<void> {
    if (this.loading || this.loadingAll || !this.cursor) return;
    this.loadingAll = true;
    this.loadAllError = undefined;
    this.render();
    const startCount = this.sessions.length;
    try {
      while (this.cursor && this.sessions.length < startCount + 500) {
        const cursor = this.cursor;
        const page = await this.deps.list({
          ...(this.allDirectories ? {} : { cwd: this.deps.cwd }),
          cursor,
        });
        const added = this.appendSessions(page.sessions);
        this.cursor = page.nextCursor;
        if (added === 0 && page.nextCursor === cursor) break;
      }
      this.limitReached = Boolean(this.cursor);
    } catch (error) {
      this.loadAllError = `${strings.history.failed} ${String(error)}`;
    } finally {
      this.loadingAll = false;
      this.render();
    }
  }

  private render(): void {
    const listEl = this.listEl;
    const footerEl = this.footerEl;
    if (!listEl || !footerEl) return;
    listEl.empty();
    footerEl.empty();

    if (this.errorText) {
      listEl.createDiv({ cls: "agent-bridge-history-empty", text: this.errorText });
      const retry = footerEl.createEl("button", { cls: "agent-bridge-button", text: strings.history.retry });
      retry.addEventListener("click", () => void this.load(true));
      return;
    }
    if (this.loading && this.sessions.length === 0) {
      listEl.createDiv({ cls: "agent-bridge-history-empty", text: strings.status.restoring });
      return;
    }
    if (this.sessions.length === 0) {
      listEl.createDiv({ cls: "agent-bridge-history-empty", text: strings.history.empty });
      return;
    }

    const hasQuery = this.query.trim().length > 0;
    const filtered = filterSessionsByQuery(this.sessions, this.query, strings.history.untitled);
    if (hasQuery && filtered.length === 0) {
      listEl.createDiv({ cls: "agent-bridge-history-empty", text: strings.history.searchEmpty });
    } else {
      for (const session of filtered) {
        const current = session.sessionId === this.deps.currentSessionId();
        const title = session.title?.trim() || strings.history.untitled;
        const updated = session.updatedAt ? relativeTime(session.updatedAt) : "";
        const folder = session.cwd.split(/[\\/]/).filter(Boolean).pop() ?? session.cwd;
        const setting = new Setting(listEl).setName(title).setDesc([folder, updated].filter(Boolean).join(" · "));
        setTooltip(setting.settingEl, session.cwd);
        if (this.deps.canFork) {
          setting.addExtraButton((button) =>
            button.setIcon("git-branch").setTooltip(strings.history.fork).onClick(() => this.forkSession(session)),
          );
        }
        if (this.deps.canDelete) {
          setting.addExtraButton((button) =>
            button.setIcon("trash-2").setTooltip(strings.history.delete).onClick(() => this.deleteSession(session)),
          );
        }
        if (current) setting.addButton((button) => button.setButtonText(strings.history.current).setDisabled(true));
        else {
          setting.addButton((button) =>
            button.setButtonText(strings.history.open).onClick(() => this.openSession(session)),
          );
        }
      }
    }

    if (hasQuery) {
      footerEl.createDiv({ cls: "agent-bridge-history-count", text: strings.history.results(filtered.length) });
    }
    if (this.loadAllError) {
      footerEl.createDiv({ cls: "agent-bridge-history-error", text: this.loadAllError });
    }
    if (this.cursor) {
      if (hasQuery) {
        footerEl.createDiv({
          cls: "agent-bridge-history-hint",
          text: this.limitReached ? strings.history.loadAllLimit : strings.history.searchLoadedOnly,
        });
        const all = footerEl.createEl("button", {
          cls: "agent-bridge-button",
          text: this.loadingAll ? strings.history.loadingAll : strings.history.loadAll,
        });
        all.disabled = this.loadingAll;
        all.addEventListener("click", () => void this.loadAll());
      } else {
        const more = footerEl.createEl("button", { cls: "agent-bridge-button", text: strings.history.loadMore });
        more.addEventListener("click", () => void this.load(false));
      }
    }
  }

  private openSession(session: SessionSummary): void {
    const open = async (): Promise<void> => {
      const restored = await this.deps.choose(session);
      if (restored) {
        new Notice(strings.history.opened);
        this.close();
      } else {
        new Notice(this.deps.failureDetail());
      }
    };
    if (!this.deps.running()) {
      void open();
      return;
    }
    new ConfirmModal(
      this.app,
      {
        title: strings.history.switchTitle,
        message: strings.history.switchMessage,
        confirmLabel: strings.history.switchConfirm,
        cancelLabel: strings.history.switchCancel,
      },
      (confirmed) => {
        if (confirmed) void open();
      },
    ).open();
  }

  private forkSession(session: SessionSummary): void {
    const fork = async (): Promise<void> => {
      if (await this.deps.fork(session)) {
        new Notice(strings.history.forked);
        this.close();
      } else {
        new Notice(strings.history.forkFailed);
      }
    };
    const running = this.deps.running();
    new ConfirmModal(
      this.app,
      {
        title: strings.history.forkTitle,
        message: running ? `${strings.history.forkMessage}\n\n${strings.history.forkRunning}` : strings.history.forkMessage,
        confirmLabel: strings.history.fork,
        cancelLabel: strings.history.cancel,
      },
      (confirmed) => {
        if (confirmed) void fork();
      },
    ).open();
  }

  private deleteSession(session: SessionSummary): void {
    const title = session.title?.trim() || strings.history.untitled;
    const current = session.sessionId === this.deps.currentSessionId();
    const message = [
      `「${title}」`,
      strings.history.deleteMessage,
      current ? strings.history.deleteCurrent : undefined,
      current && this.deps.running() ? strings.history.forkRunning : undefined,
    ].filter(Boolean).join("\n\n");
    new ConfirmModal(
      this.app,
      {
        title: strings.history.deleteTitle,
        message,
        confirmLabel: strings.history.deleteConfirm,
        cancelLabel: strings.history.cancel,
      },
      (confirmed) => {
        if (!confirmed) return;
        void (async () => {
          if (await this.deps.delete(session)) {
            new Notice(strings.history.deleted);
            await this.load(true);
          } else {
            new Notice(strings.history.deleteFailed);
          }
        })();
      },
    ).open();
  }
}


