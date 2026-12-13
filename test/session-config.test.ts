import { describe, expect, it } from "vitest";
import type { SessionConfigChoice, SessionConfigOption } from "../src/session/state";
import {
  collaborationChoices,
  configCurrentDisplayName,
  configCurrentName,
  configDisplayLabel,
  configSections,
  filterConfigItems,
  groupSessionConfig,
  isDangerousPermission,
} from "../src/ui/session-config";

function option(
  configId: string,
  category: string | undefined,
  currentValue: string,
  choices: SessionConfigChoice[],
): SessionConfigOption {
  return {
    configId,
    name: configId,
    ...(category ? { category } : {}),
    type: "select",
    currentValue,
    options: choices,
    raw: {},
  };
}

const model = option("model", "model", "m1", [
  { value: "m1", name: "6 Luna" },
  { value: "m2", name: "5.6 Luna" },
]);
const reasoning = option("reasoning_effort", "thought_level", "high", [
  { value: "low", name: "Low" },
  { value: "high", name: "High" },
]);
const mode = option("mode", "mode", "agent", [
  { value: "agent", name: "Auto review" },
  { value: "read-only", name: "Read only" },
  { value: "agent-full-access", name: "Full access" },
]);
const collaboration = option("collaboration_mode", "collaboration_mode", "default", [
  { value: "default", name: "Default" },
  { value: "plan", name: "Plan" },
]);

describe("session config grouping", () => {
  it("groups model, reasoning, permission, and collaboration by category", () => {
    const groups = groupSessionConfig([model, reasoning, mode, collaboration]);
    expect(groups.model).toBe(model);
    expect(groups.reasoning).toBe(reasoning);
    expect(groups.permission).toBe(mode);
    expect(groups.collaboration).toBe(collaboration);
    expect(groups.others).toEqual([]);
  });

  it("falls back to known config ids", () => {
    const fallbackModel = option("model", undefined, "m1", [{ value: "m1", name: "6 Luna" }]);
    const fallbackReasoning = option("reasoning_effort", undefined, "high", [{ value: "high", name: "High" }]);
    const groups = groupSessionConfig([fallbackModel, fallbackReasoning]);
    expect(groups.model).toBe(fallbackModel);
    expect(groups.reasoning).toBe(fallbackReasoning);
  });

  it("keeps model and reasoning names independent", () => {
    const groups = groupSessionConfig([model, reasoning]);
    expect(configCurrentName(groups.model!)).toBe("6 Luna");
    expect(configCurrentName(groups.reasoning!)).toBe("High");
    expect(groupSessionConfig([model]).reasoning).toBeUndefined();
    expect(groupSessionConfig([reasoning]).model).toBeUndefined();
  });

  it("reads the current choice name with a fallback", () => {
    expect(configCurrentName(model)).toBe("6 Luna");
    expect(configCurrentName(option("model", "model", "unknown", [{ value: "m1", name: "6 Luna" }]))).toBe("unknown");
  });

  it("builds sections without empty groups and marks the current value", () => {
    const sections = configSections(groupSessionConfig([model, reasoning]));
    expect(sections.map((section) => section.option.configId)).toEqual(["model", "reasoning_effort"]);
    expect(sections[0]?.items.find((item) => item.selected)?.label).toBe("6 Luna");
    expect(sections[1]?.items.find((item) => item.selected)?.label).toBe("High");
    expect(configSections(groupSessionConfig([model]))).toHaveLength(1);
  });

  it("flattens grouped choices and keeps the group label", () => {
    const grouped = option("model", "model", "m2", [
      { groupId: "standard", name: "Standard", options: [{ value: "m1", name: "6 Luna" }] },
      { groupId: "powerful", name: "Powerful", options: [{ value: "m2", name: "Astra" }] },
    ]);
    const items = configSections(groupSessionConfig([grouped]))[0]?.items ?? [];
    expect(items.map((item) => [item.group, item.label])).toEqual([
      ["Standard", "6 Luna"],
      ["Powerful", "Astra"],
    ]);
    expect(items.find((item) => item.selected)?.label).toBe("Astra");
  });

  it("filters picker items by label, description, or group", () => {
    const items = [
      { value: "m1", label: "6 Luna", description: "Fast", selected: false, group: "Standard" },
      { value: "m2", label: "Astra", description: "Hard tasks", selected: true, group: "Powerful" },
    ];
    expect(filterConfigItems(items, "astra").map((item) => item.label)).toEqual(["Astra"]);
    expect(filterConfigItems(items, "hard").map((item) => item.label)).toEqual(["Astra"]);
    expect(filterConfigItems(items, "power").map((item) => item.label)).toEqual(["Astra"]);
    expect(filterConfigItems(items, "")).toHaveLength(2);
    expect(filterConfigItems(items, "missing")).toEqual([]);
  });

  it("labels default and plan collaboration choices as Build and Plan", () => {
    const choices = collaborationChoices(collaboration);
    expect(choices.map((choice) => [choice.value, choice.label])).toEqual([
      ["default", "Build"],
      ["plan", "Plan"],
    ]);
    expect(choices.find((choice) => choice.selected)?.value).toBe("default");
  });

  it("uses English display names for dedicated locked options", () => {
    const labels = { permission: "Permissions", collaboration: "Build / Plan" };
    expect(configDisplayLabel(mode, labels)).toBe("Permissions");
    expect(configDisplayLabel(collaboration, labels)).toBe("Build / Plan");
    expect(configDisplayLabel(model, labels)).toBe("model");
  });

  it("maps the collaboration value to Build or Plan for a locked summary", () => {
    const planOption = option("collaboration_mode", "collaboration_mode", "plan", [
      { value: "default", name: "Default" },
      { value: "plan", name: "Plan" },
    ]);
    expect(configCurrentDisplayName(collaboration)).toBe("Build");
    expect(configCurrentDisplayName(planOption)).toBe("Plan");
    expect(configCurrentDisplayName(mode)).toBe("Auto review");
  });

  it("marks unrestricted permission presets as dangerous", () => {
    expect(isDangerousPermission("agent-full-access", "Full access")).toBe(true);
    expect(isDangerousPermission("bypassPermissions", "Bypass permissions")).toBe(true);
    expect(isDangerousPermission("agent", "Auto review")).toBe(false);
    expect(isDangerousPermission("read-only", "Read only")).toBe(false);
  });
});
