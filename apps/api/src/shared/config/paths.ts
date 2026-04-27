import { join } from "node:path";
import { apiEnv } from "./env.js";

export const paths = {
  builds: join(apiEnv.DATA_DIR, "builds"),
  data: apiEnv.DATA_DIR,
  logs: join(apiEnv.DATA_DIR, "logs"),
  sources: join(apiEnv.DATA_DIR, "sources"),
  uploads: join(apiEnv.DATA_DIR, "uploads"),
} as const;
