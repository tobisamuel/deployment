import { Data } from "effect";

export class ExternalError extends Data.TaggedError("ExternalError")<{
  readonly cause: unknown;
  readonly operation: string;
}> {}
