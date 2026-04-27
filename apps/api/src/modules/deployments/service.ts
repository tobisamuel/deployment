import { customAlphabet } from "nanoid";

import { conflict, notFound } from "../../shared/errors.js";
import type { InsertDeployment, SelectDeployment } from "../../shared/db/model.js";
import { removeRoute } from "./caddy.js";
import { stopContainer, removeContainer } from "../runtime/docker.js";
import * as logStreams from "../logs/index.js";

import * as repo from "./repo.js";
import { transition } from "./machine.js";
import type { DeploymentEvent, DeploymentStatus } from "./types.js";

const ALPHABET = "23456789abcdefghijkmnopqrstuvwxyz";
const generateId = customAlphabet(ALPHABET, 8);

export const create = (source: { type: "git" | "upload"; ref: string }) => {
  const id = generateId();

  return repo.create({
    containerId: null,
    error: null,
    id,
    imageTag: null,
    sourceRef: source.ref,
    sourceType: source.type,
    status: "pending",
    url: null,
  });
};

export const getById = async (id: string): Promise<SelectDeployment> => {
  const row = await repo.getById(id);

  if (!row) {
    throw notFound("deployment", id);
  }

  return row;
};

export const list = (cursor?: string, limit?: number) => repo.list(cursor, limit);

export const destroy = async (id: string): Promise<void> => {
  const deployment = await getById(id);

  if (deployment.containerId) {
    logStreams.stopStream(deployment.containerId);
  }

  await removeRoute(id).catch((error) => {
    console.error(`[destroy] failed to remove route for ${id}`, error);
  });

  if (deployment.containerId) {
    await stopContainer(deployment.containerId);
    await removeContainer(deployment.containerId);
  }

  await repo.remove(id);
};

export const applyEvent = async (id: string, event: DeploymentEvent): Promise<SelectDeployment> => {
  const current = await getById(id);
  const nextStatus = transition(current.status as DeploymentStatus, event);

  const patch: Partial<InsertDeployment> = {};

  if (event.type === "build_succeeded") {
    patch.imageTag = event.imageTag;
  }

  if (event.type === "deploy_succeeded") {
    patch.url = event.url;
    patch.containerId = event.containerId;
  }

  if (event.type === "build_failed" || event.type === "deploy_failed") {
    patch.error = event.reason;
  }

  const updated = await repo.update(id, current.status, { status: nextStatus, ...patch });

  if (!updated) {
    throw conflict(`deployment ${id} status changed concurrently (expected ${current.status})`);
  }

  return updated;
};

export const startBuild = (id: string) => applyEvent(id, { type: "start_build" });

export const buildSucceeded = (id: string, imageTag: string) =>
  applyEvent(id, { imageTag, type: "build_succeeded" });

export const buildFailed = (id: string, reason: string) =>
  applyEvent(id, { reason, type: "build_failed" });

export const deploySucceeded = (id: string, url: string, containerId: string) =>
  applyEvent(id, { containerId, type: "deploy_succeeded", url });

export const deployFailed = (id: string, reason: string) =>
  applyEvent(id, { reason, type: "deploy_failed" });
