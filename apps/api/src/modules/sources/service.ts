import { createReadStream, createWriteStream } from "node:fs";
import { on } from "node:events";
import { createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve as resolvePath,
  sep,
} from "node:path";

import * as tar from "tar-stream";
import * as yauzl from "yauzl";
import { Context, Effect, Layer } from "effect";
import { ChildProcessSpawner } from "effect/unstable/process";

import { paths } from "../../shared/config/paths.js";
import type { SelectUpload } from "../../shared/db/model.js";
import { ExternalError, NotFoundError, ValidationError } from "../../shared/errors.js";
import type { AppError } from "../../shared/errors.js";
import { runProcess } from "../../shared/effect/process.js";
import { tryApp, tryExternal } from "../../shared/effect/try.js";
import { Uploads } from "../deployments/uploads.js";

interface GitSource {
  type: "git";
  url: string;
  ref?: string;
}

interface UploadSource {
  type: "upload";
  fileId: string;
}

export type DeploymentSource = GitSource | UploadSource;

const UNIX_TYPE_MASK = 0o17_0000;

const UNIX_FILE = 0o10_0000;
const UNIX_DIRECTORY = 0o04_0000;

const assertSafeHttpsGitUrl = (url: string): void => {
  const parsed = (() => {
    try {
      return new URL(url);
    } catch {
      throw new ValidationError({ message: "Invalid Git URL" });
    }
  })();

  if (parsed.protocol !== "https:") {
    throw new ValidationError({ message: "Only https Git URLs are supported" });
  }

  if (!parsed.hostname.includes(".")) {
    throw new ValidationError({ message: "Invalid Git host" });
  }
};

const isPathInside = (parent: string, child: string): boolean => {
  const rel = relative(resolvePath(parent), resolvePath(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

const assertSafeExtractedRoot = async (root: string): Promise<void> => {
  const resolved = resolvePath(root);

  if (!isPathInside(resolvePath(paths.sources), resolved)) {
    throw new ValidationError({ message: "Unsafe source path" });
  }

  const info = await stat(resolved);
  if (!info.isDirectory()) {
    throw new ValidationError({ message: "Resolved source is not a directory" });
  }
};

const archiveEntryToSafePath = (root: string, entryName: string): string | null => {
  if (!entryName || entryName.includes("\0")) {
    throw new ValidationError({ message: "Archive contains an invalid entry name" });
  }

  const normalized = entryName.replaceAll("\\", "/");
  const parts = normalized.split("/").filter(Boolean);

  if (parts.length === 0) {
    return null;
  }

  if (normalized.startsWith("/") || parts.some((part) => part === "." || part === "..")) {
    throw new ValidationError({ message: `Archive contains an unsafe path: ${entryName}` });
  }

  const rootPath = resolvePath(root);
  const outputPath = resolvePath(rootPath, ...parts);

  if (outputPath !== rootPath && !outputPath.startsWith(rootPath + sep)) {
    throw new ValidationError({ message: `Archive entry escapes target directory: ${entryName}` });
  }

  return outputPath;
};

const safeFileMode = (_mode?: number): number => 0o644;

const safeDirectoryMode = (_mode?: number): number => 0o755;

const unwrapSingleDir = async (dir: string): Promise<string> => {
  const entries = await readdir(dir);

  if (entries.length !== 1) {
    return dir;
  }

  const [entry] = entries;
  if (!entry) {
    return dir;
  }

  const fullPath = join(dir, entry);
  const info = await stat(fullPath);

  if (!info.isDirectory()) {
    return dir;
  }

  const children = await readdir(fullPath);
  for (const child of children) {
    await rename(join(fullPath, child), join(dir, child));
  }

  await rm(fullPath, { recursive: true });

  return dir;
};

/* eslint-disable promise/avoid-new, promise/prefer-await-to-callbacks */
const openZip = (path: string): Promise<yauzl.ZipFile> =>
  new Promise((resolve, reject) => {
    yauzl.open(
      path,
      { lazyEntries: true, strictFileNames: true, validateEntrySizes: true },
      (error, zipfile) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(zipfile);
      },
    );
  });

const openZipEntryStream = (zipfile: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> =>
  new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (error, stream) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stream);
    });
  });
