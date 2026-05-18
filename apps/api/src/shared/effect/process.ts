import { Effect, Fiber, Stream } from "effect";
import type { Stream as EffectStream } from "effect";
import { ChildProcess } from "effect/unstable/process";
import type { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner";

import { ExternalError } from "../errors.js";

interface ProcessOptions {
  readonly args: string[];
  readonly cmd: string;
  readonly cwd?: string;
  readonly onStderr?: (line: string) => void;
  readonly onStdout?: (line: string) => void;
  readonly operation: string;
}

const drainLines = (
  stream: EffectStream.Stream<Uint8Array, unknown>,
  onLine?: (line: string) => void,
) =>
  Stream.decodeText(stream).pipe(
    Stream.splitLines,
    Stream.runForEach((line) => Effect.sync(() => onLine?.(line))),
  );

export const runProcess = ({
  args,
  cmd,
  cwd,
  onStderr,
  onStdout,
  operation,
}: ProcessOptions): Effect.Effect<void, ExternalError, ChildProcessSpawner> =>
  Effect.gen(function* runProcessEffect() {
    const command = ChildProcess.make(cmd, args, {
      cwd,
      forceKillAfter: "5 seconds",
      killSignal: "SIGTERM",
      stderr: "pipe",
      stdout: "pipe",
    });

    const handle = yield* command;
    const output =
      onStdout === onStderr
        ? drainLines(handle.all, onStdout)
        : Effect.all(
            [
              drainLines(handle.stdout, onStdout),
              drainLines(handle.stderr, onStderr),
            ],
            { concurrency: 2, discard: true },
          );

    const outputFiber = yield* Effect.forkScoped(output);
    const exitCode = yield* handle.exitCode;
    yield* Fiber.join(outputFiber);

    if (Number(exitCode) !== 0) {
      return yield* Effect.fail(
        new ExternalError({ cause: `${cmd} exited with code ${Number(exitCode)}`, operation }),
      );
    }
  }).pipe(
    Effect.scoped,
    Effect.mapError((cause) =>
      cause instanceof ExternalError ? cause : new ExternalError({ cause, operation }),
    ),
  );
