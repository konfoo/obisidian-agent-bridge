import { describe, expect, it } from "vitest";
import { DisclosureState } from "../src/ui/disclosure-state";

describe("disclosure state", () => {
  it("defaults every disclosure to closed", () => {
    const state = new DisclosureState();
    expect(state.isOpen("activity:first")).toBe(false);
    expect(state.isOpen("files:second")).toBe(false);
  });

  it("retains open state for reused keys across summary updates", () => {
    const state = new DisclosureState();
    state.set("activity:group", true);
    state.set("thoughts:nested", true);
    state.retain(["activity:group", "thoughts:nested", "tool_call:new"]);
    expect(state.isOpen("activity:group")).toBe(true);
    expect(state.isOpen("thoughts:nested")).toBe(true);
    expect(state.isOpen("tool_call:new")).toBe(false);
  });

  it("removes stale keys when work disappears or the session resets", () => {
    const state = new DisclosureState();
    state.set("activity:old", true);
    state.set("files:old", true);
    state.retain(["files:old"]);
    expect(state.isOpen("activity:old")).toBe(false);
    expect(state.isOpen("files:old")).toBe(true);
    state.clear();
    expect(state.isOpen("files:old")).toBe(false);
  });

  it("supports closing and toggling explicitly", () => {
    const state = new DisclosureState();
    expect(state.toggle("activity:first")).toBe(true);
    expect(state.isOpen("activity:first")).toBe(true);
    expect(state.toggle("activity:first")).toBe(false);
    expect(state.isOpen("activity:first")).toBe(false);
    state.set("activity:first", true);
    state.set("activity:first", false);
    expect(state.isOpen("activity:first")).toBe(false);
  });
});
