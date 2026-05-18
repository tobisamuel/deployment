import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { Context, Effect, Layer } from "effect";
import { ChildProcessSpawner } from "effect/unstable/process";

import { ExternalError } from "../../shared/errors.js";
import { paths } from "../../shared/config/paths.js";
import { runProcess } from "../../shared/effect/process.js";
import { tryExternal } from "../../shared/effect/try.js";
import { loadImage } from "../runtime/docker.js";

const BUILDKIT_HOST = process.env.BUILDKIT_HOST ?? "tcp://buildkit:1234";
const RAILPACK_FRONTEND = "ghcr.io/railwayapp/railpack-frontend:v0.23.0";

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

const runLogged = (
  cmd: string,
  args: string[],
  onLog: (line: string) => void,
) =>
  Effect.sync(() => onLog(`$ ${cmd} ${args.join(" ")}`)).pipe(
    Effect.andThen(
      runProcess({
        args,
        cmd,
        onStderr: onLog,
        onStdout: onLog,
        operation: `run ${cmd}`,
      }),
    ),
  );

const externalTimeout = (operation: string) =>
  Effect.mapError((cause: unknown) => new ExternalError({ cause, operation }));

export const runBuild = (opts: {
  deploymentId: string;
  sourcePath: string;
  tag: string;
  onLog: (line: string) => void;
}) =>
  Effect.gen(function* runBuildEffect() {
    const buildDir = join(paths.builds, opts.deploymentId);
    yield* tryExternal("reset build directory", () =>
      rm(buildDir, { force: true, recursive: true }),
    );
    yield* tryExternal("create build directory", () =>
      mkdir(buildDir, { recursive: true }),
    );

    const planPath = join(buildDir, "railpack-plan.json");
    const infoPath = join(buildDir, "railpack-info.json");
    const imageTarPath = join(buildDir, "image.tar");

    yield* runLogged(
      "railpack",
      [
        "prepare",
        opts.sourcePath,
        "--plan-out",
        planPath,
        "--info-out",
        infoPath,
      ],
      opts.onLog,
    ).pipe(
      Effect.timeout("2 minutes"),
      externalTimeout("prepare Railpack build"),
    );

    yield* tryExternal("copy Railpack plan into source", () =>
      cp(planPath, join(opts.sourcePath, "railpack-plan.json")),
    );

    const spec: BuildctlSpec = {
      addr: BUILDKIT_HOST,
      frontend: "gateway.v0",
      locals: {
        context: opts.sourcePath,
        dockerfile: opts.sourcePath,
      },
      opts: {
        "cache-key": `dep-${opts.deploymentId.slice(0, 8)}`,
        source: RAILPACK_FRONTEND,
      },
      output: {
        dest: imageTarPath,
        name: opts.tag,
        type: "docker",
      },
      progress: "plain",
    };

    yield* runLogged("buildctl", buildctlArgs(spec), opts.onLog).pipe(
      Effect.timeout("10 minutes"),
      externalTimeout("run BuildKit build"),
    );

    yield* tryExternal(
      "load built Docker image",
      () => loadImage(imageTarPath, opts.onLog),
      {
        timeout: "3 minutes",
      },
    );

    yield* tryExternal("clean up build directory", () =>
      rm(buildDir, { force: true, recursive: true }),
    ).pipe(Effect.catchCause(() => Effect.void));

    return { imageTag: opts.tag };
  }).pipe(Effect.withSpan("BuildRunner.runBuild"));

export interface BuildResult {
  imageTag: string;
}

export class BuildRunner extends Context.Service<
  BuildRunner,
  {
    runBuild(
      opts: Parameters<typeof runBuild>[0],
    ): Effect.Effect<BuildResult, ExternalError>;
  }
>()("app/BuildRunner") {
  static readonly layer = Layer.effect(
    BuildRunner,
    Effect.gen(function* layer() {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      return BuildRunner.of({
        runBuild: (opts) =>
          runBuild(opts).pipe(
            Effect.provideService(
              ChildProcessSpawner.ChildProcessSpawner,
              spawner,
            ),
          ),
      });
    }),
  );
}
