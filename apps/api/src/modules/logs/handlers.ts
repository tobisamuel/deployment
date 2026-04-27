import { Elysia, sse } from "elysia";
import { setTimeout as sleep } from "node:timers/promises";
import { deploymentParams } from "../../shared/db/model.js";
import { logsPlugin } from "./index.js";

export const logsRoutes = new Elysia().use(logsPlugin).get(
  "/:id/logs",
  async function* streamLogs({ logBus, logStore, params, headers, set }) {
    set.headers["cache-control"] = "no-cache";
    set.headers["connection"] = "keep-alive";
    set.headers["x-accel-buffering"] = "no";

    const { id } = params;
    const rawLastId = headers["last-event-id"] ?? headers["Last-Event-ID"];
    const fromSeq = rawLastId ? Number.parseInt(String(rawLastId), 10) : 0;

    // Subscribe FIRST to capture any lines published while we replay history.
    const { entries: live, unsubscribe } = logBus.subscribe(id, fromSeq);

    try {
      const history = logStore.readAfter(id, fromSeq);
      const lastHistorySeq = history.at(-1)?.seq ?? fromSeq;

      for (const entry of history) {
        yield sse({ data: entry, event: "log", id: String(entry.seq) });
      }

      // Drain anything buffered during history replay, skipping overlap.
      while (live.length > 0) {
        const entry = live.shift();
        if (entry && entry.seq > lastHistorySeq) {
          yield sse({ data: entry, event: "log", id: String(entry.seq) });
        }
      }

      // Stream live from here.
      let lastKeepalive = Date.now();

      while (true) {
        const entry = live.shift();

        if (entry) {
          yield sse({ data: entry, event: "log", id: String(entry.seq) });
          continue;
        }

        if (Date.now() - lastKeepalive > 15_000) {
          yield sse({ data: { ts: Date.now() }, event: "keepalive" });
          lastKeepalive = Date.now();
        }

        await sleep(100);
      }
    } finally {
      unsubscribe();
    }
  },
  {
    detail: { summary: "Stream deployment logs (SSE)", tags: ["Deployments"] },
    params: deploymentParams,
  },
);
