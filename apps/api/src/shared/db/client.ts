import { Context, Effect, Layer, Redacted } from "effect";
import { PgClient } from "@effect/sql-pg";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { types } from "pg";

import { apiEnv } from "../config/env.js";

const preservePgTextTypes = {
  getTypeParser: (typeId: number, format?: "text" | "binary") => {
    if ([1184, 1114, 1082, 1186, 1231, 1115, 1185, 1187, 1182].includes(typeId)) {
      return (value: string) => value;
    }
    return types.getTypeParser(typeId, format);
  },
};

export class DatabaseClient extends Context.Service<DatabaseClient, PgDrizzle.EffectPgDatabase>()(
  "app/DatabaseClient",
) {
  static readonly layer = Layer.effect(
    DatabaseClient,
    PgDrizzle.makeWithDefaults().pipe(Effect.map((db) => DatabaseClient.of(db))),
  ).pipe(
    Layer.provide(
      PgClient.layer({
        types: preservePgTextTypes,
        url: Redacted.make(apiEnv.DATABASE_URL),
      }),
    ),
  );
}
