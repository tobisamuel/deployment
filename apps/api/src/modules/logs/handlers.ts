import { Elysia, sse } from "elysia";
import { Effect, PubSub, Schema } from "effect";

import { logsPlugin } from "./index.js";

const LogDeploymentParams = Schema.Struct({ id: Schema.String });

export const logsRoutes = new Elysia().use(logsPlugin).get(
  "/:id/logs",
  async function* streamLogs({ logBus, logStore, params, headers, set }) {
    set.headers["cache-control"] = "no-cache";
    set.headers["connection"] = "keep-alive";
    set.headers["x-accel-buffering"] = "no";

    const { id } = params;
    const rawLastId = headers["last-event-id"] ?? headers["Last-Event-ID"];
    const fromSeq = rawLastId ? Number.parseInt(String(rawLastId), 10) : 0;

    const { subscription, unsubscribe } = logBus.subscribe(id);

    try {
      const history = await logStore.readAfter(id, fromSeq);
      const lastHistorySeq = history.at(-1)?.seq ?? fromSeq;

      for (const entry of history) {
        yield sse({ data: entry, event: "log", id: String(entry.seq) });
      }

      while (true) {
        const result = await Effect.runPromise(
          PubSub.take(subscription).pipe(Effect.timeoutOption(15_000)),
        );

        if (result._tag === "None") {
          yield sse({ data: { ts: Date.now() }, event: "keepalive" });
          continue;
        }

        const entry = result.value;
        if (entry.seq <= lastHistorySeq) {
          continue;
        }

        yield sse({ data: entry, event: "log", id: String(entry.seq) });
      }
    } finally {
      unsubscribe();
    }
  },
  {
    detail: { summary: "Stream deployment logs (SSE)", tags: ["Deployments"] },
    params: Schema.toStandardSchemaV1(LogDeploymentParams),
  },
);
