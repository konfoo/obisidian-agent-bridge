import { describe, expect, it } from "vitest";
import {
  adjustScrollForAnchorChange,
  adjustScrollForDockChange,
  estimateElicitationFieldHeight,
  packElicitationSteps,
  resolveTranscriptScroll,
} from "../src/ui/elicitation-layout";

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

  it("follows the bottom even when the previous anchor was far away", () => {
    expect(resolveTranscriptScroll({
      followBottom: true,
      scrollTop: 120,
      previousScrollHeight: 1000,
      previousClientHeight: 500,
      nextScrollHeight: 1200,
      nextClientHeight: 400,
    })).toBe(800);
  });

  it("preserves the anchor when follow mode is off", () => {
    expect(resolveTranscriptScroll({
      followBottom: false,
      scrollTop: 120,
      previousScrollHeight: 1000,
      previousClientHeight: 500,
      nextScrollHeight: 1200,
      nextClientHeight: 400,
    })).toBe(120);
  });

  it("moves the scroll position when content above the anchor grows", () => {
    expect(adjustScrollForAnchorChange({
      scrollTop: 300,
      previousAnchorTop: 100,
      nextAnchorTop: 160,
      maxScrollTop: 1000,
    })).toBe(360);
  });

  it("keeps the scroll position when the anchor does not move", () => {
    expect(adjustScrollForAnchorChange({
      scrollTop: 300,
      previousAnchorTop: 100,
      nextAnchorTop: 100,
      maxScrollTop: 1000,
    })).toBe(300);
  });

  it("does not scroll above the start", () => {
    expect(adjustScrollForAnchorChange({
      scrollTop: 10,
      previousAnchorTop: 200,
      nextAnchorTop: 100,
      maxScrollTop: 1000,
    })).toBe(0);
  });

  it("does not scroll past the end", () => {
    expect(adjustScrollForAnchorChange({
      scrollTop: 500,
      previousAnchorTop: 100,
      nextAnchorTop: 400,
      maxScrollTop: 600,
    })).toBe(600);
  });
});
