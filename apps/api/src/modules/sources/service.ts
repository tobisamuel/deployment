import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { on, once } from "node:events";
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

import { paths } from "../../shared/config/paths.js";
import { badRequest } from "../../shared/errors.js";
import * as uploads from "../deployments/uploads.js";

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

const runCommand = async (cmd: string, args: string[], cwd?: string): Promise<void> => {
  const child = spawn(cmd, args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
  const stderrChunks: Buffer[] = [];

  child.stderr?.on("data", (chunk: Buffer) => {
    stderrChunks.push(chunk);
  });

  const [exitCode]: (number | null)[] = await once(child, "close");

  if (exitCode !== 0) {
    const stderr = Buffer.concat(stderrChunks).toString("utf-8").trim();
    throw new Error(`${cmd} exited with code ${exitCode}${stderr ? `\n${stderr}` : ""}`);
  }
};

const assertSafeHttpsGitUrl = (url: string): void => {
  const parsed = (() => {
    try {
      return new URL(url);
    } catch {
      throw badRequest("Invalid Git URL");
    }
  })();

  if (parsed.protocol !== "https:") {
    throw badRequest("Only https Git URLs are supported");
  }

  if (!parsed.hostname.includes(".")) {
    throw badRequest("Invalid Git host");
  }
};

const isPathInside = (parent: string, child: string): boolean => {
  const rel = relative(resolvePath(parent), resolvePath(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

const assertSafeExtractedRoot = async (root: string): Promise<void> => {
  const resolved = resolvePath(root);

  if (!isPathInside(resolvePath(paths.sources), resolved)) {
    throw badRequest("Unsafe source path");
  }

  const info = await stat(resolved);
  if (!info.isDirectory()) {
    throw badRequest("Resolved source is not a directory");
  }
};

const archiveEntryToSafePath = (root: string, entryName: string): string | null => {
  if (!entryName || entryName.includes("\0")) {
    throw badRequest("Archive contains an invalid entry name");
  }

  const normalized = entryName.replaceAll("\\", "/");
  const parts = normalized.split("/").filter(Boolean);

  if (parts.length === 0) {
    return null;
  }

  if (normalized.startsWith("/") || parts.some((part) => part === "." || part === "..")) {
    throw badRequest(`Archive contains an unsafe path: ${entryName}`);
  }

  const rootPath = resolvePath(root);
  const outputPath = resolvePath(rootPath, ...parts);

  if (outputPath !== rootPath && !outputPath.startsWith(rootPath + sep)) {
    throw badRequest(`Archive entry escapes target directory: ${entryName}`);
  }

  return outputPath;
};

const safeFileMode = (_mode?: number): number => 0o644;

const safeDirectoryMode = (_mode?: number): number => 0o755;

const stripMacArtifacts = async (dir: string): Promise<void> => {
  await rm(join(dir, "__MACOSX"), { force: true, recursive: true });
};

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

// eslint-disable-next-line no-bitwise
const zipUnixMode = (entry: yauzl.Entry): number => (entry.externalFileAttributes >>> 16) & 0xFF_FF;

const isZipDirectory = (entry: yauzl.Entry): boolean =>
  // eslint-disable-next-line no-bitwise
  entry.fileName.endsWith("/") || (zipUnixMode(entry) & UNIX_TYPE_MASK) === UNIX_DIRECTORY;

const assertSupportedZipEntry = (entry: yauzl.Entry): void => {
  // eslint-disable-next-line no-bitwise
  const type = zipUnixMode(entry) & UNIX_TYPE_MASK;

  // eslint-disable-next-line no-bitwise
  if ((entry.generalPurposeBitFlag & 0x1) !== 0) {
    throw badRequest("Encrypted ZIP uploads are not supported");
  }

  if (type !== 0 && type !== UNIX_FILE && type !== UNIX_DIRECTORY) {
    throw badRequest(`Unsupported ZIP entry type: ${entry.fileName}`);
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
      throw badRequest(`Unsupported tar entry type: ${entry.header.type ?? "unknown"}`);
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

export const resolveSource = async (deploymentId: string, source: DeploymentSource) => {
  const dir = join(paths.sources, deploymentId);
  await rm(dir, { force: true, recursive: true });
  await mkdir(dir, { recursive: true });

  if (source.type === "git") {
    assertSafeHttpsGitUrl(source.url);

    const args = [
      "clone",
      "--depth=1",
      source.ref ? "--branch" : "",
      source.ref ?? "",
      source.url,
      dir,
    ].filter(Boolean);

    await runCommand("git", args);
    await assertSafeExtractedRoot(dir);

    return {
      projectDir: dir,
      sourceRef: source.url,
      sourceType: "git" as const,
    };
  }

  const upload = await uploads.getUpload(source.fileId);
  if (!upload) {
    throw badRequest(`Upload ${source.fileId} not found`);
  }

  const filename = upload.filename.toLowerCase();
  const extension = extname(filename);

  if (extension === ".zip") {
    await extractZip(upload.path, dir);
  } else if (filename.endsWith(".tar.gz") || filename.endsWith(".tgz")) {
    await extractTarGz(upload.path, dir);
  } else {
    throw badRequest("Only .zip, .tar.gz, and .tgz uploads are supported");
  }

  await stripMacArtifacts(dir);
  await assertSafeExtractedRoot(dir);

  return {
    projectDir: await unwrapSingleDir(dir),
    sourceRef: source.fileId,
    sourceType: "upload" as const,
  };
};
