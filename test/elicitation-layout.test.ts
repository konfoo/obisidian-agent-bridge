import { describe, expect, it } from "vitest";
import { adjustScrollForDockChange, estimateElicitationFieldHeight, packElicitationSteps } from "../src/ui/elicitation-layout";

describe("elicitation layout", () => {
  it("estimates taller rows for text and multi-select fields", () => {
    expect(estimateElicitationFieldHeight({ type: "string" })).toBe(72);
    expect(estimateElicitationFieldHeight({ type: "boolean" })).toBe(48);
    expect(estimateElicitationFieldHeight({ type: "array", enum: ["a", "b"] })).toBeGreaterThan(48);
  });

  it("keeps all fields in one step when they fit", () => {
    const fields = [100, 100, 100];
    expect(packElicitationSteps(fields, (value) => value, 400)).toEqual([[100, 100, 100]]);
  });

  it("splits fields at the target height and keeps a tall field alone", () => {
    const fields = [100, 100, 100, 400, 100];
    expect(packElicitationSteps(fields, (value) => value, 250)).toEqual([
      [100, 100],
      [100],
      [400],
      [100],
    ]);
  });

  it("follows the bottom when the dock grows", () => {
    expect(adjustScrollForDockChange({
      scrollTop: 500,
      previousScrollHeight: 1000,
      previousClientHeight: 500,
      nextScrollHeight: 1000,
      nextClientHeight: 400,
    })).toBe(600);
  });

  it("preserves the top anchor when reading earlier messages", () => {
    expect(adjustScrollForDockChange({
      scrollTop: 120,
      previousScrollHeight: 1000,
      previousClientHeight: 500,
      nextScrollHeight: 1000,
      nextClientHeight: 400,
    })).toBe(120);
  });
});
