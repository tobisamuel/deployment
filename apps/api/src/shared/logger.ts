import pino from "pino";

import { apiEnv } from "./config/env.js";

export const appLogger = pino({
  level: apiEnv.LOG_LEVEL,
});
