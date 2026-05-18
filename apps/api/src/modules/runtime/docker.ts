import { PassThrough } from "node:stream";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import Dockerode from "dockerode";
import { Context, Effect, Layer } from "effect";

import type { ExternalError } from "../../shared/errors.js";
import { apiEnv } from "../../shared/config/env.js";
import { tryExternal } from "../../shared/effect/try.js";
import { appLogger } from "../../shared/logger.js";

export interface ContainerInfo {
  id: string;
  image: string;
  name: string;
  status: string;
}

export interface RunContainerOpts {
  capDrop?: string[];
  cpus?: number;
  env?: Record<string, string>;
  image: string;
  labels?: Record<string, string>;
  memory?: string;
  name: string;
  network?: string;
  pidsLimit?: number;
  readonlyRootfs?: boolean;
  restartPolicy?: { maxRetryCount?: number; name: string };
  securityOpt?: string[];
  tmpfs?: Record<string, string>;
  volumes?: string[];
}

const docker = new Dockerode({ socketPath: apiEnv.DOCKER_SOCKET_PATH });

type DestroyableStream = NodeJS.ReadableStream & {
  destroy?: () => void;
};

const closeStream = (stream: NodeJS.ReadableStream): void => {
  const { destroy } = stream as DestroyableStream;

  if (typeof destroy === "function") {
    destroy.call(stream);
  }
};

const parseBytes = (input: string) => {
  const match = input.match(/^(\d+)(m|g|k)?$/iu);
  if (!match?.[1]) {
    return 512 * 1024 * 1024;
  }
  const value = Number.parseInt(match[1], 10);
  const unit = (match[2] ?? "m").toLowerCase();
  if (unit === "g") {
    return value * 1024 * 1024 * 1024;
  }
  if (unit === "k") {
    return value * 1024;
  }
  return value * 1024 * 1024;
};

export const runContainer = async (opts: RunContainerOpts) => {
  const env = opts.env ? Object.entries(opts.env).map(([k, v]) => `${k}=${v}`) : [];

  const HostConfig: Dockerode.HostConfig = {};
  if (opts.memory) {
    HostConfig.Memory = parseBytes(opts.memory);
  }
  if (opts.cpus) {
    HostConfig.NanoCpus = Math.floor(opts.cpus * 1e9);
  }
  if (opts.network) {
    HostConfig.NetworkMode = opts.network;
  }
  if (opts.volumes) {
    HostConfig.Binds = opts.volumes;
  }
  if (opts.pidsLimit) {
    HostConfig.PidsLimit = opts.pidsLimit;
  }
  if (opts.capDrop) {
    HostConfig.CapDrop = opts.capDrop;
  }
  if (opts.securityOpt) {
    HostConfig.SecurityOpt = opts.securityOpt;
  }
  if (opts.readonlyRootfs) {
    HostConfig.ReadonlyRootfs = true;
  }
  if (opts.tmpfs) {
    HostConfig.Tmpfs = opts.tmpfs;
  }
  if (opts.restartPolicy) {
    HostConfig.RestartPolicy = {
      MaximumRetryCount: opts.restartPolicy.maxRetryCount ?? 0,
      Name: opts.restartPolicy.name,
    };
  }

  const container = await docker.createContainer({
    Env: env,
    ExposedPorts: {},
    HostConfig: { ...HostConfig, PortBindings: {} },
    Image: opts.image,
    Labels: opts.labels ?? {},
    name: opts.name,
  });

  await container.start();
  return container.id;
};

export const stopContainer = async (containerId: string) => {
  const container = docker.getContainer(containerId);
  try {
    await container.stop({ t: 10 });
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 304) {
      return;
    }
    appLogger.error({ containerId, error }, "failed to stop container");
  }
};

export const removeContainer = async (containerId: string) => {
  const container = docker.getContainer(containerId);
  try {
    await container.remove({ force: true });
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404) {
      return;
    }
    appLogger.error({ containerId, error }, "failed to remove container");
  }
};

export const removeImage = async (image: string) => {
  const imageRef = docker.getImage(image);
  try {
    await imageRef.remove({ force: true });
  } catch (error: unknown) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404 || status === 409) {
      return;
    }
    appLogger.error({ error, image }, "failed to remove image");
  }
};

export const inspectContainer = async (containerId: string) => {
  const container = docker.getContainer(containerId);
  const info = await container.inspect();
  return {
    id: info.Id,
    image: info.Config.Image,
    name: info.Name,
    status: info.State.Status,
  };
};

