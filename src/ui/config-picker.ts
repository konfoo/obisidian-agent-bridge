import { filterConfigItems } from "./session-config";

export interface ConfigPickerItem {
  value: string;
  label: string;
  description?: string;
  selected: boolean;
  group?: string;
  disabled?: boolean;
  danger?: boolean;
}

export interface ConfigPickerSection {
  id?: string;
  title: string;
  items: ConfigPickerItem[];
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
}

/** A small anchored picker used by the combined model/reasoning control. */
export class ConfigPicker {
  private element?: HTMLElement;
  private cleanup?: () => void;

  open(
    anchor: HTMLElement,
    sections: ConfigPickerSection[],
    onSelect: (section: ConfigPickerSection, item: ConfigPickerItem) => void,
  ): void {
    this.close();
    const doc = anchor.ownerDocument;
    const win = doc.defaultView;
    const element = doc.body.createDiv({ cls: "agent-bridge-config-picker" });
    this.element = element;

    const renderItems = (
      container: HTMLElement,
      items: ConfigPickerItem[],
      section: ConfigPickerSection,
    ): void => {
      container.empty();
      if (items.length === 0) {
        container.createDiv({
          cls: "agent-bridge-config-picker-empty",
          text: section.emptyText ?? "",
        });
        return;
      }
      let group: string | undefined;
      for (const item of items) {
        if (item.group && item.group !== group) {
          group = item.group;
          container.createDiv({ cls: "agent-bridge-config-picker-group", text: group });
        }
        const button = container.createEl("button", {
          cls: "agent-bridge-config-picker-item",
          attr: {
            type: "button",
            role: "menuitemradio",
            "aria-checked": String(item.selected),
            ...(item.description ? { title: item.description } : {}),
          },
        });
        button.toggleClass("is-selected", item.selected);
        button.toggleClass("is-danger", item.danger === true);
        button.disabled = item.disabled === true;
        button.createSpan({ cls: "agent-bridge-config-picker-label", text: item.label });
        if (item.description) {
          button.createSpan({ cls: "agent-bridge-config-picker-description", text: item.description });
        }
        button.addEventListener("click", () => {
          this.close();
          onSelect(section, item);
        });
      }
    };

    for (const section of sections) {
      const sectionEl = element.createDiv({ cls: "agent-bridge-config-picker-section" });
      sectionEl.createDiv({ cls: "agent-bridge-config-picker-title", text: section.title });
      if (section.searchable) {
        const search = sectionEl.createEl("input", {
          cls: "agent-bridge-config-picker-search",
          attr: {
            type: "search",
            placeholder: section.searchPlaceholder ?? section.title,
            "aria-label": section.searchPlaceholder ?? section.title,
          },
        });
        const list = sectionEl.createDiv({ cls: "agent-bridge-config-picker-list" });
        const update = () => renderItems(list, filterConfigItems(section.items, search.value), section);
        search.addEventListener("input", update);
        update();
      } else {
        const list = sectionEl.createDiv({ cls: "agent-bridge-config-picker-list" });
        renderItems(list, section.items, section);
      }
    }

    const rect = anchor.getBoundingClientRect();
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const margin = 8;
    const maxLeft = Math.max(margin, (win?.innerWidth ?? rect.right) - width - margin);
    const left = Math.min(Math.max(rect.left, margin), maxLeft);
    let top = rect.top - height - 6;
    if (top < margin) top = rect.bottom + 6;
    element.style.left = `${left}px`;
    element.style.top = `${Math.max(margin, top)}px`;

    const onPointerDown = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && (element.contains(target) || anchor.contains(target))) return;
      this.close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") this.close();
    };
    const close = () => this.close();
    doc.addEventListener("pointerdown", onPointerDown, true);
    doc.addEventListener("keydown", onKeyDown, true);
    win?.addEventListener("resize", close);
    win?.addEventListener("scroll", close, true);
    this.cleanup = () => {
      doc.removeEventListener("pointerdown", onPointerDown, true);
      doc.removeEventListener("keydown", onKeyDown, true);
      win?.removeEventListener("resize", close);
      win?.removeEventListener("scroll", close, true);
    };

    const search = element.querySelector<HTMLElement>(".agent-bridge-config-picker-search");
    const selected = element.querySelector<HTMLElement>(".agent-bridge-config-picker-item.is-selected");
    (search ?? selected ?? element.querySelector<HTMLElement>(".agent-bridge-config-picker-item"))?.focus();
  }

  close(): void {
    this.cleanup?.();
    this.cleanup = undefined;
    this.element?.remove();
    this.element = undefined;
  }
}
