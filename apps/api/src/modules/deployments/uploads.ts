import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { customAlphabet } from "nanoid";
import { eq } from "drizzle-orm";

import { paths } from "../../shared/config/paths.js";
import { db } from "../../shared/db/client.js";
import { uploads } from "../../shared/db/schema.js";
import { badRequest } from "../../shared/errors.js";

const ALPHABET = "23456789abcdefghijkmnopqrstuvwxyz";
const generateFileId = customAlphabet(ALPHABET, 12);

const MAX_FILENAME_LENGTH = 180;

const sanitizeUploadFilename = (filename: string): string => {
  const normalized = filename.replaceAll("\\", "/");
  const safeName = basename(normalized).trim();

  if (!safeName || safeName === "." || safeName === "..") {
    throw badRequest("Invalid upload filename");
  }

  if (safeName.includes("\0")) {
    throw badRequest("Invalid upload filename");
  }

  if (safeName.length > MAX_FILENAME_LENGTH) {
    throw badRequest("Upload filename is too long");
  }

  return safeName;
};

export const saveUpload = async (filename: string, data: ArrayBuffer, mimeType?: string) => {
  const id = generateFileId();
  const dir = join(paths.uploads, id);
  await mkdir(dir, { recursive: true });

  const safeFilename = sanitizeUploadFilename(filename);
  const filePath = join(dir, safeFilename);

  await writeFile(filePath, Buffer.from(data), { flag: "wx" });

  const [row] = await db
    .insert(uploads)
    .values({
      createdAt: new Date(),
      filename: safeFilename,
      id,
      mimeType: mimeType ?? null,
      path: filePath,
      size: data.byteLength,
    })
    .returning();

  return row;
};

export const getUpload = (id: string) => db.query.uploads.findFirst({ where: eq(uploads.id, id) });

export const deleteUpload = async (id: string) => {
  const upload = await getUpload(id);

  if (upload) {
    await rm(join(paths.uploads, id), { force: true, recursive: true });
  }

  await db.delete(uploads).where(eq(uploads.id, id));
};