export const followLogs = async (
  containerId: string,
  onLine: (line: string) => void,
  signal: AbortSignal,
): Promise<void> => {
  const container = docker.getContainer(containerId);
  const raw = await container.logs({
    follow: true,
    stderr: true,
    stdout: true,
    tail: 0,
  });

  const output = new PassThrough();
  docker.modem.demuxStream(raw, output, output);
  raw.on("end", () => output.end());

  const rl = createInterface({ input: output });

  const abort = () => {
    raw.resume();
    closeStream(raw);
    output.destroy();
    rl.close();
  };

  signal.addEventListener("abort", abort, { once: true });

  try {
    for await (const line of rl) {
      if (line.trim()) {
        onLine(line);
      }
    }
  } finally {
    signal.removeEventListener("abort", abort);
    closeStream(raw);
    output.destroy();
    rl.close();
  }
};

export const detectExposedPort = async (image: string) => {
  const imageRef = docker.getImage(image);
  const info = await imageRef.inspect();

  const ports = Object.keys(info.Config.ExposedPorts ?? {});
  const [first] = ports;

  if (!first) {
    return 8080;
  }

  return Number.parseInt(first.split("/")[0] ?? "8080", 10);
};

export const waitForHealthy = async (
  containerName: string,
  port: number,
  timeoutMs = 30_000,
): Promise<void> => {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const response = await fetch(`http://${containerName}:${port}/`, {
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (response.ok || response.status < 500) {
        return;
      }
    } catch {
      // not ready yet
    }

    await sleep(1000);
  }

  throw new Error(`container ${containerName} not healthy after ${timeoutMs}ms`);
};

export const loadImage = async (
  tarPath: string,
  onProgress: (line: string) => void,
): Promise<void> => {
  const stream = await docker.loadImage(createReadStream(tarPath));

  for await (const chunk of stream) {
    const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf-8");
    for (const line of text.split("\n")) {
      if (!line.trim()) {
        continue;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }

      if (parsed && typeof parsed === "object" && "stream" in parsed) {
        const message = String(parsed.stream).trimEnd();

        if (message) {
          onProgress(message);
        }
      } else if (parsed && typeof parsed === "object" && "status" in parsed) {
        const detail = "id" in parsed ? ` (${parsed.id})` : "";

        onProgress(`${parsed.status}${detail}`.trimEnd());
      }
    }
  }
};

export const deploy = async (opts: {
  image: string;
  name: string;
  env?: Record<string, string>;
  labels?: Record<string, string>;
  network?: string;
}) => {
  const port = await detectExposedPort(opts.image);

  const containerId = await runContainer({
    capDrop: ["ALL"],
    cpus: 0.5,
    env: { ...opts.env, PORT: String(port) },
    image: opts.image,
    labels: opts.labels,
    memory: "512m",
    name: opts.name,
    network: opts.network ?? "deployment_apps",
    pidsLimit: 256,
    restartPolicy: { maxRetryCount: 3, name: "on-failure" },
    securityOpt: ["no-new-privileges"],
  });

  return { containerId, port };
};

export const streamLogs = (containerId: string, onLine: (line: string) => void) => {
  const ac = new AbortController();

  const done = (async () => {
    try {
      await followLogs(containerId, onLine, ac.signal);
    } catch (error) {
      if (!ac.signal.aborted) {
        appLogger.warn({ containerId, error }, "container log stream ended with error");
      }
    }
  })();

  return {
    stop: async () => {
      ac.abort();
      await done;
    },
  };
};

export const watchContainerEvents = () =>
  docker.getEvents({
    filters: JSON.stringify({
      event: ["die"],
      label: ["deployment"],
      type: ["container"],
    }),
  });

export class ContainerRuntime extends Context.Service<
  ContainerRuntime,
  {
    deploy(
      opts: Parameters<typeof deploy>[0],
    ): Effect.Effect<Awaited<ReturnType<typeof deploy>>, ExternalError>;
    removeImage(image: string): Effect.Effect<void, ExternalError>;
    removeContainer(containerId: string): Effect.Effect<void, ExternalError>;
    stopContainer(containerId: string): Effect.Effect<void, ExternalError>;
    streamLogs(
      containerId: string,
      onLine: (line: string) => void,
    ): Effect.Effect<ReturnType<typeof streamLogs>>;
    waitForHealthy(
      containerName: string,
      port: number,
      timeoutMs?: number,
    ): Effect.Effect<void, ExternalError>;
  }
>()("app/ContainerRuntime") {
  static readonly layer = Layer.succeed(ContainerRuntime)({
    deploy: (opts) => tryExternal("deploy container", () => deploy(opts)),
    removeImage: (image) => tryExternal("remove image", () => removeImage(image)),
    removeContainer: (containerId) =>
      tryExternal("remove container", () => removeContainer(containerId)),
    stopContainer: (containerId) => tryExternal("stop container", () => stopContainer(containerId)),
    streamLogs: (containerId, onLine) => Effect.sync(() => streamLogs(containerId, onLine)),
    waitForHealthy: (containerName, port, timeoutMs) =>
      tryExternal("wait for container health", () =>
        waitForHealthy(containerName, port, timeoutMs),
      ),
  });
}
