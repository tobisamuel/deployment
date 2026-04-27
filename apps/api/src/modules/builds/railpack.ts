import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline/promises";
import { join } from "node:path";

import { paths } from "../../shared/config/paths.js";
import { loadImage } from "../runtime/docker.js";

const BUILDKIT_HOST = process.env.BUILDKIT_HOST ?? "tcp://buildkit:1234";
const RAILPACK_FRONTEND = "ghcr.io/railwayapp/railpack-frontend";

interface BuildctlSpec {
  addr: string;
  frontend: string;
  opts: Record<string, string>;
  locals: Record<string, string>;
  output: {
    type: "docker";
    name: string;
    dest: string;
  };
  progress: "plain";
}

const buildctlArgs = (spec: BuildctlSpec): string[] => {
  const args = ["--addr", spec.addr, "build", "--frontend", spec.frontend];

  for (const [key, value] of Object.entries(spec.opts)) {
    args.push("--opt", `${key}=${value}`);
  }

  for (const [name, path] of Object.entries(spec.locals)) {
    args.push("--local", `${name}=${path}`);
  }

  args.push(
    "--output",
    `type=${spec.output.type},name=${spec.output.name},dest=${spec.output.dest}`,
    "--progress",
    spec.progress,
  );

  return args;
};

const runLogged = async (cmd: string, args: string[], onLog: (line: string) => void) => {
  onLog(`$ ${cmd} ${args.join(" ")}`);

  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });

  if (!child.stdout || !child.stderr) {
    throw new Error(`failed to open stdio streams for ${cmd}`);
  }

  const stderrLines: string[] = [];

  const stdoutReader = createInterface({ input: child.stdout });
  const stderrReader = createInterface({ input: child.stderr });

  const stdoutLoop = (async () => {
    for await (const line of stdoutReader) {
      onLog(line);
    }
  })();

  const stderrLoop = (async () => {
    for await (const line of stderrReader) {
      stderrLines.push(line);
      onLog(line);
    }
  })();

  const closeEvent = once(child, "close");

  const [exitCode]: (number | null)[] = await closeEvent;

  await Promise.allSettled([stdoutLoop, stderrLoop]);

  if (exitCode !== 0) {
    throw new Error(
      `${cmd} exited with code ${exitCode}${stderrLines.length ? `\n${stderrLines.join("\n")}` : ""}`,
    );
  }
};

export const runBuild = async (opts: {
  deploymentId: string;
  sourcePath: string;
  tag: string;
  onLog: (line: string) => void;
}): Promise<{ imageTag: string; planPath: string; infoPath: string; buildSpecPath: string }> => {
  const buildDir = join(paths.builds, opts.deploymentId);
  await rm(buildDir, { force: true, recursive: true });
  await mkdir(buildDir, { recursive: true });

  const planPath = join(buildDir, "railpack-plan.json");
  const infoPath = join(buildDir, "railpack-info.json");
  const buildSpecPath = join(buildDir, "buildkit-spec.json");
  const imageTarPath = join(buildDir, "image.tar");

  await runLogged(
    "railpack",
    ["prepare", opts.sourcePath, "--plan-out", planPath, "--info-out", infoPath],
    opts.onLog,
  );

  await cp(planPath, join(opts.sourcePath, "railpack-plan.json"));

  const spec: BuildctlSpec = {
    addr: BUILDKIT_HOST,
    frontend: "gateway.v0",
    locals: {
      context: opts.sourcePath,
      dockerfile: opts.sourcePath,
    },
    opts: {
      source: RAILPACK_FRONTEND,
    },
    output: {
      dest: imageTarPath,
      name: opts.tag,
      type: "docker",
    },
    progress: "plain",
  };

  await writeFile(buildSpecPath, `${JSON.stringify(spec, null, 2)}\n`);

  opts.onLog(`buildctl spec written: ${buildSpecPath}`);

  await runLogged("buildctl", buildctlArgs(spec), opts.onLog);

  await loadImage(imageTarPath, opts.onLog);

  return { buildSpecPath, imageTag: opts.tag, infoPath, planPath };
};
