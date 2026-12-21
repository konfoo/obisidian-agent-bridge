/**
 * Per-view disclosure state. Native `<details>` elements supply the accessible
 * open/closed state; this remembers only what the user explicitly opened so
 * streamed updates can reuse the same element and keep it open, while new
 * disclosures start collapsed.
 */
export class DisclosureState {
  private readonly openKeys = new Set<string>();

  isOpen(key: string): boolean {
    return this.openKeys.has(key);
  }

  set(key: string, open: boolean): void {
    if (open) this.openKeys.add(key);
    else this.openKeys.delete(key);
  }

  toggle(key: string): boolean {
    const next = !this.isOpen(key);
    this.set(key, next);
    return next;
  }

  /** Forget keys that are no longer represented by the current timeline. */
  retain(keys: Iterable<string>): void {
    const keep = new Set(keys);
    for (const key of [...this.openKeys]) {
      if (!keep.has(key)) this.openKeys.delete(key);
    }
  }

  clear(): void {
    this.openKeys.clear();
  }
}
