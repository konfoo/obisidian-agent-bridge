const pad = (value: number): string => String(value).padStart(2, "0");

/** A vault-relative folder, without leading/trailing slashes and `..` segments. */
export function exportFolderPath(value: string): string {
  const parts = value
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim().replace(/[<>:"|?*]/g, " ").trim())
    .filter((part) => part && part !== "." && part !== "..");
  return parts.join("/") || "Agent Bridge";
}

/** A filename-safe version of the session title. */
export function exportBaseName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|#^]/g, " ")
    .replace(/[\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || "会話";
}

/** A local-time filename stamp: `2026-12-06 1530`. */
export function exportTimestamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}`;
}
