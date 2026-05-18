import { request } from "node:http";

import { Context, Effect, Layer, Semaphore } from "effect";

import type { AppError } from "../../shared/errors.js";
import { apiEnv } from "../../shared/config/env.js";
import { tryExternal } from "../../shared/effect/try.js";

const ROUTES_PATH = "/config/apps/http/servers/srv0/routes";

interface CaddyResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

const requestCaddyOverSocket = (
  path: string,
  init: { body?: string; headers?: Record<string, string>; method?: string } = {},
): Promise<CaddyResponse> =>
  new Promise((resolve, reject) => {
    const socketPath = apiEnv.CADDY_ADMIN_SOCKET;
    if (!socketPath) {
      reject(new Error("CADDY_ADMIN_SOCKET is not configured"));
      return;
    }

    const req = request(
      {
        headers: {
          Host: "localhost",
          ...(init.body ? { "Content-Length": Buffer.byteLength(init.body) } : {}),
          ...init.headers,
        },
        method: init.method ?? "GET",
        path,
        socketPath,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          const body = Buffer.concat(chunks).toString("utf-8");

          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: async () => body,
          });
        });
      },
    );

    req.on("error", reject);

    if (init.body) {
      req.write(init.body);
    }

    req.end();
  });

const requestCaddy = (
  path: string,
  init: { body?: string; headers?: Record<string, string>; method?: string } = {},
) =>
  apiEnv.CADDY_ADMIN_SOCKET
    ? requestCaddyOverSocket(path, init)
    : fetch(`${apiEnv.CADDY_ADMIN_URL}${path}`, init);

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

  const existing = await requestCaddy(`/id/${routeId}`);
  if (!existing.ok && existing.status !== 404) {
    const text = await existing.text();
    throw new Error(`caddy route lookup failed (${existing.status}): ${text}`);
  }

  const endpoint = existing.status === 404 ? ROUTES_PATH : `/id/${routeId}`;

  const response = await requestCaddy(endpoint, {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    method: existing.status === 404 ? "POST" : "PATCH",
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`caddy addRoute failed (${response.status}): ${text}`);
  }
};

export const removeRoute = async (deploymentId: string) => {
  const routeId = `dep-${deploymentId}`;
  const response = await requestCaddy(`/id/${routeId}`, { method: "DELETE" });

  if (!response.ok && response.status !== 404) {
    const text = await response.text();
    throw new Error(`caddy removeRoute failed (${response.status}): ${text}`);
  }
};

export class CaddyRoutes extends Context.Service<
  CaddyRoutes,
  {
    addRoute(opts: Parameters<typeof addRoute>[0]): Effect.Effect<void, AppError>;
    removeRoute(deploymentId: string): Effect.Effect<void, AppError>;
  }
>()("app/CaddyRoutes") {
  static readonly layer = Layer.effect(
    CaddyRoutes,
    Semaphore.make(1).pipe(
      Effect.map((mutations) =>
        CaddyRoutes.of({
          addRoute: (opts) =>
            mutations.withPermit(tryExternal("add Caddy route", () => addRoute(opts))),
          removeRoute: (deploymentId) =>
            mutations.withPermit(
              tryExternal("remove Caddy route", () => removeRoute(deploymentId)),
            ),
        }),
      ),
    ),
  );
}
