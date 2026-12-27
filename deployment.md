# Deployment

NovaArc is deployed to **Cloudflare Pages** (project: `nova-arc`).

## Manual Deploy

Run this single command from the project root:

```bash
source ~/.nvm/nvm.sh && nvm use 22 && export PNPM_HOME="$HOME/.local/share/pnpm" && export PATH="$PNPM_HOME:$PATH" && pnpm run build && wrangler pages deploy ./build/client --project-name nova-arc
```

### What it does

| Step | Command |
|---|---|
| Switch to Node v22 | `nvm use 22` |
| Set pnpm path | `export PNPM_HOME=...` |
| Build the app | `pnpm run build` |
| Deploy to Cloudflare | `wrangler pages deploy ./build/client` |

## Environment Secrets

Secrets are stored in Cloudflare and do **not** need to be re-uploaded on each deploy.
To add or update a secret:

```bash
source ~/.nvm/nvm.sh && nvm use 22
export PNPM_HOME="$HOME/.local/share/pnpm" && export PATH="$PNPM_HOME:$PATH"

wrangler pages secret put SECRET_NAME --project-name nova-arc
```

| Secret | Description |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID used by `/accounts/{id}/ai/run/{model}` |
| `CLOUDFLARE_AI_IMAGE_TOKEN` | API token for `xai/grok-imagine-image-quality` |
| `CLOUDFLARE_AI_VIDEO_TOKEN` | API token for `xai/grok-imagine-video` |
| `FAL_KEY` | fal.ai API key (fallback provider) |
| `HYPERFUSION_API_KEY` | Hyperfusion API key — fallback text LLM provider (used when OpenRouter is unset/fails) |
| `HYPERFUSION_MODEL` | Optional single-model override; leave unset to use the full per-tier fallback chain across all Hyperfusion models |
| `HYPERFUSION_BASE_URL` | Optional base URL override (defaults to `https://api.hyperfusion.io/v1`) |
| `OPENROUTER_API_KEY` | OpenRouter API key — **primary** text LLM provider (Claude Opus 4.8) |
| `OPENROUTER_MODEL` | Model name (e.g. `anthropic/claude-opus-4.8`) |
| `OPENROUTER_HTTP_REFERER` | Referer header sent to OpenRouter |
| `OPENROUTER_APP_TITLE` | App title sent to OpenRouter |
| `PEXELS_API_KEY` | Pexels stock media key (free stock fallback) |
