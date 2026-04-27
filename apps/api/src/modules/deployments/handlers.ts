import { Elysia, t } from "elysia";

import { createDeploymentBody, deploymentParams, deploymentQuery } from "../../shared/db/model.js";
import { logsPlugin } from "../logs/index.js";
import type { LogEntry } from "../logs/index.js";

import * as service from "./service.js";
import { runDeploymentPipeline } from "./orchestrator.js";
import { logsRoutes } from "../logs/handlers.js";
import * as uploads from "./uploads.js";

let seqCounter = 0;
const nextSeq = () => {
  seqCounter += 1;
  return seqCounter;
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
          : {
              fileId: body.source.fileId,
              type: "upload" as const,
            };

      const deployment = await service.create({
        ref: source.type === "git" ? source.url : source.fileId,
        type: source.type,
      });

      const publish = (stream: LogEntry["stream"], line: string) => {
        const entry: LogEntry = { line, seq: nextSeq(), stream, ts: Date.now() };
        logStore.append(deployment.id, entry);
        logBus.publish(deployment.id, entry);
      };

      // Fire and forget - pipeline runs in background
      // We intentionally don't await here so the API returns immediately
      // while the deployment pipeline executes asynchronously.
      (async () => {
        try {
          await runDeploymentPipeline({ deploymentId: deployment.id, publish, source });
        } catch (error) {
          // Orchestrator is self-contained; reaching here means a programming error.
          console.error(`[deployment:${deployment.id}] unexpected pipeline error`, error);
        }
      })();

      return { deployment };
    },
    {
      body: createDeploymentBody,
      detail: { summary: "Create deployment", tags: ["Deployments"] },
    },
  )
  .get(
    "/",
    async ({ query }) => {
      const items = await service.list(query.cursor, query.limit);
      return items;
    },
    {
      detail: { summary: "List deployments", tags: ["Deployments"] },
      query: deploymentQuery,
    },
  )
  .get(
    "/:id",
    async ({ params }) => {
      const deployment = await service.getById(params.id);
      return { deployment };
    },
    {
      detail: { summary: "Get deployment", tags: ["Deployments"] },
      params: deploymentParams,
    },
  )
  .delete(
    "/:id",
    async ({ params }) => {
      await service.destroy(params.id);
      return { deleted: true };
    },
    {
      detail: { summary: "Delete deployment", tags: ["Deployments"] },
      params: deploymentParams,
    },
  )
  .post(
    "/:id/redeploy",
    async ({ params, logBus, logStore }) => {
      const old = await service.getById(params.id);

      const source =
        old.sourceType === "git"
          ? { type: "git" as const, url: old.sourceRef }
          : { fileId: old.sourceRef, type: "upload" as const };

      const deployment = await service.create({
        ref: old.sourceRef,
        type: source.type,
      });

      const publish = (stream: LogEntry["stream"], line: string) => {
        const entry: LogEntry = { line, seq: nextSeq(), stream, ts: Date.now() };
        logStore.append(deployment.id, entry);
        logBus.publish(deployment.id, entry);
      };

      (async () => {
        try {
          await runDeploymentPipeline({ deploymentId: deployment.id, publish, source });
        } catch (error) {
          console.error(`[deployment:${deployment.id}] unexpected pipeline error`, error);
        }
      })();

      return { deployment };
    },
    {
      detail: { summary: "Redeploy", tags: ["Deployments"] },
      params: deploymentParams,
    },
  )
  .use(logsRoutes);

export const uploadsRoutes = new Elysia({ prefix: "/uploads" }).post(
  "/",
  async ({ body }) => {
    const { file } = body;
    const arrayBuffer = await file.arrayBuffer();

    const upload = await uploads.saveUpload(file.name, arrayBuffer, file.type);

    return { upload };
  },
  {
    body: t.Object({
      file: t.File({ maxSize: "50m" }),
    }),
    detail: { summary: "Upload a file", tags: ["Uploads"] },
  },
);
