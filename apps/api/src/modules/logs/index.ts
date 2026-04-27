import { Elysia } from "elysia";

import { MemoryLogBus } from "./bus.js";
import { LogStore } from "./store.js";

export type { LogEntry, LogBus } from "./bus.js";
export { MemoryLogBus } from "./bus.js";
export { LogStore } from "./store.js";

// --- Stream registry (lifecycle tracking for container log streams) ---

interface StopHandle {
  stop: () => void;
}

const streams = new Map<string, StopHandle>();

export const stopStream = (containerId: string) => {
  const existing = streams.get(containerId);
  if (existing) {
    existing.stop();
    streams.delete(containerId);
  }
};

export const registerStream = (containerId: string, handle: StopHandle) => {
  stopStream(containerId);
  streams.set(containerId, handle);
};

export const stopAllStreams = () => {
  for (const [containerId, stream] of streams) {
    stream.stop();
    streams.delete(containerId);
  }
};

// --- Elysia plugin (typesafe decoration for routes) ---

export const logsPlugin = new Elysia({ name: "logs-plugin" })
  .decorate("logBus", new MemoryLogBus())
  .decorate("logStore", new LogStore());
