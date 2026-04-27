import { drizzle } from "drizzle-orm/bun-sqlite";
import { Database } from "bun:sqlite";

import { apiEnv } from "../config/env.js";
import * as schema from "./schema.js";

const sqlite = new Database(apiEnv.DATABASE_URL);

export const db = drizzle({ client: sqlite, schema });