/* eslint-enable promise/avoid-new, promise/prefer-await-to-callbacks */

// eslint-disable-next-line no-bitwise, unicorn/number-literal-case
const zipUnixMode = (entry: yauzl.Entry): number => (entry.externalFileAttributes >>> 16) & 0xff_ff;

const isZipDirectory = (entry: yauzl.Entry): boolean =>
  // eslint-disable-next-line no-bitwise
  entry.fileName.endsWith("/") || (zipUnixMode(entry) & UNIX_TYPE_MASK) === UNIX_DIRECTORY;

const assertSupportedZipEntry = (entry: yauzl.Entry): void => {
  // eslint-disable-next-line no-bitwise
  const type = zipUnixMode(entry) & UNIX_TYPE_MASK;

  // eslint-disable-next-line no-bitwise
  if ((entry.generalPurposeBitFlag & 0x1) !== 0) {
    throw new ValidationError({ message: "Encrypted ZIP uploads are not supported" });
  }

  if (type !== 0 && type !== UNIX_FILE && type !== UNIX_DIRECTORY) {
    throw new ValidationError({ message: `Unsupported ZIP entry type: ${entry.fileName}` });
  }
};

const extractZipEntry = async (
  destinationRoot: string,
  zipfile: yauzl.ZipFile,
  entry: yauzl.Entry,
): Promise<void> => {
  assertSupportedZipEntry(entry);

  const destination = archiveEntryToSafePath(destinationRoot, entry.fileName);
  if (!destination) {
    return;
  }

  if (isZipDirectory(entry)) {
    await mkdir(destination, { mode: safeDirectoryMode(zipUnixMode(entry)), recursive: true });
    return;
  }

  await mkdir(dirname(destination), { recursive: true });

  const readStream = await openZipEntryStream(zipfile, entry);
  await pipeline(
    readStream,
    createWriteStream(destination, { flags: "wx", mode: safeFileMode(zipUnixMode(entry)) }),
  );
};

// events.on with close:["end"] terminates the iterator when yauzl emits 'end'
// and propagates any 'error' events as thrown exceptions, removing the need
// for a manual Promise wrapper around yauzl's event-driven entry loop.
const extractZip = async (archivePath: string, destinationRoot: string): Promise<void> => {
  const zipfile = await openZip(archivePath);

  try {
    zipfile.readEntry();

    for await (const [entry] of on(zipfile, "entry", { close: ["end"] })) {
      const zipEntry: yauzl.Entry = entry;
      await extractZipEntry(destinationRoot, zipfile, zipEntry);
      zipfile.readEntry();
    }
  } catch (error) {
    zipfile.close();
    throw error;
  }
};

const extractTarEntry = async (destinationRoot: string, entry: tar.Entry): Promise<void> => {
  const destination = archiveEntryToSafePath(destinationRoot, entry.header.name);
  if (!destination) {
    entry.resume();
    return;
  }

  switch (entry.header.type ?? "file") {
    case "directory": {
      entry.resume();
      await mkdir(destination, { mode: safeDirectoryMode(entry.header.mode), recursive: true });
      return;
    }

    case "file":
    case "contiguous-file": {
      await mkdir(dirname(destination), { recursive: true });
      await pipeline(
        entry,
        createWriteStream(destination, { flags: "wx", mode: safeFileMode(entry.header.mode) }),
      );
      return;
    }

    default: {
      entry.resume();
      throw new ValidationError({
        message: `Unsupported tar entry type: ${entry.header.type ?? "unknown"}`,
      });
    }
  }
};

