import { experimental_streamedQuery as streamedQuery, queryOptions } from "@tanstack/react-query";
import { treaty } from "@elysia/eden";
import type { Treaty } from "@elysia/eden";
import type { App, LogEntry } from "@repo/api";
import { apiClient } from "./client";

const createDeployment = async (
  params:
    | {
        ref?: string | undefined;
        type: "git";
        url: string;
      }
    | {
        fileId: string;
        type: "upload";
      },
) => {
  const { data, error } = await apiClient.api.deployments.post({
    source: params,
  });

  if (error) {
    throw error;
  }

  return data;
};

const getDeployments = async () => {
  const { data, error } = await apiClient.api.deployments.get();

  if (error) {
    throw error;
  }

  return data;
};

const getDeployment = async (id: string) => {
  const { data, error } = await apiClient.api.deployments({ id }).get();

  if (error) {
    throw error;
  }

  return data;
};

const redeployDeployment = async (id: string) => {
  const { data, error } = await apiClient.api.deployments({ id }).redeploy.post({ id });

  if (error) {
    throw error;
  }

  return data;
};

const deleteDeployment = async (id: string) => {
  const { data, error } = await apiClient.api.deployments({ id }).delete({ id });

  if (error) {
    throw error;
  }

  return data;
};

const uploadFile = async (file: File) => {
  const { data, error } = await apiClient.api.uploads.post({
    file,
  });

  if (error) {
    throw error;
  }

  return data;
};

const streamRunEvents = async (id: string) => {
  const { data, error } = await apiClient.api.deployments({ id }).logs.get();

  if (error) {
    throw error;
  }

  return data;
};

const deploymentsQueryOptions = queryOptions({
  queryFn: getDeployments,
  queryKey: ["deployments"],
});

const deploymentQueryOptions = (id: string) =>
  queryOptions({
    queryFn: () => getDeployment(id),
    queryKey: ["deployments", id] as const,
  });

const deploymentLogsQueryOptions = (id: string) =>
  queryOptions({
    queryFn: streamedQuery({
      initialValue: [] as LogEntry[],
      reducer: (acc: LogEntry[], chunk) => {
        if (chunk.event === "log") {
          return [...acc, chunk.data as LogEntry];
        }
        return acc;
      },
      streamFn: () => streamRunEvents(id),
    }),
    queryKey: ["deployments", id, "logs"] as const,
  });

const api = treaty<App>("localhost:3001");
export type Deployment = Treaty.Data<typeof api.api.deployments.get>[number];

export {
  createDeployment,
  deleteDeployment,
  deploymentLogsQueryOptions,
  deploymentQueryOptions,
  deploymentsQueryOptions,
  getDeployment,
  getDeployments,
  redeployDeployment,
  uploadFile,
};
