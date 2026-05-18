import { Elysia } from "elysia";

import { appLogger } from "../logger.js";

const requestStarts = new WeakMap<Request, number>();

export const logger = new Elysia({ name: "logger" })
  .onRequest(function recordRequestStart({ request }) {
    requestStarts.set(request, performance.now());
  })
  .onAfterResponse({ as: "global" }, function logResponse({ request, set }) {
    const start = requestStarts.get(request);
    requestStarts.delete(request);

    const url = new URL(request.url);
    const status = typeof set.status === "number" ? set.status : 200;

    appLogger.info(
      {
        durationMs: start ? Math.round((performance.now() - start) * 100) / 100 : undefined,
        method: request.method,
        path: url.pathname,
        requestId: set.headers["x-request-id"],
        status,
      },
      "request completed",
    );
  });
