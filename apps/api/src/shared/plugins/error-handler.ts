import { Elysia } from "elysia";

import {
  ConflictError,
  DatabaseError,
  ExternalError,
  NotFoundError,
  QueueFullError,
  ValidationError,
} from "../errors.js";
import { appLogger } from "../logger.js";

export const errorHandler = new Elysia({ name: "error-handler" })
  .error({
    ConflictError,
    DatabaseError,
    ExternalError,
    NotFoundError,
    QueueFullError,
    ValidationError,
  })
  .onError({ as: "global" }, ({ code, error, status }) => {
    switch (code) {
      case "NotFoundError": {
        const msg = error.id
          ? `${error.resource} '${error.id}' not found`
          : `${error.resource} not found`;
        return status(404, { error: { code, message: msg } });
      }
      case "ConflictError": {
        return status(409, { error: { code, message: error.message } });
      }
      case "ValidationError": {
        return status(422, { error: { code, message: error.message } });
      }
      case "DatabaseError": {
        appLogger.error({ cause: error.cause, operation: error.operation }, "database error");
        return status(503, { error: { code, message: "a database operation failed" } });
      }
      case "ExternalError": {
        appLogger.error({ cause: error.cause, operation: error.operation }, "external error");
        return status(502, {
          error: { code, message: `external operation failed: ${error.operation}` },
        });
      }
      case "QueueFullError": {
        return status(503, { error: { code, message: "server is busy, retry later" } });
      }
      case "VALIDATION": {
        return status(422, { error: { code, message: error.message } });
      }
      case "NOT_FOUND": {
        return status(404, { error: { code, message: "route not found" } });
      }
      default: {
        appLogger.error({ code, error }, "unhandled request error");
        return status(500, {
          error: { code: "INTERNAL_SERVER_ERROR", message: "internal server error" },
        });
      }
    }
  });
