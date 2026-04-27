import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "./data/db.sqlite",
  },
  dialect: "sqlite",
  out: "./src/shared/db/migrations",
  schema: ["./src/shared/db/schema.ts"],
});
