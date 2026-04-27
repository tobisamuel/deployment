import { Elysia } from "elysia";

import { AppError } from "../errors.js";

export const errorHandler = new Elysia({ name: "error-handler" })
  .error({ AppError })
  .onError(({ code, error, status }) => {
    switch (code) {
      case "AppError": {
        return status(error.status, {
          error: { code: error.code, message: error.message },
        });
      }
      case "VALIDATION": {
        return status(422, {
          error: { code: "VALIDATION", message: error.message },
        });
      }
      case "NOT_FOUND": {
        return status(404, {
          error: { code: "NOT_FOUND", message: "route not found" },
        });
      }
      default: {
        console.error(`[error] unhandled ${code}:`, error);
        return status(500, {
          error: { code: "INTERNAL", message: "internal server error" },
        });
      }
    }
  });
