import { Context, Effect, Layer, Queue, Semaphore } from "effect";

import { QueueFullError } from "../../shared/errors.js";
import type { AppError } from "../../shared/errors.js";
import type { LogEntry } from "../logs/index.js";
import type { DeploymentSource } from "../sources/service.js";
import { runDeploymentPipeline } from "./orchestrator.js";

type Publish = (stream: LogEntry["stream"], line: string) => void;

export interface DeploymentJob {
  readonly cleanup: () => void;
  readonly deploymentId: string;
  readonly publish: Publish;
  readonly source: DeploymentSource;
}

const QUEUE_CAPACITY = 32;
const DEPLOYMENT_CONCURRENCY = 1;

const runJob = (job: DeploymentJob) =>
  runDeploymentPipeline(job).pipe(
    Effect.catchCause((cause) =>
      Effect.logError(
        `[deployment:${job.deploymentId}] unexpected pipeline error`,
        cause,
      ),
    ),
  );

export class DeploymentScheduler extends Context.Service<
  DeploymentScheduler,
  {
    enqueue(job: DeploymentJob): Effect.Effect<void, AppError>;
  }
>()("app/DeploymentScheduler") {
  static readonly layer = Layer.effect(
    DeploymentScheduler,
    Effect.gen(function* layer() {
      const queue = yield* Queue.dropping<DeploymentJob>(QUEUE_CAPACITY);
      const permits = yield* Semaphore.make(DEPLOYMENT_CONCURRENCY);

      const worker = Queue.take(queue).pipe(
        Effect.flatMap((job) => permits.withPermit(runJob(job))),
        Effect.forever,
        Effect.withSpan("DeploymentScheduler.worker"),
      );

      yield* Effect.forkScoped(worker);

      const enqueue = (job: DeploymentJob) =>
        Queue.offer(queue, job).pipe(
          Effect.flatMap((accepted) =>
            accepted ? Effect.void : Effect.fail(new QueueFullError()),
          ),
          Effect.withSpan("DeploymentScheduler.enqueue"),
        );

      return DeploymentScheduler.of({ enqueue });
    }),
  );
}
