import { Data } from "effect";

export class QueueFullError extends Data.TaggedError("QueueFullError") {}
