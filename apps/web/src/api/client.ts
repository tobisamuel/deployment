import { treaty } from "@elysia/eden";
import type { App } from "@repo/api";

export const apiClient = treaty<App>(import.meta.env.VITE_API_URL ?? "http://localhost:3001");
