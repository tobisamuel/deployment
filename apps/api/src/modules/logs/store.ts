import { createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import type { WriteStream } from "node:fs";
import { join } from "node:path";

import { paths } from "../../shared/config/paths.js";
import { appLogger } from "../../shared/logger.js";
import type { LogEntry } from "./bus.js";

export class LogStore {
  private readonly dir: string;
  private readonly streams = new Map<string, WriteStream>();

  constructor() {
    this.dir = paths.logs;
  }

  private filePath(deploymentId: string): string {
    return join(this.dir, `${deploymentId}.ndjson`);
  }

  private getStream(deploymentId: string): WriteStream {
    let stream = this.streams.get(deploymentId);
    if (!stream) {
      stream = createWriteStream(this.filePath(deploymentId), { flags: "a" });
      stream.on("error", (err) => {
        appLogger.error({ deploymentId, err }, "log write stream error");
        this.streams.delete(deploymentId);
      });
      this.streams.set(deploymentId, stream);
    }
    return stream;
  }

  append(deploymentId: string, entry: LogEntry): void {
    const line = `${JSON.stringify(entry)}\n`;
    this.getStream(deploymentId).write(line);
  }

  close(deploymentId?: string): void {
    if (deploymentId) {
      const stream = this.streams.get(deploymentId);
      if (stream) {
        stream.end();
        this.streams.delete(deploymentId);
      }
    } else {
      for (const stream of this.streams.values()) {
        stream.end();
      }
      this.streams.clear();
    }
  }

  readAfter(deploymentId: string, fromSeq: number): Promise<LogEntry[]> {
    return this.readFiltered(deploymentId, (entry) => entry.seq > fromSeq);
  }

  async lastEntry(deploymentId: string): Promise<LogEntry | undefined> {
    const all = await this.readFiltered(deploymentId, () => true);
    return all.at(-1);
  }

  private async readFiltered(
    deploymentId: string,
    predicate: (entry: LogEntry) => boolean,
  ): Promise<LogEntry[]> {
    let raw: string;
    try {
      raw = await readFile(this.filePath(deploymentId), "utf-8");
    } catch {
      return [];
    }

    const entries: LogEntry[] = [];

    for (const line of raw.split("\n")) {
      if (!line.trim()) {
        continue;
      }
      try {
        const entry = JSON.parse(line) as LogEntry;
        if (predicate(entry)) {
          entries.push(entry);
        }
      } catch {
        // skip malformed lines
      }
    }

    return entries;
  }
}
