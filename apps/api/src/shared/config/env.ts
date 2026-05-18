import { createEnv } from "@t3-oss/env-core";
import * as z from "zod";

export const apiEnv = createEnv({
  emptyStringAsUndefined: true,
  runtimeEnv: process.env,
  server: {
    CADDY_ADMIN_SOCKET: z.string().optional(),
    CADDY_ADMIN_URL: z.string().default("http://caddy:2019"),
    DATABASE_URL: z.string().default("postgres://deployment:deployment@localhost:5432/deployment"),
    DATA_DIR: z.string().default("/data"),
    DEPLOYMENT_HOST_SUFFIX: z.string().default("localhost"),
    DOCKER_SOCKET_PATH: z.string().default("/var/run/docker.sock"),
    LOG_LEVEL: z.enum(["error", "warn", "info", "debug"]).default("info"),
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().default(3001),
  },
});
