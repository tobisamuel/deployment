import type { ConflictError } from "./errors/conflict-error.js";
import type { DatabaseError } from "./errors/database-error.js";
import type { ExternalError } from "./errors/external-error.js";
import type { NotFoundError } from "./errors/not-found-error.js";
import type { QueueFullError } from "./errors/queue-full-error.js";
import type { ValidationError } from "./errors/validation-error.js";

export { ConflictError } from "./errors/conflict-error.js";
export { DatabaseError } from "./errors/database-error.js";
export { ExternalError } from "./errors/external-error.js";
export { NotFoundError } from "./errors/not-found-error.js";
export { QueueFullError } from "./errors/queue-full-error.js";
export { ValidationError } from "./errors/validation-error.js";

export type AppError =
  | ConflictError
  | DatabaseError
  | ExternalError
  | NotFoundError
  | QueueFullError
  | ValidationError;
