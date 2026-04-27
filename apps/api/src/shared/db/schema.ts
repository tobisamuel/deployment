import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const deployments = sqliteTable("deployments", {
  containerId: text("container_id"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
  error: text("error"),
  id: text("id").primaryKey(),
  imageTag: text("image_tag"),
  sourceRef: text("source_ref").notNull(),
  sourceType: text("source_type", { enum: ["git", "upload"] }).notNull(),
  status: text("status", {
    enum: ["pending", "building", "deploying", "running", "failed"],
  })
    .notNull()
    .default("pending"),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date()),
  url: text("url"),
});

export const uploads = sqliteTable("uploads", {
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
  filename: text("filename").notNull(),
  id: text("id").primaryKey(),
  mimeType: text("mime_type"),
  path: text("path").notNull(),
  size: integer("size").notNull(),
});
