import { describe, expect, it } from "vitest";
import { parseKeyValue, parseLines } from "../src/settings-parsers";

describe("settings parsers", () => {
  it("parses key=value lines and ignores malformed ones", () => {
    expect(parseKeyValue("A=1\n\n B = two words \nbroken\n=C")).toEqual({ A: "1", B: "two words" });
  });

  it("parses one argument per line", () => {
    expect(parseLines(" -y \n @scope/pkg@1.2.3\n")).toEqual(["-y", "@scope/pkg@1.2.3"]);
  });
});
