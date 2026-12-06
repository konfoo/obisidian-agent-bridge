import { describe, expect, it } from "vitest";
import { extractImageTargets, extractWikiLinks, replaceWikiLinks } from "../src/wiki/links";

describe("wiki links", () => {
  it("extracts note links but not image embeds or code", () => {
    const text = "See [[Note]] and [[folder/Other|alias]]. ![[image.png]]\n```\n[[Code]]\n```\n`[[Inline]]`";
    const links = extractWikiLinks(text);
    expect(links.map((link) => [link.target, link.alias])).toEqual([
      ["Note", undefined],
      ["folder/Other", "alias"],
    ]);
  });

  it("extracts note images from wikilinks and markdown embeds", () => {
    const note = "![[shot.png|300]] ![](attachments/photo.jpg) ![alt](https://example.com/a.png)\n```\n![[code.png]]\n```";
    expect(extractImageTargets(note)).toEqual([
      { target: "shot.png", kind: "wiki" },
      { target: "attachments/photo.jpg", kind: "markdown" },
    ]);
  });

  it("normalizes note links through the resolver and keeps aliases", () => {
    const text = "Use [[Note]] and [[Other|display]]; leave [[Missing]] and ![[image.png]].";
    const normalized = replaceWikiLinks(text, (target) => {
      if (target === "Note") return "folder/Note";
      if (target === "Other") return "folder/Other";
      return null;
    });
    expect(normalized).toBe("Use [[folder/Note]] and [[folder/Other|display]]; leave [[Missing]] and ![[image.png]].");
  });

  it("does not rewrite heading or block links", () => {
    const text = "[[Note#Heading]] [[Note^block]]";
    expect(replaceWikiLinks(text, () => "folder/Note")).toBe(text);
  });
});
