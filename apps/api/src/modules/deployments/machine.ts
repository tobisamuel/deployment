import type { DeploymentStatus, DeploymentEvent } from "./types.js";

const TRANSITIONS: Record<DeploymentStatus, DeploymentStatus[]> = {
  building: ["deploying", "failed"],
  deploying: ["running", "failed"],
  failed: ["building"],
  pending: ["building"],
  running: ["building"],
};

export const isTerminalStatus = (status: DeploymentStatus) =>
  status === "failed" || status === "running";

export const isValidTransition = (from: DeploymentStatus, to: DeploymentStatus) =>
  TRANSITIONS[from]?.includes(to) ?? false;

export const transition = (status: DeploymentStatus, event: DeploymentEvent): DeploymentStatus => {
  const key = `${status}:${event.type}` as const;

  switch (key) {
    case "pending:start_build": {
      return "building";
    }

    case "building:build_succeeded": {
      return "deploying";
    }

    case "building:build_failed": {
      return "failed";
    }

    case "deploying:start_deploy": {
      return "deploying";
    }

    case "deploying:deploy_succeeded": {
      return "running";
    }

    case "deploying:deploy_failed": {
      return "failed";
    }

    case "running:start_build": {
      return "building";
    }

    case "failed:start_build": {
      return "building";
    }

    default: {
      // Caller wraps with Effect.sync — this throw becomes a defect (Die).
      throw new Error(`illegal state machine transition: ${status} -> ${event.type}`);
    }
  }
};