const extractTarGz = async (archivePath: string, destinationRoot: string): Promise<void> => {
  const extract = tar.extract();

  await Promise.all([
    pipeline(createReadStream(archivePath), createGunzip(), extract),
    (async () => {
      for await (const entry of extract) {
        await extractTarEntry(destinationRoot, entry);
      }
    })(),
  ]);
};

export interface ResolvedSource {
  projectDir: string;
  sourceRef: string;
  sourceType: DeploymentSource["type"];
}

const resolveGitSource = (
  deploymentId: string,
  source: GitSource,
): Effect.Effect<ResolvedSource, AppError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* resolveGitSourceEffect() {
    const dir = join(paths.sources, deploymentId);
    yield* tryExternal("prepare Git source directory", async () => {
      await rm(dir, { force: true, recursive: true });
      await mkdir(dir, { recursive: true });
    });

    yield* Effect.try({
      catch: (cause) =>
        cause instanceof ValidationError ? cause : new ValidationError({ message: String(cause) }),
      try: () => assertSafeHttpsGitUrl(source.url),
    });

    const args = [
      "clone",
      "--depth=1",
      source.ref ? "--branch" : "",
      source.ref ?? "",
      source.url,
      dir,
    ].filter(Boolean);

    yield* runProcess({
      args,
      cmd: "git",
      operation: "clone Git source",
    }).pipe(
      Effect.timeout("2 minutes"),
      Effect.mapError((cause) => new ExternalError({ cause, operation: "clone Git source" })),
    );

    yield* tryApp(
      () => assertSafeExtractedRoot(dir),
      (cause) =>
        cause instanceof ValidationError
          ? cause
          : new ExternalError({ cause, operation: "validate extracted Git source" }),
    );

    return {
      projectDir: dir,
      sourceRef: source.url,
      sourceType: "git" as const,
    };
  }).pipe(Effect.withSpan("SourceResolver.resolveGitSource"));

const resolveUploadSource = async (
  deploymentId: string,
  source: UploadSource,
  upload: SelectUpload,
): Promise<ResolvedSource> => {
  const dir = join(paths.sources, deploymentId);
  await rm(dir, { force: true, recursive: true });
  await mkdir(dir, { recursive: true });

  const filename = upload.filename.toLowerCase();
  const extension = extname(filename);

  if (extension === ".zip") {
    await extractZip(upload.path, dir);
  } else if (filename.endsWith(".tar.gz") || filename.endsWith(".tgz")) {
    await extractTarGz(upload.path, dir);
  } else {
    throw new ValidationError({ message: "Only .zip, .tar.gz, and .tgz uploads are supported" });
  }

  await rm(join(dir, "__MACOSX"), { force: true, recursive: true });
  await assertSafeExtractedRoot(dir);

  return {
    projectDir: await unwrapSingleDir(dir),
    sourceRef: source.fileId,
    sourceType: "upload",
  };
};

export class SourceResolver extends Context.Service<
  SourceResolver,
  {
    resolveSource(
      deploymentId: string,
      source: DeploymentSource,
    ): Effect.Effect<ResolvedSource, AppError>;
  }
>()("app/SourceResolver") {
  static readonly layer = Layer.effect(
    SourceResolver,
    Effect.gen(function* layer() {
      const uploads = yield* Uploads;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const resolveSource = (deploymentId: string, source: DeploymentSource) =>
        Effect.gen(function* resolveSourceEffect() {
          if (source.type === "git") {
            return yield* resolveGitSource(deploymentId, source).pipe(
              Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            );
          }

          const upload = yield* uploads.getUpload(source.fileId);
          if (!upload) {
            return yield* new NotFoundError({ id: source.fileId, resource: "upload" });
          }

          return yield* tryApp(
            () => resolveUploadSource(deploymentId, source, upload),
            (cause) =>
              cause instanceof ValidationError
                ? cause
                : new ExternalError({ cause, operation: "resolve upload source" }),
          );
        });

      return SourceResolver.of({ resolveSource });
    }),
  );
}
