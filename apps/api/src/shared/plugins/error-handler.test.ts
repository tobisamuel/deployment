import { describe, expect, it } from "bun:test";
import { Elysia } from "elysia";

import { ConflictError } from "../errors.js";

import { errorHandler } from "./error-handler.js";

describe("errorHandler", () => {
  it("maps AppError thrown by child plugins", async () => {
    const child = new Elysia({ prefix: "/child" }).get("/conflict", () => {
      throw new ConflictError({ message: "deployment already exists" });
    });

    const app = new Elysia().use(errorHandler).use(child);

    const response = await app.handle(new Request("http://localhost/child/conflict"));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "ConflictError", message: "deployment already exists" },
    });
  });
});
