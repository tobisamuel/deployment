import { apiEnv } from "../../shared/config/env.js";

export const addRoute = async (opts: {
  deploymentId: string;
  containerName: string;
  port: number;
}) => {
  const routeId = `dep-${opts.deploymentId}`;
  const deploymentHost = `${opts.deploymentId}.${apiEnv.DEPLOYMENT_HOST_SUFFIX}`;

  const body = {
    "@id": routeId,
    handle: [
      {
        flush_interval: -1,
        handler: "reverse_proxy",
        upstreams: [{ dial: `${opts.containerName}:${opts.port}` }],
      },
    ],
    match: [{ host: [deploymentHost] }],
  };

  // Upsert: remove any existing route with this @id (ignore 404),
  // then append a fresh route. PUT /id/{id} only works when the @id
  // already exists in the config tree — it returns 404 otherwise.
  await fetch(`${apiEnv.CADDY_ADMIN_URL}/id/${routeId}`, { method: "DELETE" });

  const response = await fetch(`${apiEnv.CADDY_ADMIN_URL}/config/apps/http/servers/srv0/routes`, {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`caddy addRoute failed (${response.status}): ${text}`);
  }
};

export const removeRoute = async (deploymentId: string) => {
  const routeId = `dep-${deploymentId}`;
  const response = await fetch(`${apiEnv.CADDY_ADMIN_URL}/id/${routeId}`, { method: "DELETE" });

  if (!response.ok && response.status !== 404) {
    const text = await response.text();
    throw new Error(`caddy removeRoute failed (${response.status}): ${text}`);
  }
};
