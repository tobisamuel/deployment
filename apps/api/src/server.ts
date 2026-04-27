import { mkdir } from "node:fs/promises";

import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { and, not, inArray } from "drizzle-orm";

import { app } from "./app.js";
import { apiEnv } from "./shared/config/env.js";
import { paths } from "./shared/config/paths.js";
import { db } from "./shared/db/client.js";
import { deployments } from "./shared/db/schema.js";
import * as logStreams from "./modules/logs/index.js";
import { stopContainer, removeContainer } from "./modules/runtime/docker.js";
import { removeRoute } from "./modules/deployments/caddy.js";

// --- Startup ---

const ensureDirectories = async () => {
  await Promise.all([
    mkdir(paths.data, { recursive: true }),
    mkdir(paths.logs, { recursive: true }),
    mkdir(paths.uploads, { recursive: true }),
    mkdir(paths.sources, { recursive: true }),
    mkdir(paths.builds, { recursive: true }),
  ]);
};

const TERMINAL = ["running", "failed"] as const;

const failOrphanedDeployments = async (): Promise<number> => {
  const orphaned = await db
    .select({ containerId: deployments.containerId, id: deployments.id })
    .from(deployments)
    .where(and(not(inArray(deployments.status, [...TERMINAL]))));

  if (orphaned.length === 0) {
    return 0;
  }

  // Best-effort cleanup: stop containers and remove Caddy routes in parallel.
  // Errors are swallowed — the containers may already be dead after a crash.
  await Promise.allSettled(
    orphaned.flatMap((r) => [
      r.containerId ? stopContainer(r.containerId) : Promise.resolve(),
      r.containerId ? removeContainer(r.containerId) : Promise.resolve(),
      removeRoute(r.id),
    ]),
  );

  const ids = orphaned.map((r) => r.id);
  await db
    .update(deployments)
    .set({
      error: "server restarted while deployment was in progress",
      status: "failed",
    })
    .where(inArray(deployments.id, ids));

  console.log(`[startup] marked ${ids.length} orphaned deployment(s) as failed`);
  return ids.length;
};

// --- Shutdown ---

process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
  process.exit(1);
});

process.on("uncaughtException", (error) => {
  console.error("[uncaughtException]", error);
  process.exit(1);
});

const registerShutdownHooks = (cleanup: () => Promise<void>) => {
  let shuttingDown = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[shutdown] received ${signal}, cleaning up…`);
    await cleanup();
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
};

// --- Bootstrap ---

const bootstrap = async (): Promise<void> => {
  await ensureDirectories();

  migrate(db, { migrationsFolder: "src/shared/db/migrations" });

  await failOrphanedDeployments();

  const server = app.listen(apiEnv.PORT);
  console.log(`🦊 Elysia running at http://localhost:${apiEnv.PORT}/api`);
  console.log(`📚 OpenAPI docs at http://localhost:${apiEnv.PORT}/api/openapi`);

  registerShutdownHooks(() => {
    logStreams.stopAllStreams();
    server.stop(true);
    return Promise.resolve();
  });
};

try {
  await bootstrap();
} catch (error) {
  console.error("[fatal] bootstrap failed:", error);
  process.exit(1);
}
