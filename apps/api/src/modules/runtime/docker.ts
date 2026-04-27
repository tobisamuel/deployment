import { PassThrough } from "node:stream";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import Dockerode from "dockerode";

import { apiEnv } from "../../shared/config/env.js";

export interface ContainerInfo {
  id: string;
  image: string;
  name: string;
  status: string;
}

export interface RunContainerOpts {
  cpus?: number;
  env?: Record<string, string>;
  image: string;
  labels?: Record<string, string>;
  memory?: string;
  name: string;
  network?: string;
  pidsLimit?: number;
  volumes?: string[];
}

const docker = new Dockerode({ socketPath: apiEnv.DOCKER_SOCKET_PATH });

const parseBytes = (input: string) => {
  const match = input.match(/^(\d+)(m|g|k)?$/i);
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
    console.error(`[docker] failed to stop container ${containerId}:`, error);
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
    console.error(`[docker] failed to remove container ${containerId}:`, error);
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

export const containerLogs = async (containerId: string, tail = 100) => {
  const container = docker.getContainer(containerId);
  const stream = await container.logs({
    follow: false,
    stderr: true,
    stdout: true,
    tail,
  });
  return stream.toString();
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

  signal.addEventListener("abort", () => {
    raw.resume();
    output.destroy();
    rl.close();
  });

  for await (const line of rl) {
    if (line.trim()) {
      onLine(line);
    }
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

const parseJson = (input: string): unknown => {
  try {
    return JSON.parse(input);
  } catch {
    return undefined;
  }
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

      const parsed = parseJson(line);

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
    cpus: 0.5,
    env: { ...opts.env, PORT: String(port) },
    image: opts.image,
    labels: opts.labels,
    memory: "512m",
    name: opts.name,
    network: opts.network ?? "deployment_apps",
    pidsLimit: 256,
  });

  return { containerId, port };
};

export const streamLogs = (containerId: string, onLine: (line: string) => void) => {
  const ac = new AbortController();

  void followLogs(containerId, onLine, ac.signal);

  return { stop: () => ac.abort() };
};
