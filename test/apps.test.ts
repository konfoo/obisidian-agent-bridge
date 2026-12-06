import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, sandboxProxyDocument } from "../src/apps/sandbox";
import { parseKeyValue, parseLines, parseServerConfigs } from "../src/settings-parsers";

describe("App content security policy", () => {
  it("blocks everything the resource does not declare", () => {
    const policy = buildContentSecurityPolicy(undefined);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'self';");
    expect(policy).toContain("frame-src 'none'");
    expect(policy).toContain("object-src 'none'");
  });

  it("allows only the plain origins the resource declares", () => {
    const policy = buildContentSecurityPolicy({
      connectDomains: ["https://api.example.com", "*", "https://evil.test/path", "javascript:alert(1)"],
      resourceDomains: ["https://cdn.example.com/"],
    });
    expect(policy).toContain("connect-src 'self' https://api.example.com;");
    expect(policy).toContain("script-src 'self' 'unsafe-inline' https://cdn.example.com");
    expect(policy).not.toContain("*");
    expect(policy).not.toContain("evil.test");
    expect(policy).not.toContain("javascript:");
  });

  it("places the policy and the host origin in the sandbox proxy document", () => {
    const document = sandboxProxyDocument(undefined, "app://obsidian.md");
    expect(document).toContain('content="default-src');
    expect(document).toContain('"app://obsidian.md"');
  });
});

describe("settings parsers", () => {
  it("parses key=value lines and ignores malformed ones", () => {
    expect(parseKeyValue("A=1\n\n B = two words \nbroken\n=C")).toEqual({ A: "1", B: "two words" });
  });

  it("parses one argument per line", () => {
    expect(parseLines(" -y \n @scope/pkg@1.2.3\n")).toEqual(["-y", "@scope/pkg@1.2.3"]);
  });

  it("parses stdio and http server lines", () => {
    expect(parseServerConfigs("docs | npx -y my-mcp-server --flag\nremote | https://example.com/mcp")).toEqual([
      { type: "stdio", name: "docs", command: "npx", args: ["-y", "my-mcp-server", "--flag"] },
      { type: "http", name: "remote", url: "https://example.com/mcp" },
    ]);
  });

  it("reports the line of a malformed server entry", () => {
    expect(() => parseServerConfigs("good | npx server\nno separator")).toThrow("2 行目");
  });
});
