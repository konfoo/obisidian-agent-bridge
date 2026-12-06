import { mkdirSync, renameSync, statSync, type WriteStream } from "node:fs";
import { createWriteStream } from "node:fs";
import { dirname } from "node:path";

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Append-only JSON-lines log for opt-in diagnostics. Entries may contain
 * conversation text, so the log is only written when the user enables it.
 */
export class DiagnosticLog {
  private stream?: WriteStream;

  constructor(private readonly filePath: string) {}

  get isOpen(): boolean {
    return this.stream !== undefined;
  }

  async open(): Promise<void> {
    mkdirSync(dirname(this.filePath), { recursive: true });
    try {
      if (statSync(this.filePath).size > MAX_BYTES) renameSync(this.filePath, `${this.filePath}.1`);
    } catch {
      // The file does not exist yet.
    }
    this.stream = createWriteStream(this.filePath, { flags: "a" });
  }

  write(entry: Record<string, unknown>): void {
    if (!this.stream) return;
    this.stream.write(`${JSON.stringify({ t: new Date().toISOString(), ...entry })}\n`);
  }

  async close(): Promise<void> {
    const stream = this.stream;
    this.stream = undefined;
    if (!stream) return;
    await new Promise<void>((resolve) => stream.end(resolve));
  }
}
