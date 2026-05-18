FROM oven/bun:1 AS build
WORKDIR /app

COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

COPY apps/api/src ./apps/api/src
RUN bun build \
    --compile \
    --minify-whitespace \
    --minify-syntax \
    --target bun \
    --external cpu-features \
    --outfile server \
    apps/api/src/server.ts

FROM debian:bookworm-slim AS release
WORKDIR /app

ENV NODE_ENV=production

COPY --from=moby/buildkit:v0.30.0 /usr/bin/buildctl /usr/bin/buildctl

# apt cache mount: survives builder prune, never lands in the image layer.
# sharing=locked prevents concurrent builds corrupting the cache.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git

RUN curl -fsSL https://railpack.com/install.sh | RAILPACK_VERSION=0.23.0 sh

COPY --from=build /app/server ./server
COPY --from=build /app/apps/api/src/shared/db/migrations ./src/shared/db/migrations

RUN chmod +x ./server

EXPOSE 3001
CMD ["./server"]
