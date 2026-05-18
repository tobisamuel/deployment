import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://deployment:deployment@localhost:5432/deployment",
  },
  dialect: "postgresql",
  out: "./src/shared/db/migrations",
  schema: ["./src/shared/db/schema.ts"],
});
