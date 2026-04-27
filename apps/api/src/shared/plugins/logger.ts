import { Elysia } from "elysia";

export const logger = new Elysia({ name: "logger" })
  .onRequest(({ request }) => {
    const ts = new Date().toISOString();
    console.log(`[${ts}] → ${request.method} ${request.url}`);
  })
  .onAfterResponse(({ request, set }) => {
    const ts = new Date().toISOString();
    const status = typeof set.status === "number" ? set.status : 200;
    console.log(`[${ts}] ← ${request.method} ${request.url} ${status}`);
  });
