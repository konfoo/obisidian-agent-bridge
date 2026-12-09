import { describe, expect, it } from "vitest";
import type { ElicitationFormRequest, ElicitationResponse } from "../src/acp/connection";
import { ElicitationCoordinator, collectElicitationAnswers } from "../src/ui/elicitation";

function request(overrides: Partial<ElicitationFormRequest> = {}): ElicitationFormRequest {
  return {
    message: "Which environment?",
    properties: {
      env: { type: "string", title: "Environment" },
      count: { type: "number", title: "Count" },
      tags: { type: "array", title: "Tags" },
      enabled: { type: "boolean", title: "Enabled" },
    },
    required: ["env", "tags"],
    ...overrides,
  };
}

describe("elicitation coordinator", () => {
  it("opens one form per request key and dismisses it without answering", () => {
    const opened: ElicitationFormRequest[] = [];
    const dismissed: ElicitationFormRequest[] = [];
    const answers: ElicitationResponse[] = [];
    const coordinator = new ElicitationCoordinator({
      open: (value) => {
        opened.push(value);
        return { dismiss: () => dismissed.push(value) };
      },
      answer: (response) => answers.push(response),
    });
    const pending = { key: 1, request: request() };

    coordinator.sync(pending);
    coordinator.sync(pending);
    expect(opened).toHaveLength(1);

    coordinator.sync(undefined);
    expect(dismissed).toHaveLength(1);
    expect(answers).toHaveLength(0);
  });

  it("replaces a form when a new request key arrives", () => {
    const opened: ElicitationFormRequest[] = [];
    const dismissed: ElicitationFormRequest[] = [];
    const coordinator = new ElicitationCoordinator({
      open: (value) => {
        opened.push(value);
        return { dismiss: () => dismissed.push(value) };
      },
      answer: () => undefined,
    });
    const first = request({ message: "First" });
    const second = request({ message: "Second" });

    coordinator.sync({ key: 1, request: first });
    coordinator.sync({ key: 2, request: second });

    expect(opened).toEqual([first, second]);
    expect(dismissed).toEqual([first]);
  });

  it("submits an answer once and clears the form", () => {
    let submit: ((response: ElicitationResponse) => void) | undefined;
    const answers: ElicitationResponse[] = [];
    const coordinator = new ElicitationCoordinator({
      open: (_request, onSubmit) => {
        submit = onSubmit;
        return { dismiss: () => undefined };
      },
      answer: (response) => answers.push(response),
    });

    coordinator.sync({ key: 1, request: request() });
    submit?.({ action: "decline" });
    coordinator.sync(undefined);
    coordinator.sync({ key: 1, request: request() });

    expect(answers).toEqual([{ action: "decline" }]);
  });
});

describe("elicitation answers", () => {
  it("reports missing required fields and omits empty optional values", () => {
    const result = collectElicitationAnswers(request(), new Map<string, unknown>([
      ["env", ""],
      ["count", "42"],
      ["tags", []],
      ["enabled", false],
    ]));

    expect(result.missing).toEqual(["Environment", "Tags"]);
    expect(result.content).toEqual({
      count: 42,
      enabled: false,
    });
  });

  it("accepts a complete form and converts numbers", () => {
    const result = collectElicitationAnswers(request(), new Map<string, unknown>([
      ["env", "staging"],
      ["count", "7"],
      ["tags", ["a", "b"]],
      ["enabled", false],
    ]));

    expect(result.missing).toEqual([]);
    expect(result.content).toEqual({
      env: "staging",
      count: 7,
      tags: ["a", "b"],
      enabled: false,
    });
  });
});
