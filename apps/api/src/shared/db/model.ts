import { createInsertSchema, createSelectSchema } from "drizzle-orm/effect-schema";

import { deployments, uploads } from "./schema.js";

export const insertDeployment = createInsertSchema(deployments);
export const selectDeployment = createSelectSchema(deployments);
export const insertUpload = createInsertSchema(uploads);
export const selectUpload = createSelectSchema(uploads);

export type InsertDeployment = typeof insertDeployment.Type;
export type SelectDeployment = typeof selectDeployment.Type;
export type InsertUpload = typeof insertUpload.Type;
export type SelectUpload = typeof selectUpload.Type;
