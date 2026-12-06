import type { McpUiStyles } from "@modelcontextprotocol/ext-apps";

/** MCP Apps color variables and the Obsidian variables that carry the same role. */
const COLOR_VARIABLES: Record<string, string> = {
  "--color-background-primary": "--background-primary",
  "--color-background-secondary": "--background-secondary",
  "--color-background-tertiary": "--background-secondary-alt",
  "--color-background-inverse": "--text-normal",
  "--color-background-danger": "--background-modifier-error",
  "--color-background-success": "--background-modifier-success",
  "--color-text-primary": "--text-normal",
  "--color-text-secondary": "--text-muted",
  "--color-text-tertiary": "--text-faint",
  "--color-text-inverse": "--background-primary",
  "--color-text-danger": "--text-error",
  "--color-text-success": "--text-success",
  "--color-text-warning": "--text-warning",
  "--color-border-primary": "--background-modifier-border",
  "--color-border-secondary": "--background-modifier-border-hover",
  "--color-border-danger": "--text-error",
  "--color-border-success": "--text-success",
  "--color-border-warning": "--text-warning",
  "--color-ring-primary": "--interactive-accent",
};

const FONT_VARIABLES: Record<string, string> = {
  "--font-sans": "--font-interface",
  "--font-mono": "--font-monospace",
};

/**
 * Resolves the current Obsidian theme into concrete values for an App.
 *
 * Custom properties do not cross into the App's frame, so each variable is
 * resolved here. A hidden probe element reads the computed value, which also
 * unwraps variables that Obsidian defines in terms of other variables.
 */
export function hostStyleVariables(doc: Document): McpUiStyles {
  const win = doc.defaultView;
  if (!win || !doc.body) return {} as McpUiStyles;
  const probe = doc.createElement("span");
  probe.style.display = "none";
  doc.body.appendChild(probe);
  const computed = () => win.getComputedStyle(probe);
  // The value an undefined variable falls back to, used to detect missing theme variables.
  const missing = (): string => {
    probe.style.color = "var(--agent-bridge-undefined)";
    const value = computed().color;
    probe.style.color = "";
    return value;
  };
  try {
    const fallback = missing();
    const variables: Record<string, string> = {};
    for (const [name, source] of Object.entries(COLOR_VARIABLES)) {
      probe.style.color = `var(${source})`;
      const value = computed().color;
      probe.style.color = "";
      if (value && value !== fallback) variables[name] = value;
    }
    for (const [name, source] of Object.entries(FONT_VARIABLES)) {
      probe.style.fontFamily = `var(${source})`;
      const value = computed().fontFamily;
      probe.style.fontFamily = "";
      if (value) variables[name] = value;
    }
    // Keys are the MCP Apps style variables; the cast records that they follow the SDK's list.
    return variables as unknown as McpUiStyles;
  } finally {
    probe.remove();
  }
}
