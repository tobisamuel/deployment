import { Effect } from "effect";
import { migrate as runDrizzleMigrations } from "drizzle-orm/effect-postgres/migrator";

import { DatabaseClient } from "./client.js";
import { DatabaseError } from "../errors.js";

const MIGRATIONS_FOLDER = "src/shared/db/migrations";

export const runMigrations = () =>
  Effect.gen(function* runMigration() {
    const db = yield* DatabaseClient;

    yield* runDrizzleMigrations(db, { migrationsFolder: MIGRATIONS_FOLDER }).pipe(
      Effect.mapError((cause) => new DatabaseError({ cause, operation: "run drizzle migrations" })),
    );
  }).pipe(Effect.withSpan("db.runMigrations"));
