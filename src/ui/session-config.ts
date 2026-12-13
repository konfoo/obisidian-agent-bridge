import type {
  SessionConfigChoice,
  SessionConfigOption,
  SessionConfigValue,
} from "../session/state";

export interface SessionConfigGroups {
  model?: SessionConfigOption;
  reasoning?: SessionConfigOption;
  permission?: SessionConfigOption;
  collaboration?: SessionConfigOption;
  others: SessionConfigOption[];
}

export interface SessionConfigItem {
  value: string;
  label: string;
  description?: string;
  selected: boolean;
  group?: string;
}

export interface SessionConfigSection {
  option: SessionConfigOption;
  title: string;
  items: SessionConfigItem[];
}

function isModelOption(option: SessionConfigOption): boolean {
  return option.category === "model" || option.configId === "model";
}

function isReasoningOption(option: SessionConfigOption): boolean {
  return option.category === "thought_level" || option.configId === "reasoning_effort";
}

function isPermissionOption(option: SessionConfigOption): boolean {
  return option.category === "mode" || option.configId === "mode";
}

function isCollaborationOption(option: SessionConfigOption): boolean {
  return option.category === "collaboration_mode" || option.configId === "collaboration_mode";
}

/** Splits the advertised options into the dedicated controls and the rest. */
export function groupSessionConfig(options: SessionConfigOption[]): SessionConfigGroups {
  const model = options.find(isModelOption);
  const reasoning = options.find(isReasoningOption);
  const permission = options.find(isPermissionOption);
  const collaboration = options.find(isCollaborationOption);
  const dedicated = new Set([model, reasoning, permission, collaboration]);
  return {
    model,
    reasoning,
    permission,
    collaboration,
    others: options.filter((option) => !dedicated.has(option)),
  };
}

function findChoice(option: SessionConfigOption, value: string): SessionConfigValue | undefined {
  for (const choice of option.options) {
    if ("groupId" in choice) {
      const match = choice.options.find((candidate) => candidate.value === value);
      if (match) return match;
    } else if (choice.value === value) {
      return choice;
    }
  }
  return undefined;
}

/** The visible name of the current value, falling back to the raw value. */
export function configCurrentName(option: SessionConfigOption): string {
  return findChoice(option, String(option.currentValue))?.name ?? String(option.currentValue);
}

export interface ConfigDisplayLabels {
  permission: string;
  collaboration: string;
}

/** The English name shown for a dedicated option, matching its control. */
export function configDisplayLabel(
  option: SessionConfigOption,
  labels: ConfigDisplayLabels,
): string {
  if (isPermissionOption(option)) return labels.permission;
  if (isCollaborationOption(option)) return labels.collaboration;
  return option.name;
}

/** Filters picker items by label, description, or group name. */
export function filterConfigItems(
  items: SessionConfigItem[],
  query: string,
): SessionConfigItem[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return items;
  return items.filter((item) =>
    [item.label, item.description, item.group]
      .filter((value): value is string => Boolean(value))
      .some((value) => value.toLocaleLowerCase().includes(needle)),
  );
}

function itemsOf(option: SessionConfigOption): SessionConfigItem[] {
  const items: SessionConfigItem[] = [];
  const append = (choice: SessionConfigValue, group?: string) => {
    items.push({
      value: choice.value,
      label: choice.name,
      ...(choice.description ? { description: choice.description } : {}),
      selected: choice.value === String(option.currentValue),
      ...(group ? { group } : {}),
    });
  };
  for (const choice of option.options as SessionConfigChoice[]) {
    if ("groupId" in choice) {
      for (const child of choice.options) append(child, choice.name);
    } else {
      append(choice);
    }
  }
  if (!items.some((item) => item.selected)) {
    const value = String(option.currentValue);
    items.push({ value, label: value, selected: true });
  }
  return items;
}

/** One picker section for an option. */
export function configSection(option: SessionConfigOption): SessionConfigSection {
  return { option, title: option.name, items: itemsOf(option) };
}

/** The picker sections for the options that have adjacent controls. */
export function configSections(groups: SessionConfigGroups): SessionConfigSection[] {
  const sections: SessionConfigSection[] = [];
  for (const option of [groups.model, groups.reasoning]) {
    if (!option) continue;
    sections.push(configSection(option));
  }
  return sections;
}

/** Collaboration choices with the Build/Plan display names. */
export function collaborationChoices(option: SessionConfigOption): SessionConfigItem[] {
  return configSection(option).items.map((item) => ({
    ...item,
    label: item.value === "default" ? "Build" : item.value === "plan" ? "Plan" : item.label,
  }));
}

/** The current value with the collaboration display names applied. */
export function configCurrentDisplayName(option: SessionConfigOption): string {
  if (isCollaborationOption(option)) {
    return collaborationChoices(option).find((item) => item.selected)?.label ?? configCurrentName(option);
  }
  return configCurrentName(option);
}

/** A display hint for permission presets that grant unrestricted access. */
export function isDangerousPermission(value: string, name?: string): boolean {
  const text = `${value} ${name ?? ""}`.toLocaleLowerCase();
  return text.includes("full") || text.includes("unrestricted") || text.includes("bypass");
}
