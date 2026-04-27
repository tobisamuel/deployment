export interface LogEntry {
  seq: number;
  ts: number;
  stream: "build" | "deploy" | "app";
  line: string;
}

export interface LogBus {
  publish(channel: string, entry: LogEntry): void;
  subscribe(channel: string, fromSeq?: number): { entries: LogEntry[]; unsubscribe: () => void };
  history(channel: string, fromSeq?: number, limit?: number): LogEntry[];
}

const MAX_BUFFER = 1000;

export class MemoryLogBus implements LogBus {
  private readonly channels = new Map<string, LogEntry[]>();
  private readonly subscribers = new Map<string, Set<(entry: LogEntry) => void>>();

  publish(channel: string, entry: LogEntry): void {
    const buffer = this.channels.get(channel) ?? [];
    buffer.push(entry);

    if (buffer.length > MAX_BUFFER) {
      buffer.splice(0, buffer.length - MAX_BUFFER);
    }

    this.channels.set(channel, buffer);

    const subscribers = this.subscribers.get(channel);

    if (subscribers) {
      for (const subscriber of subscribers) {
        subscriber(entry);
      }
    }
  }

  subscribe(channel: string, fromSeq?: number): { entries: LogEntry[]; unsubscribe: () => void } {
    const buffer = this.channels.get(channel) ?? [];
    const entries = fromSeq ? buffer.filter((e) => e.seq > fromSeq) : [...buffer];

    const handler = (entry: LogEntry) => {
      if (fromSeq === undefined || entry.seq > fromSeq) {
        entries.push(entry);
      }
    };

    let subscribers = this.subscribers.get(channel);

    if (!subscribers) {
      subscribers = new Set();
      this.subscribers.set(channel, subscribers);
    }

    subscribers.add(handler);

    return {
      entries,
      unsubscribe: () => {
        subscribers?.delete(handler);
      },
    };
  }

  history(channel: string, fromSeq?: number, limit = 100): LogEntry[] {
    const buffer = this.channels.get(channel) ?? [];
    const filtered = fromSeq ? buffer.filter((e) => e.seq > fromSeq) : buffer;
    return filtered.slice(-limit);
  }
}
