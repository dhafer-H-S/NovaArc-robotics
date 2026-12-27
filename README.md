# NovaArc

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![CI](https://github.com/dhafer-H-S/NovaArc-robotics/actions/workflows/ci.yaml/badge.svg?branch=main)](https://github.com/dhafer-H-S/NovaArc-robotics/actions/workflows/ci.yaml)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

An open source project by [NovaFekra FZC](https://novafekra.com).

NovaArc is an AI-powered full-stack web development platform. From a single browser tab you can prompt, generate, run, edit, preview, and deploy complete web applications — with no local setup required for end users. On top of code generation it also ships AI media generation (images and video), real-time collaborative editing, an electronics/robotics simulator, and an automated marketing engine.

The application runs on Cloudflare (Pages, Workers, Containers, D1, KV, R2, Durable Objects) and uses in-browser [WebContainers](https://webcontainers.io/) to execute generated projects.

---

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Requirements](#requirements)
  - [Software Requirements](#software-requirements)
  - [Hardware Requirements](#hardware-requirements)
  - [Third-Party Services & API Keys](#third-party-services--api-keys)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables & Secrets](#environment-variables--secrets)
- [Available Scripts](#available-scripts)
- [Deployment](#deployment)
- [Contributing](#contributing)
- [Authors](#authors)
- [License](#license)

---

## Features

- **AI full-stack code generation** — describe an app in natural language and NovaArc scaffolds, edits, and runs it. The AI has control over the filesystem, package manager, dev server, terminal, and preview.
- **In-browser runtime (WebContainers)** — install npm packages, run Node.js servers, and preview apps directly in the browser.
- **Live container preview** — heavier previews and builds run in dedicated Cloudflare Containers (`container-worker`).
- **Real-time collaborative editing** — multi-user editing powered by [Yjs](https://yjs.dev/) and Durable Objects (`collab-worker`).
- **AI media generation** — generate images and video through multiple providers (OpenRouter, fal.ai, Cloudflare Workers AI, with Pexels as a stock fallback).
- **Video rendering** — MP4 export via a [Remotion](https://www.remotion.dev/) renderer running in a dedicated container with a real Chromium.
- **Marketing engine** — an always-on worker (`marketing-worker`) that ingests a Shopify store, extracts "Brand DNA", and generates recurring marketing content on a cron schedule.
- **Electronics / robotics simulation** — in-browser hardware simulation via [`@wokwi/elements`](https://github.com/wokwi/wokwi-elements) and [`avr8js`](https://github.com/wokwi/avr8js).
- **Rich code editor** — [CodeMirror 6](https://codemirror.net/) with multi-language support, [Shiki](https://shiki.style/) syntax highlighting, and an integrated [xterm.js](https://xtermjs.org/) terminal.
- **Accounts, plans & usage** — authentication, session management, plan limits, and usage/token tracking.
- **Admin tools** — administrative dashboard and user impersonation for support.
- **Internationalization** — multi-language UI support.

## Architecture

NovaArc is composed of a main Remix application (deployed to Cloudflare Pages) and four supporting Cloudflare Workers. Shared state lives in Cloudflare D1, KV, R2, and Durable Objects.

```mermaid
flowchart TD
    User([Browser]) --> Pages[Main App - Remix on Cloudflare Pages]

    Pages -->|WebContainers| WC[In-browser runtime]
    Pages -->|CONTAINERS binding| CW[container-worker]
    Pages -->|COLLAB binding| COL[collab-worker]
    Pages -->|MARKETING binding| MKT[marketing-worker]

    Pages --> D1[(D1 - novaarc)]
    Pages --> KV[(KV - SESSIONS)]
    Pages --> R2[(R2 - novaarc-assets)]

    CW --> DEV[DevContainer - standard-2]
    CW --> REM[RemotionRenderer - standard-4]
    COL --> YJS[CollabRoom / AudioJob DOs]
    MKT --> INGEST[StoreIngest / MarketingJob DOs]
```

| Component | Cloudflare service | Purpose |
|---|---|---|
| **Main app** (`app/`) | Pages (`nova-arc`) | UI, AI orchestration, API routes, auth, persistence |
| **container-worker** | Workers + Containers | Live dev preview (`DevContainer`) and MP4 rendering (`RemotionRenderer`) |
| **collab-worker** | Workers + Durable Objects | Real-time collaborative editing (Yjs) and audio jobs |
| **marketing-worker** | Workers + Durable Objects + Browser Rendering | Shopify ingest, Brand DNA, scheduled content generation |

**Data stores:**

- **D1** (`novaarc`) — primary relational database (migrations in [app/lib/db/migrations](app/lib/db/migrations)).
- **KV** (`SESSIONS`) — session store and rate-limit counters.
- **R2** (`novaarc-assets`) — avatar, asset, and generated-media storage.
- **Durable Objects** — collaboration rooms, audio jobs, container instances, and marketing jobs.

## Tech Stack

- **Framework:** [Remix](https://remix.run/) + [Vite](https://vitejs.dev/)
- **Runtime & hosting:** [Cloudflare Pages, Workers, and Containers](https://developers.cloudflare.com/)
- **In-browser execution:** [WebContainer API](https://webcontainers.io/api)
- **UI:** [React 18](https://react.dev/), [UnoCSS](https://unocss.dev/), [Radix UI](https://www.radix-ui.com/), [Framer Motion](https://www.framer.com/motion/)
- **Editor:** [CodeMirror 6](https://codemirror.net/), [Shiki](https://shiki.style/), [xterm.js](https://xtermjs.org/)
- **AI:** [Vercel AI SDK](https://sdk.vercel.ai/) with Anthropic Claude via [OpenRouter](https://openrouter.ai/) or Anthropic directly
- **Collaboration:** [Yjs](https://yjs.dev/) + Durable Objects
- **Media/video:** [Remotion](https://www.remotion.dev/), fal.ai, Cloudflare Workers AI
- **Database:** [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite)
- **Language & tooling:** [TypeScript](https://www.typescriptlang.org/), [ESLint](https://eslint.org/), [Prettier](https://prettier.io/), [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/)

## Requirements

### Software Requirements

To develop and deploy NovaArc you need the following installed locally:

| Tool | Version | Purpose |
|---|---|---|
| [Node.js](https://nodejs.org/) | `>= 18.18.0` (Node 22 recommended) | Build and dev server |
| [pnpm](https://pnpm.io/) | `9.4.0` | Package manager |
| [Git](https://git-scm.com/) | any recent | Version control |
| [Docker](https://www.docker.com/) | any recent | Building the `container-worker` images |
| [Wrangler](https://developers.cloudflare.com/workers/wrangler/) | `>= 3.63` | Cloudflare deploy/dev CLI (installed via dependencies) |

A [Cloudflare account](https://dash.cloudflare.com/) with access to Pages, Workers, Containers, D1, KV, and R2 is required for full deployment.

### Hardware Requirements

**Local development machine:**

- Any modern macOS, Linux, or Windows machine.
- **8 GB RAM minimum**, 16 GB recommended (bundling + running containers locally is memory-intensive).
- A Chromium-based browser is recommended for the best WebContainer experience.

**Cloudflare Containers (production preview/render):** the container worker provisions managed container instances — you do not need your own servers.

| Container class | Instance type | Role |
|---|---|---|
| `DevContainer` | `standard-2` | Live dev-server previews (up to 100 instances) |
| `RemotionRenderer` | `standard-4` | MP4 video rendering with headless Chromium (up to 20 instances) |

> The dev-preview image is Alpine-based (`node:22-alpine`). The Remotion renderer uses Debian (`node:22-bookworm-slim`) plus a system Chromium, because Remotion does not support musl/Alpine for rendering. See the [Cloudflare Containers instance-type docs](https://developers.cloudflare.com/containers/) for exact CPU/memory per instance type.

### Third-Party Services & API Keys

NovaArc integrates with several external services. Only the AI provider is strictly required to generate code; the rest enable specific features.

| Service | Required for | Secret / variable |
|---|---|---|
| [OpenRouter](https://openrouter.ai/keys) **or** [Anthropic](https://console.anthropic.com/) | AI code generation (core) | `OPENROUTER_API_KEY` / `ANTHROPIC_API_KEY` |
| [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) | AI image & video generation | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_IMAGE_TOKEN`, `CLOUDFLARE_AI_VIDEO_TOKEN` |
| [fal.ai](https://fal.ai/) | Media generation (fallback) | `FAL_KEY` |
| [Pexels](https://www.pexels.com/api/) | Free stock media fallback | `PEXELS_API_KEY` |
| [Supabase](https://supabase.com/) | OAuth integration | `SUPABASE_OAUTH_CLIENT_ID`, `SUPABASE_OAUTH_CLIENT_SECRET` |
| OAuth provider | Sign-in | `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET` |

## Project Structure

```
.
├── app/                  # Main Remix application
│   ├── components/       # UI: chat, editor, workbench, collab, marketing, robotics, ...
│   ├── lib/              # Core logic: AI, persistence, stores, runtime, services, db
│   ├── routes/           # Remix routes (app + API)
│   ├── styles/           # Global styles
│   └── types/            # Shared types
├── container-worker/     # Cloudflare Containers worker (dev preview + Remotion render)
│   ├── Dockerfile        # DevContainer image
│   ├── Dockerfile.remotion  # Remotion renderer image
│   └── src/              # Worker + control agent
├── agents-worker/        # Live-browser agents worker
├── collab-worker/        # Real-time collaboration worker (Yjs + Durable Objects)
├── marketing-worker/     # Always-on marketing engine worker
├── functions/            # Cloudflare Pages Functions entrypoint
├── public/               # Static assets
├── scripts/              # Dev/test utility scripts
├── wrangler.toml         # Main app Cloudflare config & bindings
└── package.json          # Root dependencies & scripts
```

## Getting Started

1. **Clone the repository:**

   ```bash
   git clone https://github.com/dhafer-H-S/NovaArc-robotics.git
   cd NovaArc-robotics
   ```

2. **Install dependencies:**

   ```bash
   pnpm install
   ```

3. **Create your environment file** and add at least `OPENROUTER_API_KEY`:

   ```bash
   cp .env.example .env.local
   ```

   `.env.local` is ignored by git. Never commit it. To use accounts and saved projects locally, also set `SESSION_SECRET` and apply the database migrations:

   ```bash
   npx wrangler d1 migrations apply novaarc --local
   ```

4. **Start the development server:**

   ```bash
   pnpm run dev
   ```

   This starts the Remix + Vite dev server (default: http://localhost:5173).

## Environment Variables & Secrets

Production secrets are stored in Cloudflare and set via the CLI (never committed). For the main Pages app:

```bash
wrangler pages secret put SECRET_NAME --project-name nova-arc
```

| Secret | Description |
|---|---|
| `SESSION_SECRET` | Signs session cookies |
| `CSRF_SECRET` | CSRF protection |
| `SUPERADMIN_EMAIL` | Bootstrap super-admin email |
| `SUPERADMIN_PASSWORD_HASH` | Bootstrap super-admin password hash |
| `OPENROUTER_API_KEY` | AI code/text generation |
| `OPENROUTER_MODEL` | Model name (e.g. `anthropic/claude-opus-4.8`) |
| `OPENROUTER_HTTP_REFERER` / `OPENROUTER_APP_TITLE` | OpenRouter request metadata |
| `FAL_KEY` | fal.ai media generation |
| `PEXELS_API_KEY` | Stock media fallback |
| `CLOUDFLARE_ACCOUNT_ID` | Workers AI account ID |
| `CLOUDFLARE_AI_IMAGE_TOKEN` / `CLOUDFLARE_AI_VIDEO_TOKEN` | Workers AI tokens |
| `OAUTH_CLIENT_ID` / `OAUTH_CLIENT_SECRET` | OAuth sign-in |
| `SUPABASE_OAUTH_CLIENT_SECRET` | Supabase OAuth |

Before deploying, replace the `<your-…>` placeholders in [wrangler.toml](wrangler.toml) and in each worker's `wrangler.jsonc` with your own resource IDs and URL. Non-secret variables (public URL, app env, Supabase client ID) are declared under `[vars]` in [wrangler.toml](wrangler.toml).

Secrets are stored as Cloudflare Pages or Workers secrets and are never committed to the repository.

## Available Scripts

Run from the project root:

| Script | Description |
|---|---|
| `pnpm run dev` | Start the Remix + Vite dev server |
| `pnpm run build` | Build the app for production |
| `pnpm run start` | Run the built app locally via Wrangler Pages (uses `bindings.sh`) |
| `pnpm run preview` | Build then run locally (production-like) |
| `pnpm test` | Run unit tests with Vitest |
| `pnpm run test:e2e` | Run end-to-end tests with Playwright |
| `pnpm run lint` / `pnpm run lint:fix` | Lint (and auto-fix) with ESLint |
| `pnpm run typecheck` | TypeScript type checking |
| `pnpm run typegen` | Generate Cloudflare binding types |
| `pnpm run deploy` | Build and deploy the main app to Cloudflare Pages |

## Deployment

NovaArc is deployed to **Cloudflare Pages** (project: `nova-arc`) with four supporting Workers. Deploy the workers before the main app so the service bindings resolve.

1. **Create the Cloudflare resources** (once):

   ```bash
   wrangler d1 create novaarc
   wrangler kv namespace create SESSIONS
   wrangler r2 bucket create novaarc-assets
   ```

   Paste the generated IDs into [wrangler.toml](wrangler.toml).

2. **Deploy the supporting workers:**

   ```bash
   cd container-worker && npm install && npx wrangler deploy && cd ..
   cd collab-worker    && npm install && npx wrangler deploy && cd ..
   cd marketing-worker && npm install && npx wrangler deploy && cd ..
   cd agents-worker    && npm install && npx wrangler deploy && cd ..
   ```

3. **Apply database migrations:**

   ```bash
   wrangler d1 migrations apply novaarc --remote
   ```

4. **Deploy the main app:**

   ```bash
   pnpm run build
   wrangler pages deploy ./build/client --project-name nova-arc
   ```

See [deployment.md](deployment.md) for the full deployment runbook, including the Node 22 / pnpm environment setup and the complete secrets reference.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and, for vulnerabilities, [SECURITY.md](SECURITY.md).

## Authors

Dr. George Tsaramirsis, Dhafer Hamza Sfaxi, Abdelghany Eladib and Hazem Gouda. See [AUTHORS.md](AUTHORS.md).

## License

Copyright 2026 [NovaFekra FZC](https://novafekra.com). Licensed under the [Apache License 2.0](LICENSE). The NovaArc and NovaFekra names and logos are not covered by the licence. Some dependencies have their own terms, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
