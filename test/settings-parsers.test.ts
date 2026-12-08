import { describe, expect, it } from "vitest";
import { buildAgentEnvironment, parseKeyValue, parseLines } from "../src/settings-parsers";

describe("settings parsers", () => {
  it("parses key=value lines and ignores malformed ones", () => {
    expect(parseKeyValue("A=1\n\n B = two words \nbroken\n=C")).toEqual({ A: "1", B: "two words" });
  });

  it("parses one argument per line", () => {
    expect(parseLines(" -y \n @scope/pkg@1.2.3\n")).toEqual(["-y", "@scope/pkg@1.2.3"]);
  });

  it("merges the environment and lets the dedicated API key win", () => {
    expect(buildAgentEnvironment(
      { PATH: "/bin", CODEX_API_KEY: "from-base" },
      "FOO=bar\nCODEX_API_KEY=from-text",
      "  from-field  ",
    )).toMatchObject({
      PATH: "/bin",
      FOO: "bar",
      CODEX_API_KEY: "from-field",
    });
  });

  it("keeps the textarea API key when the dedicated field is empty", () => {
    expect(buildAgentEnvironment(
      { PATH: "/bin" },
      "CODEX_API_KEY=from-text",
      "  ",
    ).CODEX_API_KEY).toBe("from-text");
  });
});
