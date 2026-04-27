import { apiEnv } from "../../shared/config/env.js";
import { runBuild } from "../builds/railpack.js";
import { resolveSource } from "../sources/service.js";
import type { DeploymentSource } from "../sources/service.js";
import * as runtime from "../runtime/docker.js";
import { addRoute } from "./caddy.js";
import * as logStreams from "../logs/index.js";
import type { LogEntry } from "../logs/index.js";
import * as service from "./service.js";

type Publish = (stream: LogEntry["stream"], line: string) => void;

const toError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)));

const makeBuildFailHandler =
  (deploymentId: string, publish: Publish) =>
  async (err: unknown): Promise<null> => {
    const { message } = toError(err);
    publish("deploy", `[build] failed: ${message}`);
    console.error(`[deployment:${deploymentId}] build failed`, err);
    try {
      await service.buildFailed(deploymentId, message);
    } catch (error) {
      console.error(`[deployment:${deploymentId}] failed to record build failure`, error);
    }
    return null;
  };

const makeDeployFailHandler =
  (deploymentId: string, publish: Publish) =>
  async (err: unknown): Promise<null> => {
    const { message } = toError(err);
    publish("deploy", `[deploy] failed: ${message}`);
    console.error(`[deployment:${deploymentId}] deploy failed`, err);
    try {
      await service.deployFailed(deploymentId, message);
    } catch (error) {
      console.error(`[deployment:${deploymentId}] failed to record deploy failure`, error);
    }
    return null;
  };

const resolveAndBuild = async (opts: {
  deploymentId: string;
  source: DeploymentSource;
  imageTag: string;
  onLog: (line: string) => void;
  publish: Publish;
}) => {
  const { deploymentId, source, imageTag, onLog, publish } = opts;

  publish("deploy", "resolving source...");
  const resolved = await resolveSource(deploymentId, source);

  publish("deploy", "building image with Railpack...");
  const build = await runBuild({
    deploymentId,
    onLog,
    sourcePath: resolved.projectDir,
    tag: imageTag,
  });

  return build;
};

const deployContainer = async (opts: {
  deploymentId: string;
  imageTag: string;
  containerName: string;
  publish: Publish;
}) => {
  const { deploymentId, imageTag, containerName, publish } = opts;

  publish("deploy", "starting container...");
  const { containerId, port } = await runtime.deploy({
    image: imageTag,
    labels: {
      deployment: deploymentId,
      image: imageTag,
    },
    name: containerName,
    network: "deployment_apps",
  });

  publish("deploy", `container started: ${containerId}`);
  publish("deploy", `waiting for health on port ${port}...`);
  await runtime.waitForHealthy(containerName, port);

  publish("deploy", "configuring Caddy route...");
  await addRoute({ containerName, deploymentId, port });

  return { containerId, port };
};

export const runDeploymentPipeline = async (opts: {
  deploymentId: string;
  source: DeploymentSource;
  publish: Publish;
}): Promise<void> => {
  const { deploymentId, source, publish } = opts;

  const imageTag = `app-${deploymentId.slice(0, 8)}`;
  const containerName = `dep-${deploymentId.slice(0, 8)}`;

  const onBuildFail = makeBuildFailHandler(deploymentId, publish);
  const onDeployFail = makeDeployFailHandler(deploymentId, publish);

  await service.startBuild(deploymentId);

  const build = await resolveAndBuild({
    deploymentId,
    imageTag,
    onLog: (line) => publish("build", line),
    publish,
    source,
  }).catch(onBuildFail);

  if (build === null) {
    return;
  }

  await service.buildSucceeded(deploymentId, build.imageTag);

  const container = await deployContainer({
    containerName,
    deploymentId,
    imageTag: build.imageTag,
    publish,
  }).catch(onDeployFail);

  if (container === null) {
    return;
  }

  const url = `http://${deploymentId}.${apiEnv.DEPLOYMENT_HOST_SUFFIX}`;
  await service.deploySucceeded(deploymentId, url, container.containerId);
  publish("deploy", `deployment running: ${url}`);

  const handle = runtime.streamLogs(container.containerId, (line) => publish("app", line));
  logStreams.registerStream(container.containerId, handle);
};
