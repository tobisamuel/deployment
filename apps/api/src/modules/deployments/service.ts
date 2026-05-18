import { customAlphabet } from "nanoid";
import { Context, Effect, Layer } from "effect";

import type { InsertDeployment, SelectDeployment } from "../../shared/db/model.js";
import { ConflictError, NotFoundError } from "../../shared/errors.js";
import type { AppError } from "../../shared/errors.js";
import { CaddyRoutes } from "./caddy.js";
import { LogStreams } from "../logs/index.js";
import { ContainerRuntime } from "../runtime/docker.js";

import { transition } from "./machine.js";
import { DeploymentRepo } from "./repo.js";
import type { DeploymentEvent } from "./types.js";

const ALPHABET = "23456789abcdefghijkmnopqrstuvwxyz";
const generateId = customAlphabet(ALPHABET, 8);

export interface DeploymentSourceInput {
  readonly type: "git" | "upload";
  readonly ref: string;
}

const applyEventPatch = (event: DeploymentEvent): Partial<InsertDeployment> => {
  switch (event.type) {
    case "build_succeeded": {
      return { imageTag: event.imageTag };
    }
    case "deploy_succeeded": {
      return { containerId: event.containerId, url: event.url };
    }
    case "build_failed":
    case "deploy_failed": {
      return { error: event.reason };
    }
    default: {
      return {};
    }
  }
};

export class Deployments extends Context.Service<
  Deployments,
  {
    applyEvent(id: string, event: DeploymentEvent): Effect.Effect<SelectDeployment, AppError>;
    buildFailed(id: string, reason: string): Effect.Effect<SelectDeployment, AppError>;
    buildSucceeded(id: string, imageTag: string): Effect.Effect<SelectDeployment, AppError>;
    create(source: DeploymentSourceInput): Effect.Effect<SelectDeployment, AppError>;
    deployFailed(id: string, reason: string): Effect.Effect<SelectDeployment, AppError>;
    deploySucceeded(
      id: string,
      url: string,
      containerId: string,
    ): Effect.Effect<SelectDeployment, AppError>;
    destroy(id: string): Effect.Effect<void, AppError>;
    getById(id: string): Effect.Effect<SelectDeployment, AppError>;
    list(cursor?: string, limit?: number): Effect.Effect<SelectDeployment[], AppError>;
    startBuild(id: string): Effect.Effect<SelectDeployment, AppError>;
  }
>()("app/Deployments") {
  static readonly layer = Layer.effect(
    Deployments,
    Effect.gen(function* layer() {
      const repo = yield* DeploymentRepo;
      const caddy = yield* CaddyRoutes;
      const logs = yield* LogStreams;
      const containers = yield* ContainerRuntime;

      const create = Effect.fn("Deployments.create")(function* create(
        source: DeploymentSourceInput,
      ) {
        const id = generateId();

        return yield* repo.create({
          containerId: null,
          createdAt: new Date(),
          error: null,
          id,
          imageTag: null,
          sourceRef: source.ref,
          sourceType: source.type,
          status: "pending",
          updatedAt: new Date(),
          url: null,
        });
      });

      const getById = Effect.fn("Deployments.getById")(function* getById(id: string) {
        const row = yield* repo.getById(id);

        if (!row) {
          return yield* new NotFoundError({ id, resource: "deployment" });
        }

        return row;
      });

      const list = (cursor?: string, limit?: number) =>
        repo.list(cursor, limit).pipe(Effect.withSpan("Deployments.list"));

      const destroy = Effect.fn("Deployments.destroy")(function* destroy(id: string) {
        const deployment = yield* getById(id);

        if (deployment.containerId) {
          yield* logs.stopStream(deployment.containerId);
        }

        yield* caddy.removeRoute(id).pipe(Effect.ignore);

        if (deployment.containerId) {
          yield* containers.stopContainer(deployment.containerId).pipe(Effect.ignore);
          yield* containers.removeContainer(deployment.containerId).pipe(Effect.ignore);
        }

        if (deployment.imageTag) {
          yield* containers.removeImage(deployment.imageTag).pipe(Effect.ignore);
        }

        yield* repo.remove(id);
      });

      const applyEvent = Effect.fn("Deployments.applyEvent")(function* applyEvent(
        id: string,
        event: DeploymentEvent,
      ) {
        const current = yield* getById(id);

        // Effect.sync: any throw from transition() becomes a Die defect —
        // illegal transitions are bugs, not recoverable errors.
        const nextStatus = yield* Effect.sync(() => transition(current.status, event));

        const patch = applyEventPatch(event);

        const updated = yield* repo.update(id, current.status, {
          status: nextStatus,
          updatedAt: new Date(),
          ...patch,
        });

        if (!updated) {
          return yield* new ConflictError({
            message: `deployment ${id} status changed concurrently (expected ${current.status})`,
          });
        }

        return updated;
      });

      const startBuild = (id: string) =>
        applyEvent(id, { type: "start_build" }).pipe(Effect.withSpan("Deployments.startBuild"));

      const buildSucceeded = (id: string, imageTag: string) =>
        applyEvent(id, { imageTag, type: "build_succeeded" }).pipe(
          Effect.withSpan("Deployments.buildSucceeded"),
        );

      const buildFailed = (id: string, reason: string) =>
        applyEvent(id, { reason, type: "build_failed" }).pipe(
          Effect.withSpan("Deployments.buildFailed"),
        );

      const deploySucceeded = (id: string, url: string, containerId: string) =>
        applyEvent(id, { containerId, type: "deploy_succeeded", url }).pipe(
          Effect.withSpan("Deployments.deploySucceeded"),
        );

      const deployFailed = (id: string, reason: string) =>
        applyEvent(id, { reason, type: "deploy_failed" }).pipe(
          Effect.withSpan("Deployments.deployFailed"),
        );

      return Deployments.of({
        applyEvent,
        buildFailed,
        buildSucceeded,
        create,
        deployFailed,
        deploySucceeded,
        destroy,
        getById,
        list,
        startBuild,
      });
    }),
  );
}
