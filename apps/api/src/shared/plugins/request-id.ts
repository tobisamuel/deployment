import { Elysia } from "elysia";

export const requestId = new Elysia({ name: "request-id" }).onRequest(({ set }) => {
  const id = crypto.randomUUID();
  set.headers["x-request-id"] = id;
});
