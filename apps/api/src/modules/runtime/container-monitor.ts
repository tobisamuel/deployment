import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import { and, eq } from "drizzle-orm";
import { Cause, Effect, Schedule } from "effect";

import { CaddyRoutes } from "../deployments/caddy.js";
import { logBus, stopStream } from "../logs/index.js";
import { DatabaseClient } from "../../shared/db/client.js";
import { deployments } from "../../shared/db/schema.js";
import { DatabaseError } from "../../shared/errors.js";
import { runAppEffect } from "../../shared/effect/runtime.js";
import { appLogger } from "../../shared/logger.js";
import { inspectContainer, watchContainerEvents } from "./docker.js";

type DestroyableStream = NodeJS.ReadableStream & {
  destroy?: () => void;
};

const closeStream = (stream: NodeJS.ReadableStream): void => {
  const { destroy } = stream as DestroyableStream;

  if (typeof destroy === "function") {
    destroy.call(stream);
  }
};

const markContainerFailed = (deploymentId: string) =>
  Effect.gen(function* markContainerFailedEffect() {
    const db = yield* DatabaseClient;
    const caddy = yield* CaddyRoutes;

    yield* db
      .update(deployments)
      .set({ error: "container exited unexpectedly", status: "failed" })
      .where(
        and(
          eq(deployments.id, deploymentId),
          eq(deployments.status, "running"),
        ),
      )
      .pipe(
        Effect.mapError(
          (cause) =>
            new DatabaseError({ cause, operation: "mark container death" }),
        ),
        Effect.catchCause(() => Effect.void),
      );

    yield* caddy
      .removeRoute(deploymentId)
      .pipe(Effect.catchCause(() => Effect.void));
  });

const handleContainerDeath = async (opts: {
  containerId: string;
  deploymentId: string;
  signal: AbortSignal;
}): Promise<void> => {
  await sleep(3000, undefined, { signal: opts.signal });

  let info: { status: string } | null = null;
  try {
    info = await inspectContainer(opts.containerId);
  } catch {
    // If Docker can no longer inspect the container, treat it as gone.
  }

  if (info?.status === "running") {
    return;
  }

  logBus.cleanup(opts.deploymentId);
  await stopStream(opts.containerId);
  try {
    await runAppEffect(markContainerFailed(opts.deploymentId));
  } catch (error) {
    appLogger.warn({ error, ...opts }, "failed to mark dead container");
  }
  appLogger.info(opts, "cleaned up dead container");
};

const monitorOnce = Effect.tryPromise({
  catch: (cause) => cause,
  try: async (signal) => {
    const stream = await watchContainerEvents();
    const rl = createInterface({ input: stream });
    const close = () => {
      closeStream(stream);
      rl.close();
    };

    signal.addEventListener("abort", close, { once: true });

    try {
      for await (const line of rl) {
        if (!line.trim()) {
          continue;
        }

        let event: unknown;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }

        if (
          !event ||
          typeof event !== "object" ||
          !("Actor" in event) ||
          !("id" in event)
        ) {
          continue;
        }

        const e = event as {
          id: string;
          Actor: { Attributes?: Record<string, string> };
        };
        const deploymentId = e.Actor?.Attributes?.["deployment"];

        if (!deploymentId || typeof e.id !== "string") {
          continue;
        }

        await handleContainerDeath({
          containerId: e.id,
          deploymentId,
          signal,
        });
      }
    } finally {
      signal.removeEventListener("abort", close);
      close();
    }
  },
});

export const containerMonitor = monitorOnce.pipe(
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      appLogger.warn(
        { cause: Cause.pretty(cause) },
        "container monitor disconnected",
      );
    }),
  ),
  Effect.repeat(Schedule.spaced("5 seconds")),
  Effect.withSpan("container.monitor"),
);
