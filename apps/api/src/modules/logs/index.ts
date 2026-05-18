import { Elysia } from "elysia";
import { Context, Effect, Layer } from "effect";

import { LogBus } from "./bus.js";
import { LogStore } from "./store.js";

export type { LogEntry } from "./bus.js";
export { LogBus } from "./bus.js";
export { LogStore } from "./store.js";

// --- Stream registry (lifecycle tracking for container log streams) ---

interface StopHandle {
  stop: () => void | Promise<void>;
}

const streams = new Map<string, StopHandle>();

export const stopStream = async (containerId: string): Promise<void> => {
  const existing = streams.get(containerId);
  if (existing) {
    streams.delete(containerId);
    await existing.stop();
  }
};

export const registerStream = async (containerId: string, handle: StopHandle): Promise<void> => {
  await stopStream(containerId);
  streams.set(containerId, handle);
};

export const stopAllStreams = async (): Promise<void> => {
  const stops: Promise<void>[] = [];

  for (const [containerId, stream] of streams) {
    streams.delete(containerId);
    stops.push(Promise.resolve(stream.stop()));
  }

  await Promise.all(stops);
};

export class LogStreams extends Context.Service<
  LogStreams,
  {
    registerStream(containerId: string, handle: StopHandle): Effect.Effect<void>;
    stopAllStreams: Effect.Effect<void>;
    stopStream(containerId: string): Effect.Effect<void>;
  }
>()("app/LogStreams") {
  static readonly layer = Layer.succeed(LogStreams)({
    registerStream: (containerId, handle) =>
      Effect.promise(() => registerStream(containerId, handle)),
    stopAllStreams: Effect.promise(stopAllStreams),
    stopStream: (containerId) => Effect.promise(() => stopStream(containerId)),
  });
}

// --- Elysia plugin (typesafe decoration for routes) ---

export const logBus = new LogBus();
export const logStore = new LogStore();

export const logsPlugin = new Elysia({ name: "logs-plugin" })
  .decorate("logBus", logBus)
  .decorate("logStore", logStore);
