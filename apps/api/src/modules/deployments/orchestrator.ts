import { Effect } from "effect";

import { apiEnv } from "../../shared/config/env.js";
import type { AppError } from "../../shared/errors.js";
import { BuildRunner } from "../builds/railpack.js";
import { LogStreams } from "../logs/index.js";
import type { LogEntry } from "../logs/index.js";
import { ContainerRuntime } from "../runtime/docker.js";
import { SourceResolver } from "../sources/service.js";
import type { DeploymentSource } from "../sources/service.js";
import { CaddyRoutes } from "./caddy.js";
import { Deployments } from "./service.js";

type Publish = (stream: LogEntry["stream"], line: string) => void;

const errorMessage = (error: AppError): string => {
  switch (error._tag) {
    case "NotFoundError": {
      return error.id ? `${error.resource} '${error.id}' not found` : `${error.resource} not found`;
    }
    case "ConflictError":
    case "ValidationError": {
      return error.message;
    }
    case "DatabaseError": {
      return `database error: ${error.operation}`;
    }
    case "ExternalError": {
      return `external error: ${error.operation}`;
    }
    case "QueueFullError": {
      return "server is busy";
    }
    default: {
      throw new Error(`unhandled error tag: ${(error as { _tag: string })._tag}`);
    }
  }
};

export const runDeploymentPipeline = Effect.fn("runDeploymentPipeline")(
  function* runDeploymentPipeline(opts: {
    cleanup: () => void;
    deploymentId: string;
    source: DeploymentSource;
    publish: Publish;
  }) {
    const deployments = yield* Deployments;
    const containers = yield* ContainerRuntime;
    const caddy = yield* CaddyRoutes;
    const logs = yield* LogStreams;
    const sources = yield* SourceResolver;
    const builds = yield* BuildRunner;
    const { cleanup, deploymentId, source, publish } = opts;

    const imageTag = `app-${deploymentId.slice(0, 8)}`;
    const containerName = `dep-${deploymentId.slice(0, 8)}`;

    yield* deployments.startBuild(deploymentId);

    publish("deploy", "resolving source...");
    const resolved = yield* sources.resolveSource(deploymentId, source).pipe(
      Effect.catch((error: AppError) => {
        const message = errorMessage(error);
        publish("deploy", `[build] failed: ${message}`);

        return deployments.buildFailed(deploymentId, message).pipe(
          Effect.catchCause((recordCause) =>
            Effect.logError(
              `[deployment:${deploymentId}] failed to record build failure`,
              recordCause,
            ),
          ),
          Effect.tap(() => Effect.sync(cleanup)),
          Effect.as(null),
        );
      }),
    );

    if (resolved === null) {
      return;
    }

    publish("deploy", "building image with Railpack...");
    const build = yield* builds
      .runBuild({
        deploymentId,
        onLog: (line) => publish("build", line),
        sourcePath: resolved.projectDir,
        tag: imageTag,
      })
      .pipe(
        Effect.withSpan("deployment.build"),
        Effect.catch((error: AppError) => {
          const message = errorMessage(error);
          publish("deploy", `[build] failed: ${message}`);

          return deployments.buildFailed(deploymentId, message).pipe(
            Effect.catchCause((recordCause) =>
              Effect.logError(
                `[deployment:${deploymentId}] failed to record build failure`,
                recordCause,
              ),
            ),
            Effect.tap(() => Effect.sync(cleanup)),
            Effect.as(null),
          );
        }),
      );

    if (build === null) {
      return;
    }

    yield* deployments.buildSucceeded(deploymentId, build.imageTag);

    publish("deploy", "starting container...");
    const container = yield* containers
      .deploy({
        image: build.imageTag,
        labels: {
          deployment: deploymentId,
          image: build.imageTag,
        },
        name: containerName,
        network: "deployment_apps",
      })
      .pipe(
        Effect.withSpan("deployment.start-container"),
        Effect.catch((error) => {
          const message = errorMessage(error);
          publish("deploy", `[deploy] failed: ${message}`);

          return deployments.deployFailed(deploymentId, message).pipe(
            Effect.catchCause((recordCause) =>
              Effect.logError(
                `[deployment:${deploymentId}] failed to record deploy failure`,
                recordCause,
              ),
            ),
            Effect.tap(() => containers.removeImage(build.imageTag)),
            Effect.tap(() => Effect.sync(cleanup)),
            Effect.as(null),
          );
        }),
      );

    if (container === null) {
      return;
    }

    publish("deploy", `container started: ${container.containerId}`);
    publish("deploy", `waiting for health on port ${container.port}...`);
    const healthy = yield* containers.waitForHealthy(containerName, container.port).pipe(
      Effect.catch((error) => {
        const message = errorMessage(error);
        publish("deploy", `[deploy] failed: ${message}`);

        return deployments.deployFailed(deploymentId, message).pipe(
          Effect.catchCause((recordCause) =>
            Effect.logError(
              `[deployment:${deploymentId}] failed to record deploy failure`,
              recordCause,
            ),
          ),
          Effect.tap(() => containers.removeContainer(container.containerId)),
          Effect.tap(() => containers.removeImage(build.imageTag)),
          Effect.tap(() => Effect.sync(cleanup)),
          Effect.as(null),
        );
      }),
    );

    if (healthy === null) {
      return;
    }

    publish("deploy", "configuring Caddy route...");
    const routed = yield* caddy
      .addRoute({ containerName, deploymentId, port: container.port })
      .pipe(
        Effect.catch((error) => {
          const message = errorMessage(error);
          publish("deploy", `[deploy] failed: ${message}`);

          return deployments.deployFailed(deploymentId, message).pipe(
            Effect.catchCause((recordCause) =>
              Effect.logError(
                `[deployment:${deploymentId}] failed to record deploy failure`,
                recordCause,
              ),
            ),
            Effect.tap(() => containers.removeContainer(container.containerId)),
            Effect.tap(() => containers.removeImage(build.imageTag)),
            Effect.tap(() => Effect.sync(cleanup)),
            Effect.as(null),
          );
        }),
      );

    if (routed === null) {
      return;
    }

    const url = `http://${deploymentId}.${apiEnv.DEPLOYMENT_HOST_SUFFIX}`;
    yield* deployments.deploySucceeded(deploymentId, url, container.containerId);
    publish("deploy", `deployment running: ${url}`);

    const handle = yield* containers.streamLogs(container.containerId, (line) =>
      publish("app", line),
    );
    yield* logs.registerStream(container.containerId, handle);
  },
);
