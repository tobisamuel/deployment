export type DeploymentStatus = "pending" | "building" | "deploying" | "running" | "failed";

export type DeploymentEvent =
  | { type: "start_build" }
  | { type: "build_succeeded"; imageTag: string }
  | { type: "build_failed"; reason: string }
  | { type: "start_deploy" }
  | { type: "deploy_succeeded"; url: string; containerId: string }
  | { type: "deploy_failed"; reason: string };
