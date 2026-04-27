import { defineConfig } from "oxlint";

import core from "ultracite/oxlint/core";
import react from "ultracite/oxlint/react";

export default defineConfig({
  extends: [core, react],
  ignorePatterns: [
    "apps/api/src/shared/db/migrations/**",
    "apps/web/src/routeTree.gen.ts",
    "apps/api/data/**",
    "/apps/web/src/components/ui/**",
  ],
});
