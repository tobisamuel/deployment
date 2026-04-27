# Deployment Pipeline

A local deployment pipeline.

The app accepts a public Git repository URL or an uploaded project archive, builds it into a container image with Railpack, runs it locally with Docker, and exposes it through Caddy using a generated local URL.

## Features

- Vite + React + TanStack Router/Query frontend
- Bun + TypeScript + Elysia API
- SQLite-backed deployment state
- Git URL and archive upload deployment flows
- Railpack builds through BuildKit
- Docker-based runtime for deployed apps
- Dynamic Caddy routing per deployment
- Live build/deploy/app logs streamed with SSE
- Persisted logs available after refresh

## Requirements

- Docker Desktop or Docker Engine
- Internet access for cloning repos, pulling images, and installing packages
- Port `80` available on the host

Bun is only required for local development. The main demo runs fully with Docker Compose.

## Quick Start

```bash
docker compose up --build
```

Open:

```text
http://localhost
```

To reset all local state:

```bash
docker compose down -v --remove-orphans
```

## Demo

### Upload deployment

Use the included sample archive:

```text
examples/node-hello.zip
```

Steps:

1. Open `http://localhost`.
2. Choose the upload flow.
3. Upload `examples/node-hello.zip`.
4. Create the deployment.
5. Open the deployment detail page.
6. Watch logs stream live.
7. Open the generated URL once the status is `running`.

### Git deployment

Use a public HTTPS Git repo with the app at the repository root.

Example:

```text
https://github.com/tobisamuel/node-hello
```

The Git flow currently expects a Railpack-detectable project at the repo root.

## Architecture

```text
Browser
  ↓
Caddy
  ├─ serves the Vite frontend
  ├─ proxies /api/* to the API
  └─ routes <deployment-id>.localhost to deployed containers

API
  ├─ stores deployments in SQLite
  ├─ resolves Git or uploaded sources
  ├─ runs Railpack prepare/build through BuildKit
  ├─ loads images into Docker
  ├─ starts deployment containers
  ├─ registers Caddy routes
  └─ streams logs over SSE

Docker
  ├─ buildkit
  ├─ api
  ├─ caddy
  └─ dep-<id> containers
```

## Deployment Flow

1. User submits a Git URL or uploads an archive.
2. The API creates a deployment with status `pending`.
3. Source is cloned or extracted.
4. Railpack prepares the build.
5. BuildKit builds the container image.
6. The image is loaded into Docker.
7. A deployment container is started.
8. The API waits for the app to become reachable.
9. Caddy is updated with a route for the deployment.
10. The deployment moves to `running`.

Failures are marked as `failed`, with the error stored on the deployment.

## Logs

Logs stream to the browser over SSE:

```text
GET /api/deployments/:id/logs
```

The stream includes:

- Build logs from Railpack and BuildKit
- Deploy logs from source resolution, container startup, health checks, and Caddy routing
- App logs from the running deployment container

Logs are also written to `/data/logs`, so refreshing the page replays previous output before continuing the live stream.

## API

All routes are prefixed with `/api`.

```text
GET    /api/health
GET    /api/deployments
POST   /api/deployments
GET    /api/deployments/:id
DELETE /api/deployments/:id
POST   /api/deployments/:id/redeploy
GET    /api/deployments/:id/logs
POST   /api/uploads
```

Create deployment from Git:

```json
{
  "source": {
    "type": "git",
    "url": "https://github.com/user/app.git",
    "ref": "main"
  }
}
```

Create deployment from upload:

```json
{
  "source": {
    "type": "upload",
    "fileId": "<uploaded-file-id>"
  }
}
```

## Project Structure

```text
apps/
  api/       Bun/Elysia API, deployment pipeline, logs, Docker, Caddy
  web/       Vite/TanStack frontend

examples/   Sample Node app and upload archive
infra/      API and Caddy Dockerfiles/config
```

## Data Persistence

The API stores local state in the `api_data` Docker volume:

```text
/data/
  db.sqlite
  uploads/
  sources/
  builds/
  logs/
```

Reset everything with:

```bash
docker compose down -v --remove-orphans
```

## Design Decisions

### SSE for logs

The task only needs one-way server-to-browser streaming. SSE keeps the implementation simple, supports replay with persisted logs, and avoids extra WebSocket state management.

### SQLite for state

This is a single-machine demo. SQLite keeps setup simple while still providing durable local deployment state.

### Caddy admin API for routing

Caddy is the single ingress. The API updates Caddy dynamically after each deployment container starts, allowing every app to receive its own local route.

### In-process orchestration

The pipeline runs in-process to keep the demo easy to inspect. In production, I would move this into a durable queue and worker system.

## Limitations

- Git sources must be public HTTPS repositories.
- Git builds expect the app at the repo root.
- Private repos and deploy keys are not supported.
- Uploads support `.zip`, `.tar.gz`, and `.tgz`.
- Jobs run in-process instead of through a durable worker.
- Docker socket access would need stronger isolation in production.
- No auth, multi-tenancy, quotas, or billing.
- Redeploy creates a new deployment record instead of replacing the old one in place.

## What I Would Improve With More Time

- Build cache reuse across deployments
- Rollback to previous image tags
- Zero-downtime redeploys
- Durable queue/worker orchestration
- Private repo support with deploy keys
- Monorepo subdirectory support
- Stronger runtime isolation
- Cleanup policies for old containers, images, sources, and logs
- More integration tests for the full upload → build → route flow

## Local Development

```bash
bun install
bun dev
```

API tests:

```bash
cd apps/api
bun test
```

Before submitting, run the full Docker path:

```bash
docker compose down -v --remove-orphans
docker compose up --build
```

## Time Spent

Roughly 12+ hours.

## Brimble Deploy + Feedback

Brimble deploy:

```text
<your Brimble URL>
```

Feedback:

```text
I deployed <app name> on Brimble. The experience was <brief honest summary>.

The main friction I hit was <specific bug/confusing step/missing feature>. I would improve <specific part of the flow>, especially around <logs/env vars/build errors/domain setup/docs>.

Overall, <one direct closing sentence>.
```

## Loom Walkthrough

Suggested 5–10 minute walkthrough:

1. Run `docker compose up --build`.
2. Open the dashboard at `http://localhost`.
3. Deploy `examples/node-hello.zip`.
4. Show live SSE logs.
5. Open the generated deployment URL.
6. Deploy a public Git repo.
7. Walk through the key API modules, Caddy config, and Compose file.
8. Explain limitations and what I would improve next.
