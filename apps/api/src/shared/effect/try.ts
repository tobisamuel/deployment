import { Effect } from "effect";

import { ExternalError } from "../errors.js";
import type { AppError } from "../errors.js";

export interface ExternalPolicy {
  readonly retries?: number;
  readonly timeout?: Parameters<typeof Effect.timeout>[1];
}

const withExternalPolicy = <A>(
  operation: string,
  effect: Effect.Effect<A, ExternalError>,
  policy?: ExternalPolicy,
): Effect.Effect<A, ExternalError> => {
  const retried =
    policy?.retries && policy.retries > 0
      ? Effect.retry(effect, { times: policy.retries })
      : effect;

  if (!policy?.timeout) {
    return retried;
  }

  return retried.pipe(
    Effect.timeout(policy.timeout),
    Effect.catchTag(
      "TimeoutError",
      () => new ExternalError({ cause: "timeout", operation: `${operation} timed out` }),
    ),
  );
};

export const tryExternal = <A>(
  operation: string,
  run: (signal: AbortSignal) => A | PromiseLike<A>,
  policy?: ExternalPolicy,
): Effect.Effect<A, ExternalError> =>
  withExternalPolicy(
    operation,
    Effect.tryPromise({
      catch: (cause) =>
        cause instanceof ExternalError ? cause : new ExternalError({ cause, operation }),
      try: (signal) => Promise.resolve(run(signal)),
    }),
    policy,
  );

// For app-layer async operations that can fail with any AppError.
// The caller is responsible for providing a catch that maps to the
// specific AppError subtype that makes sense for the operation.
export const tryApp = <A, E extends AppError>(
  run: () => A | PromiseLike<A>,
  onError: (cause: unknown) => E,
): Effect.Effect<A, E> =>
  Effect.tryPromise({
    catch: onError,
    try: () => Promise.resolve(run()),
  });
