import type { Effect } from "effect";
import { Cause, Exit, Layer, ManagedRuntime } from "effect";
import * as BunServices from "@effect/platform-bun/BunServices";

import { BuildRunner } from "../../modules/builds/railpack.js";
import { CaddyRoutes } from "../../modules/deployments/caddy.js";
import { DeploymentRepo } from "../../modules/deployments/repo.js";
import { DeploymentScheduler } from "../../modules/deployments/scheduler.js";
import { Deployments } from "../../modules/deployments/service.js";
import { Uploads } from "../../modules/deployments/uploads.js";
import { LogStreams } from "../../modules/logs/index.js";
import { ContainerRuntime } from "../../modules/runtime/docker.js";
import { SourceResolver } from "../../modules/sources/service.js";
import { DatabaseClient } from "../db/client.js";
import { appLogger } from "../logger.js";
import { extractError } from "./failure.js";

const PlatformLayer = BunServices.layer;
const DatabaseLayer = DatabaseClient.layer;
const BuildRunnerLayer = BuildRunner.layer.pipe(Layer.provide(PlatformLayer));

const InfrastructureLayer = Layer.mergeAll(
  DatabaseClient.layer,
  CaddyRoutes.layer,
  LogStreams.layer,
  ContainerRuntime.layer,
  BuildRunnerLayer,
);

const UploadsLayer = Uploads.layer.pipe(Layer.provide(InfrastructureLayer));
const SourceResolverLayer = SourceResolver.layer.pipe(
  Layer.provide(Layer.mergeAll(UploadsLayer, PlatformLayer)),
);
const DeploymentRepoLayer = DeploymentRepo.layer.pipe(Layer.provide(DatabaseLayer));

const DeploymentServicesLayer = Layer.mergeAll(
  CaddyRoutes.layer,
  LogStreams.layer,
  ContainerRuntime.layer,
);

const DeploymentsLayer = Deployments.layer.pipe(
  Layer.provide(Layer.mergeAll(DeploymentRepoLayer, DeploymentServicesLayer)),
);

const PipelineLayer = Layer.mergeAll(
  InfrastructureLayer,
  UploadsLayer,
  SourceResolverLayer,
  DeploymentRepoLayer,
  DeploymentsLayer,
);

const DeploymentSchedulerLayer = DeploymentScheduler.layer.pipe(Layer.provide(PipelineLayer));

export const AppLayer = Layer.mergeAll(PipelineLayer, DeploymentSchedulerLayer);

export const appMemoMap = Layer.makeMemoMapUnsafe();

export const appRuntime = ManagedRuntime.make(AppLayer, {
  memoMap: appMemoMap,
});

export type AppServices = ManagedRuntime.ManagedRuntime.Services<typeof appRuntime>;

export const runAppEffect = async <A, E>(effect: Effect.Effect<A, E, AppServices>): Promise<A> => {
  const exit = await appRuntime.runPromiseExit(effect);

  if (Exit.isSuccess(exit)) {
    return exit.value;
  }

  if (exit.cause.reasons.some(Cause.isDieReason)) {
    appLogger.error({ cause: Cause.pretty(exit.cause) }, "defect in effect program");
  }

  throw extractError(exit.cause);
};
