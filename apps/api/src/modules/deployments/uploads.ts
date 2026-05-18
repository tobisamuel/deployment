import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { customAlphabet } from "nanoid";
import { eq } from "drizzle-orm";
import { Context, Effect, Layer } from "effect";

import { paths } from "../../shared/config/paths.js";
import { DatabaseClient } from "../../shared/db/client.js";
import type { SelectUpload } from "../../shared/db/model.js";
import { uploads } from "../../shared/db/schema.js";
import { DatabaseError, ValidationError } from "../../shared/errors.js";
import type { AppError } from "../../shared/errors.js";
import { tryExternal } from "../../shared/effect/try.js";

const ALPHABET = "23456789abcdefghijkmnopqrstuvwxyz";
const generateFileId = customAlphabet(ALPHABET, 12);

const MAX_FILENAME_LENGTH = 180;

const firstReturnedRow =
  <A>(operation: string) =>
  ([row]: readonly A[]) =>
    row
      ? Effect.succeed(row)
      : Effect.fail(new DatabaseError({ cause: "query returned no rows", operation }));

const sanitizeUploadFilename = (filename: string): string => {
  const normalized = filename.replaceAll("\\", "/");
  const safeName = basename(normalized).trim();

  if (!safeName || safeName === "." || safeName === "..") {
    throw new ValidationError({ message: "Invalid upload filename" });
  }

  if (safeName.includes("\0")) {
    throw new ValidationError({ message: "Invalid upload filename" });
  }

  if (safeName.length > MAX_FILENAME_LENGTH) {
    throw new ValidationError({ message: "Upload filename is too long" });
  }

  return safeName;
};

export class Uploads extends Context.Service<
  Uploads,
  {
    deleteUpload(id: string): Effect.Effect<void, AppError>;
    getUpload(id: string): Effect.Effect<SelectUpload | undefined, AppError>;
    saveUpload(
      filename: string,
      data: ArrayBuffer,
      mimeType?: string,
    ): Effect.Effect<SelectUpload, AppError>;
  }
>()("app/Uploads") {
  static readonly layer = Layer.effect(
    Uploads,
    Effect.gen(function* layer() {
      const db = yield* DatabaseClient;

      const getUpload = (id: string) =>
        db
          .select()
          .from(uploads)
          .where(eq(uploads.id, id))
          .limit(1)
          .pipe(
            Effect.withSpan("Uploads.getUpload"),
            Effect.mapError((cause) => new DatabaseError({ cause, operation: "get upload" })),
            Effect.map((rows) => rows[0]),
          );

      const saveUpload = (filename: string, data: ArrayBuffer, mimeType?: string) =>
        Effect.gen(function* saveUploadEffect() {
          const id = generateFileId();
          const dir = join(paths.uploads, id);

          const safeFilename = yield* Effect.try({
            catch: (cause) =>
              cause instanceof ValidationError
                ? cause
                : new ValidationError({ message: "Invalid upload filename" }),
            try: () => sanitizeUploadFilename(filename),
          });
          const filePath = join(dir, safeFilename);

          yield* tryExternal("create upload directory", () => mkdir(dir, { recursive: true }));
          yield* tryExternal("write upload file", () =>
            writeFile(filePath, Buffer.from(data), { flag: "wx" }),
          );

          return yield* db
            .insert(uploads)
            .values({
              createdAt: new Date(),
              filename: safeFilename,
              id,
              mimeType: mimeType ?? null,
              path: filePath,
              size: data.byteLength,
            })
            .returning()
            .pipe(
              Effect.withSpan("Uploads.saveUpload.insert"),
              Effect.mapError((cause) => new DatabaseError({ cause, operation: "create upload" })),
              Effect.flatMap(firstReturnedRow("create upload")),
            );
        }).pipe(Effect.withSpan("Uploads.saveUpload"));

      const deleteUpload = (id: string) =>
        Effect.gen(function* deleteUploadEffect() {
          const upload = yield* getUpload(id);

          if (upload) {
            yield* tryExternal("remove upload directory", () =>
              rm(join(paths.uploads, id), { force: true, recursive: true }),
            );
          }

          yield* db
            .delete(uploads)
            .where(eq(uploads.id, id))
            .pipe(
              Effect.mapError((cause) => new DatabaseError({ cause, operation: "delete upload" })),
              Effect.asVoid,
            );
        }).pipe(Effect.withSpan("Uploads.deleteUpload"));

      return Uploads.of({ deleteUpload, getUpload, saveUpload });
    }),
  );
}
