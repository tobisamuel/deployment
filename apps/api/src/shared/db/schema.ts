import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const deployments = pgTable("deployments", {
  containerId: text("container_id"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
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
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
  url: text("url"),
});

export const uploads = pgTable("uploads", {
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  filename: text("filename").notNull(),
  id: text("id").primaryKey(),
  mimeType: text("mime_type"),
  path: text("path").notNull(),
  size: integer("size").notNull(),
});
