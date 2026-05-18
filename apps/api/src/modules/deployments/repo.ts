import { and, desc, eq, lt } from "drizzle-orm";
import { Context, Effect, Layer } from "effect";

import { DatabaseClient } from "../../shared/db/client.js";
import type { InsertDeployment, SelectDeployment } from "../../shared/db/model.js";
import { deployments } from "../../shared/db/schema.js";
import { DatabaseError } from "../../shared/errors.js";
import type { AppError } from "../../shared/errors.js";
import type { DeploymentStatus } from "./types.js";

const firstReturnedRow =
  <A>(operation: string) =>
  ([row]: readonly A[]) =>
    row
      ? Effect.succeed(row)
      : Effect.fail(new DatabaseError({ cause: "query returned no rows", operation }));

const mapDbError = (operation: string) => (cause: unknown) =>
  new DatabaseError({ cause, operation });

export class DeploymentRepo extends Context.Service<
  DeploymentRepo,
  {
    create(data: InsertDeployment): Effect.Effect<SelectDeployment, AppError>;
    getById(id: string): Effect.Effect<SelectDeployment | undefined, AppError>;
    list(cursor?: string, limit?: number): Effect.Effect<SelectDeployment[], AppError>;
    remove(id: string): Effect.Effect<void, AppError>;
    update(
      id: string,
      currentStatus: DeploymentStatus,
      data: Partial<InsertDeployment>,
    ): Effect.Effect<SelectDeployment | undefined, AppError>;
  }
>()("app/DeploymentRepo") {
  static readonly layer = Layer.effect(
    DeploymentRepo,
    Effect.gen(function* layer() {
      const db = yield* DatabaseClient;

      const create = (data: InsertDeployment) =>
        db
          .insert(deployments)
          .values(data)
          .returning()
          .pipe(
            Effect.withSpan("DeploymentRepo.create"),
            Effect.mapError(mapDbError("create deployment")),
            Effect.flatMap(firstReturnedRow("create deployment")),
          );

      const getById = (id: string) =>
        db
          .select()
          .from(deployments)
          .where(eq(deployments.id, id))
          .limit(1)
          .pipe(
            Effect.withSpan("DeploymentRepo.getById"),
            Effect.mapError(mapDbError("get deployment by id")),
            Effect.map(([row]) => row),
          );

      const list = (cursor?: string, limit = 20) =>
        db
          .select()
          .from(deployments)
          .where(cursor ? lt(deployments.createdAt, new Date(cursor)) : undefined)
          .orderBy(desc(deployments.createdAt))
          .limit(limit)
          .pipe(
            Effect.withSpan("DeploymentRepo.list"),
            Effect.mapError(mapDbError("list deployments")),
          );

      const update = (
        id: string,
        currentStatus: DeploymentStatus,
        data: Partial<InsertDeployment>,
      ) =>
        db
          .update(deployments)
          .set(data)
          .where(and(eq(deployments.id, id), eq(deployments.status, currentStatus)))
          .returning()
          .pipe(
            Effect.withSpan("DeploymentRepo.update"),
            Effect.mapError(mapDbError("update deployment")),
            Effect.map(([row]) => row),
          );

      const remove = (id: string) =>
        db
          .delete(deployments)
          .where(eq(deployments.id, id))
          .pipe(
            Effect.withSpan("DeploymentRepo.remove"),
            Effect.mapError(mapDbError("remove deployment")),
            Effect.asVoid,
          );

      return DeploymentRepo.of({ create, getById, list, remove, update });
    }),
  );
}
