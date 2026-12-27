# New Feature Specification Index

## Goal

Create a complete specification pack for new NovaArc pages and functionalities fitting the current codebase architecture.

Each file in this folder includes:
- Page/function purpose
- Route and navigation placement
- UX states and acceptance criteria
- Data requirements
- API requirement flag
- API contracts (when required)
- Auth/authorization rules
- Telemetry and QA checklist

## Current System Baseline

- Current app routes are chat-first only: `/` and `/chat/:id`.
- Persistence is local IndexedDB via existing chat history utilities.
- Existing API routes are limited to chat/prompt/snack flows.
- There is no account auth/session model in server routes yet.

## Proposed Route Map

### App pages

- `/` (home dashboard)
- `/home` (optional alias)
- `/profile`
- `/projects`
- `/projects/:projectId`
- `/projects/starred`
- `/projects/recent`
- `/projects/shared`
- `/help`
- `/settings` (settings shell layout route)
- `/settings/general`
- `/settings/subscription-tokens`
- `/settings/applications`
- `/settings/cloud`
- `/settings/knowledge`
- `/settings/connectors`
- `/settings/add-ons`

### Marketing pages

- `/enterprise`
- `/pricing`
- `/careers`

## Spec Manifest

| File | Type | API Required | Status | Depends On |
|---|---|---|---|---|
| 01-user-profile.md | App page | Yes | Draft complete | 18, 21 |
| 02-projects-all.md | App page | Yes | Draft complete | 19, 21 |
| 03-project-details-actions.md | App page | Yes | Draft complete | 19, 21 |
| 04-projects-starred.md | App page | Yes | Draft complete | 19 |
| 05-projects-recently-viewed.md | App page | Yes | Draft complete | 19 |
| 06-projects-shared-with-you.md | App page | Yes | Draft complete | 19, 21 |
| 07-help-center-hub.md | App page | Optional (phase based) | Draft complete | 20 |
| 08-settings-general.md | App page | Yes | Draft complete | 18 |
| 09-settings-subscription-tokens.md | App page | Yes | Draft complete | 20 |
| 10-settings-applications.md | App page | Yes | Draft complete | 20 |
| 11-settings-cloud.md | App page | Yes | Draft complete | 20 |
| 12-settings-knowledge.md | App page | Yes | Draft complete | 18 |
| 13-settings-connectors-mcp.md | App page | Yes | Draft complete | 20, 21 |
| 14-settings-add-on-features.md | App page | Yes | Draft complete | 20 |
| 15-enterprise-landing.md | Marketing page | Yes (lead form) | Draft complete | 20 |
| 16-pricing.md | Marketing page | Yes (plan metadata) | Draft complete | 20 |
| 17-careers.md | Marketing page | Yes (job feed) | Draft complete | 20 |
| 18-auth-account-api.md | Backend functionality | Yes | Draft complete | 21 |
| 19-project-sharing-api.md | Backend functionality | Yes | Draft complete | 21 |
| 20-billing-cloud-connectors-api.md | Backend functionality | Yes | Draft complete | 21 |
| 21-data-model-security.md | Backend functionality | Yes | Draft complete | none |
| 22-home-dashboard.md | App page | Yes | Draft complete | 19, 23 |
| 23-app-shell-navigation.md | Cross-cutting functionality | Yes | Draft complete | 18, 21 |

## Delivery Waves

### Wave A: Foundation

- 21-data-model-security.md
- 18-auth-account-api.md
- 19-project-sharing-api.md

### Wave B: Core user value pages

- 22-home-dashboard.md
- 01-user-profile.md
- 02-projects-all.md
- 03-project-details-actions.md
- 04-projects-starred.md
- 05-projects-recently-viewed.md
- 06-projects-shared-with-you.md

### Wave C: Settings and help

- 23-app-shell-navigation.md
- 07-help-center-hub.md
- 08 to 14 settings specs

### Wave D: Marketing pages

- 15-enterprise-landing.md
- 16-pricing.md
- 17-careers.md

## Traceability Matrix

| User-facing capability | Primary spec | API contracts source |
|---|---|---|
| Home dashboard and creation entrypoint | 22-home-dashboard.md | 19-project-sharing-api.md |
| Global shell navigation and settings shell | 23-app-shell-navigation.md | 18-auth-account-api.md, 21-data-model-security.md |
| Profile data and updates | 01-user-profile.md | 18-auth-account-api.md |
| Project list and lifecycle actions | 02-projects-all.md, 03-project-details-actions.md | 19-project-sharing-api.md |
| Starred/recent/shared views | 04, 05, 06 | 19-project-sharing-api.md |
| Help center inside app | 07-help-center-hub.md | 20-billing-cloud-connectors-api.md (optional proxy/search) |
| Personal settings | 08 to 14 | 18, 20 |
| Marketing conversion and lead capture | 15, 16, 17 | 20-billing-cloud-connectors-api.md |

## Integration Points In Current Code

- `app/root.tsx` for global shell extension.
- `app/components/header/Header.tsx` for profile/settings entry points.
- `app/components/sidebar/Menu.client.tsx` for left nav expansion.
- `app/routes/_index.tsx` and `app/routes/chat.$id.tsx` as baseline route pattern.
- `app/lib/persistence/db.ts` and `app/lib/persistence/useChatHistory.ts` for migration planning.
- Existing API route pattern in `app/routes/api.chat.ts`, `app/routes/api.enhancer.ts`, `app/routes/api.snack.ts`.

## Quality Gates

- Every page spec declares API Required: Yes/No.
- If Yes, at least one request/response contract is defined.
- Every mutation endpoint includes auth and permission rules.
- Every page spec includes loading, empty, and error states.
- Every page spec includes telemetry events and acceptance criteria.
- Every major screenshot surface has a matching page/functionality spec.
