import { Elysia, t } from "elysia";
import { Effect, Schema } from "effect";

import { runAppEffect } from "../../shared/effect/runtime.js";
import { logsPlugin } from "../logs/index.js";
import type { LogEntry } from "../logs/index.js";

import { Deployments } from "./service.js";
import { DeploymentScheduler } from "./scheduler.js";
import { logsRoutes } from "../logs/handlers.js";
import { Uploads } from "./uploads.js";

const CreateDeploymentBody = Schema.Struct({
  source: Schema.Union([
    Schema.Struct({
      ref: Schema.optional(
        Schema.String.pipe(
          Schema.withDecodingDefaultKey(Effect.succeed("main")),
        ),
      ),
      type: Schema.Literal("git"),
      url: Schema.String,
    }),
    Schema.Struct({
      fileId: Schema.String,
      type: Schema.Literal("upload"),
    }),
  ]),
});
type CreateDeploymentBody = typeof CreateDeploymentBody.Type;

const DeploymentParams = Schema.Struct({ id: Schema.String });
const DeploymentQuery = Schema.Struct({
  cursor: Schema.optional(Schema.String),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(20))),
});

const makePublisher = async (
  deploymentId: string,
  logBus: { publish(channel: string, entry: LogEntry): void },
  logStore: {
    append(deploymentId: string, entry: LogEntry): void;
    lastEntry(deploymentId: string): Promise<LogEntry | undefined>;
  },
): Promise<(stream: LogEntry["stream"], line: string) => void> => {
  const last = await logStore.lastEntry(deploymentId);
  let seq = last?.seq ?? 0;

  return (stream, line) => {
    seq += 1;
    const entry: LogEntry = {
      line,
      seq,
      stream,
      ts: Date.now(),
    };
    logStore.append(deploymentId, entry);
    logBus.publish(deploymentId, entry);
  };
};

export const deploymentsRoutes = new Elysia({ prefix: "/deployments" })
  .use(logsPlugin)
  .post(
    "/",
    async ({ body, logBus, logStore }) => {
      const source =
        body.source.type === "git"
          ? {
              ref: body.source.ref ?? "main",
              type: "git" as const,
              url: body.source.url,
            }
          : { fileId: body.source.fileId, type: "upload" as const };

      const deployment = await runAppEffect(
        Deployments.use((deployments) =>
          deployments.create({
            ref: source.type === "git" ? source.url : source.fileId,
            type: source.type,
          }),
        ),
      );

      const publish = await makePublisher(deployment.id, logBus, logStore);
      await runAppEffect(
        DeploymentScheduler.use((scheduler) =>
          scheduler.enqueue({
            cleanup: () => logBus.cleanup(deployment.id),
            deploymentId: deployment.id,
            publish,
            source,
          }),
        ),
      );

      return { deployment };
    },
    {
      body: Schema.toStandardSchemaV1(CreateDeploymentBody),
      detail: { summary: "Create deployment", tags: ["Deployments"] },
    },
  )
  .get(
    "/",
    async ({ query }) => {
      const items = await runAppEffect(
        Deployments.use((deployments) =>
          deployments.list(query.cursor, query.limit),
        ),
      );
      return items;
    },
    {
      detail: { summary: "List deployments", tags: ["Deployments"] },
      query: Schema.toStandardSchemaV1(DeploymentQuery),
    },
  )
  .get(
    "/:id",
    async ({ params }) => {
      const deployment = await runAppEffect(
        Deployments.use((deployments) => deployments.getById(params.id)),
      );

      return { deployment };
    },
    {
      detail: { summary: "Get deployment", tags: ["Deployments"] },
      params: Schema.toStandardSchemaV1(DeploymentParams),
    },
  )
  .delete(
    "/:id",
    async ({ params }) => {
      await runAppEffect(
        Deployments.use((deployments) => deployments.destroy(params.id)),
      );
      return { deleted: true };
    },
    {
      detail: { summary: "Delete deployment", tags: ["Deployments"] },
      params: Schema.toStandardSchemaV1(DeploymentParams),
    },
  )
  .post(
    "/:id/redeploy",
    async ({ params, logBus, logStore }) => {
      const old = await runAppEffect(
        Deployments.use((deployments) => deployments.getById(params.id)),
      );

      const source =
        old.sourceType === "git"
          ? { type: "git" as const, url: old.sourceRef }
          : { fileId: old.sourceRef, type: "upload" as const };

      const deployment = await runAppEffect(
        Deployments.use((deployments) =>
          deployments.create({
            ref: old.sourceRef,
            type: source.type,
          }),
        ),
      );

      const publish = await makePublisher(deployment.id, logBus, logStore);
      await runAppEffect(
        DeploymentScheduler.use((scheduler) =>
          scheduler.enqueue({
            cleanup: () => logBus.cleanup(deployment.id),
            deploymentId: deployment.id,
            publish,
            source,
          }),
        ),
      );

      return { deployment };
    },
    {
      detail: { summary: "Redeploy", tags: ["Deployments"] },
      params: Schema.toStandardSchemaV1(DeploymentParams),
    },
  )
  .use(logsRoutes);

export const uploadsRoutes = new Elysia({ prefix: "/uploads" }).post(
  "/",
  async ({ body }) => {
    const { file } = body;
    const arrayBuffer = await file.arrayBuffer();

    const upload = await runAppEffect(
      Uploads.use((uploads) =>
        uploads.saveUpload(file.name, arrayBuffer, file.type),
      ),
    );

    return { upload };
  },
  {
    body: t.Object({
      file: t.File({
        maxSize: "100m",
      }),
    }),
    detail: { summary: "Upload a file", tags: ["Uploads"] },
  },
);
