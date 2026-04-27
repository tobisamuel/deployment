FROM oven/bun:1 AS build
WORKDIR /app

# VITE_* vars are embedded at build time.
ARG VITE_API_URL=http://localhost

COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

COPY apps/web/src ./apps/web/src
COPY apps/web/index.html apps/web/vite.config.ts apps/web/tsconfig.json ./apps/web/
RUN cd apps/web && bun run build

FROM caddy:2-alpine AS release
COPY --from=build /app/apps/web/dist /srv
