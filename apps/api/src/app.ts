import { cors } from "@elysiajs/cors";
import { openapi } from "@elysiajs/openapi";
import { Elysia } from "elysia";

import { errorHandler } from "./shared/plugins/error-handler.js";
import { logger } from "./shared/plugins/logger.js";
import { requestId } from "./shared/plugins/request-id.js";

import { deploymentsRoutes, uploadsRoutes } from "./modules/deployments/index.js";
import { Schema } from "effect";

const effectToJsonSchema = (schema: Schema.Top) => {
  const { definitions, schema: rootSchema } = Schema.toJsonSchemaDocument(schema);
  return Object.keys(definitions).length > 0 ? { ...rootSchema, $defs: definitions } : rootSchema;
};

export const app = new Elysia({ prefix: "/api" })
  .use(errorHandler)
  .use(requestId)
  .use(logger)
  .use(
    cors({
      allowedHeaders: ["Content-Type", "Authorization", "Last-Event-ID"],
      credentials: true,
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      origin: true,
    }),
  )
  .use(
    openapi({
      documentation: {
        info: {
          description: "Deployment pipeline API",
          title: "Deployment API",
          version: "1.0.0",
        },
        tags: [{ description: "Deployment management", name: "Deployments" }],
      },
      mapJsonSchema: { effect: effectToJsonSchema },
    }),
  )
  .get("/", () => ({ name: "Deployment API", version: "1.0.0" }), {
    detail: { summary: "Root endpoint", tags: ["App"] },
  })
  .get("/health", () => ({ status: "ok", timestamp: new Date().toISOString() }), {
    detail: { summary: "Health check", tags: ["App"] },
  })
  .use(deploymentsRoutes)
  .use(uploadsRoutes);
