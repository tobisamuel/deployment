import { createInsertSchema, createSelectSchema } from "drizzle-typebox";
import { t } from "elysia";

import { deployments, uploads } from "./schema.js";

const insertDeployment = createInsertSchema(deployments);
const selectDeployment = createSelectSchema(deployments);
const insertUpload = createInsertSchema(uploads);
const selectUpload = createSelectSchema(uploads);

export const createDeploymentBody = t.Object({
  source: t.Union([
    t.Object({
      ref: t.Optional(t.String({ default: "main" })),
      type: t.Literal("git"),
      url: t.String({ format: "uri" }),
    }),
    t.Object({
      fileId: t.String(),
      type: t.Literal("upload"),
    }),
  ]),
});

export const deploymentParams = t.Object({ id: t.String() });

export const deploymentQuery = t.Object({
  cursor: t.Optional(t.String()),
  limit: t.Optional(t.Number({ default: 20, maximum: 100, minimum: 1 })),
});

export const uploadBody = t.Object({ filename: t.String() });

export type InsertDeployment = typeof insertDeployment.static;
export type SelectDeployment = typeof selectDeployment.static;
export type InsertUpload = typeof insertUpload.static;
export type SelectUpload = typeof selectUpload.static;
export type CreateDeploymentBody = typeof createDeploymentBody.static;
export type DeploymentParams = typeof deploymentParams.static;
export type DeploymentQuery = typeof deploymentQuery.static;

export { insertDeployment, selectDeployment, insertUpload, selectUpload };
