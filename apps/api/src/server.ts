import { mkdir } from "node:fs/promises";

import { BunRuntime } from "@effect/platform-bun";
import { and, inArray, not } from "drizzle-orm";
import { Cause, Effect } from "effect";

import { app } from "./app.js";
import { CaddyRoutes } from "./modules/deployments/caddy.js";
import { containerMonitor } from "./modules/runtime/container-monitor.js";
import { ContainerRuntime } from "./modules/runtime/docker.js";
import * as logStreams from "./modules/logs/index.js";
import { apiEnv } from "./shared/config/env.js";
import { paths } from "./shared/config/paths.js";
import { DatabaseClient } from "./shared/db/client.js";
import { runMigrations } from "./shared/db/migrate.js";
import { deployments } from "./shared/db/schema.js";
import { appRuntime, runAppEffect } from "./shared/effect/runtime.js";
import type { AppServices } from "./shared/effect/runtime.js";
import { DatabaseError } from "./shared/errors.js";
import { appLogger } from "./shared/logger.js";

const TERMINAL_STATUSES = ["running", "failed"] as const;

const ensureDirectories = Effect.all(
  [
    Effect.promise(() => mkdir(paths.data, { recursive: true })),
    Effect.promise(() => mkdir(paths.logs, { recursive: true })),
    Effect.promise(() => mkdir(paths.uploads, { recursive: true })),
    Effect.promise(() => mkdir(paths.sources, { recursive: true })),
    Effect.promise(() => mkdir(paths.builds, { recursive: true })),
  ],
  { concurrency: "unbounded", discard: true },
).pipe(Effect.withSpan("startup.ensure-directories"));

const failOrphanedDeployments = Effect.gen(function* failOrphanedDeploymentsEffect() {
  const db = yield* DatabaseClient;
  const containers = yield* ContainerRuntime;
  const caddy = yield* CaddyRoutes;

  const orphaned = yield* db
    .select({ containerId: deployments.containerId, id: deployments.id })
    .from(deployments)
    .where(and(not(inArray(deployments.status, [...TERMINAL_STATUSES]))))
    .pipe(
      Effect.mapError(
        (cause) => new DatabaseError({ cause, operation: "fetch orphaned deployments" }),
      ),
    );

  if (orphaned.length === 0) {
    return 0;
  }

  yield* Effect.forEach(
    orphaned,
    (row) =>
      Effect.gen(function* cleanupOrphanEffect() {
        if (row.containerId) {
          yield* containers
            .stopContainer(row.containerId)
            .pipe(Effect.catchCause(() => Effect.void));
          yield* containers
            .removeContainer(row.containerId)
            .pipe(Effect.catchCause(() => Effect.void));
        }

        yield* caddy.removeRoute(row.id).pipe(Effect.catchCause(() => Effect.void));
      }),
    { concurrency: 4, discard: true },
  );

  const ids = orphaned.map((deployment) => deployment.id);

  yield* db
    .update(deployments)
    .set({
      error: "server restarted while deployment was in progress",
      status: "failed",
    })
    .where(inArray(deployments.id, ids))
    .pipe(
      Effect.mapError(
        (cause) => new DatabaseError({ cause, operation: "mark orphaned as failed" }),
      ),
      Effect.asVoid,
    );

  appLogger.warn({ count: ids.length }, "marked orphaned deployments as failed");
  return ids.length;
}).pipe(Effect.withSpan("startup.fail-orphaned-deployments"));

const markInFlightAsFailed = Effect.gen(function* markInFlightAsFailedEffect() {
  const db = yield* DatabaseClient;

  yield* db
    .update(deployments)
    .set({ error: "server shutting down", status: "failed" })
    .where(and(not(inArray(deployments.status, [...TERMINAL_STATUSES]))))
    .pipe(
      Effect.mapError(
        (cause) => new DatabaseError({ cause, operation: "mark in-flight as failed" }),
      ),
      Effect.asVoid,
    );
}).pipe(Effect.withSpan("shutdown.mark-in-flight-failed"));

const serveHttp = Effect.acquireRelease(
  Effect.sync(() => {
    const server = app.listen(apiEnv.PORT);

    appLogger.info({ url: `http://localhost:${apiEnv.PORT}/api` }, "Elysia server started");
    appLogger.info(
      { url: `http://localhost:${apiEnv.PORT}/api/openapi` },
      "OpenAPI docs available",
    );

    return server;
  }),
  (server) => Effect.sync(() => server.stop(true)),
);

const runAppProgram = <A, E>(effect: Effect.Effect<A, E, AppServices>) =>
  Effect.tryPromise({
    catch: (cause) => cause,
    try: () => runAppEffect(effect),
  });

const shutdown = Effect.gen(function* shutdownEffect() {
  yield* Effect.promise(() => logStreams.stopAllStreams()).pipe(
    Effect.catchCause(() => Effect.void),
  );
  yield* runAppProgram(markInFlightAsFailed).pipe(Effect.catchCause(() => Effect.void));
  yield* Effect.promise(() => appRuntime.dispose()).pipe(Effect.catchCause(() => Effect.void));
});

const startup = Effect.gen(function* startupEffect() {
  yield* ensureDirectories;
  yield* runAppProgram(runMigrations());

  const orphanCount = yield* runAppProgram(failOrphanedDeployments);
  if (orphanCount > 0) {
    appLogger.info({ count: orphanCount }, "orphaned deployments cleaned");
  }
});

const main = Effect.gen(function* mainEffect() {
  yield* startup;
  yield* serveHttp;
  yield* containerMonitor.pipe(Effect.forkScoped);
  yield* Effect.addFinalizer(() => shutdown);
  yield* Effect.never;
}).pipe(
  Effect.scoped,
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      appLogger.fatal({ cause: Cause.pretty(cause) }, "server failed");
      process.exitCode = 1;
    }),
  ),
);

BunRuntime.runMain(main, { disableErrorReporting: true });
