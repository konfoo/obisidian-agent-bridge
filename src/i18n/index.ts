import { en, type StringCatalog } from "./en";
import { ja } from "./ja";

export type Language = "en" | "ja";
export type { StringCatalog };

/** Maps an Obsidian language value to one of the supported languages. */
export function resolveLanguage(value: string | undefined | null): Language {
  return value?.toLocaleLowerCase().startsWith("ja") ? "ja" : "en";
}

let active: Language = "en";

/** The catalog for the active language. Importers see this live binding update. */
export let strings: StringCatalog = en;

/** Selects the catalog used by `strings`. */
export function setLanguage(language: Language): void {
  active = language;
  strings = language === "ja" ? ja : en;
}

export function currentLanguage(): Language {
  return active;
}

/** A BCP 47 tag for `Intl` formatting. */
export function localeTag(language: Language = active): string {
  return language === "ja" ? "ja-JP" : "en-US";
}
