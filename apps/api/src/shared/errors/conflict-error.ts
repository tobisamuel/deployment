import { Data } from "effect";

export class ConflictError extends Data.TaggedError("ConflictError")<{
  readonly message: string;
}> {}
