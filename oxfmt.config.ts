import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  extends: [ultracite],
  ignorePatterns: [
    "apps/api/src/shared/db/migrations/**",
    "apps/web/src/routeTree.gen.ts",
    "apps/api/data/**",
    "/apps/web/src/components/ui/**",
  ],
});
