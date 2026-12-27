# Data Model and Security Baseline Specification

## Summary

Define canonical entities, storage choices, access patterns, and security controls for the new multi-page product architecture.

- Scope: Backend foundation spec
- API Required: Yes (foundational)
- Primary consumers: all feature specs

## Storage Architecture Recommendation

- Primary relational store: Cloudflare D1 (users, projects, memberships, settings, billing metadata).
- Secondary KV cache: Cloudflare KV (short-lived query caches, session lookups if needed).
- Object storage: R2 (avatars, project exports, media assets).
- Secrets: Cloudflare secrets/bindings for provider keys.

## Canonical Entities

## User

| Field | Type | Notes |
|---|---|---|
| id | string | internal stable id |
| externalAccountId | string/null | optional external identity link |
| email | string | unique |
| username | string | unique |
| displayName | string | editable |
| avatarUrl | string/null | R2 or CDN URL |
| locale | string | default en-US |
| timezone | string | IANA timezone |
| status | enum(active,suspended,deleted) | |
| createdAt | datetime | |
| updatedAt | datetime | |

## Workspace

| Field | Type | Notes |
|---|---|---|
| id | string | |
| type | enum(personal,team,enterprise) | |
| name | string | |
| ownerUserId | string | |
| createdAt | datetime | |

## Project

| Field | Type | Notes |
|---|---|---|
| id | string | |
| workspaceId | string | |
| ownerUserId | string | |
| title | string | |
| description | string/null | |
| status | enum(active,archived,deleted) | |
| visibility | enum(private,team,link) | |
| lastEditedAt | datetime | |
| createdAt | datetime | |
| updatedAt | datetime | |

## ProjectMembership

| Field | Type | Notes |
|---|---|---|
| projectId | string | composite key |
| userId | string | composite key |
| role | enum(owner,co_owner,editor,viewer) | |
| inviteStatus | enum(pending,accepted,rejected) | |
| createdAt | datetime | |
| updatedAt | datetime | |

## ProjectInteraction

Tracks user-specific state.

| Field | Type | Notes |
|---|---|---|
| projectId | string | |
| userId | string | |
| isStarred | boolean | |
| lastViewedAt | datetime/null | |
| createdAt | datetime | |
| updatedAt | datetime | |

## UserSettings

| Field | Type | Notes |
|---|---|---|
| userId | string | primary key |
| generalJson | json | theme, toggles, defaults |
| addOnsJson | json | dynamic reasoning, image generation |
| knowledgeText | text | global instruction |
| knowledgeVersion | integer | optimistic concurrency |
| updatedAt | datetime | |

## Connector

| Field | Type | Notes |
|---|---|---|
| id | string | |
| userId | string | owner |
| provider | string | github, notion, custom |
| name | string | |
| url | string/null | custom connectors |
| transport | enum(http,sse) | |
| authType | enum(api_key,mcp_oauth,none) | |
| encryptedSecretRef | string/null | pointer to encrypted secret |
| status | enum(connected,offline,error,pending) | |
| autoEnableForNewProjects | boolean | |
| updatedAt | datetime | |

## Subscription

| Field | Type | Notes |
|---|---|---|
| userId | string | |
| tier | enum(free,pro,teams,enterprise) | |
| billingCycle | enum(monthly,yearly) | |
| status | enum(active,past_due,canceled) | |
| nextRefillAt | datetime | |
| downgradeScheduledAt | datetime/null | |
| providerCustomerId | string | external billing id |

## AuditEvent

| Field | Type | Notes |
|---|---|---|
| id | string | |
| actorUserId | string/null | |
| entityType | string | project, user, connector, billing |
| entityId | string | |
| action | string | updated, deleted, transferred |
| metadataJson | json | |
| ip | string/null | |
| createdAt | datetime | |

## Indexing and Query Requirements

- Unique index: `users.email`, `users.username`.
- Composite index: `projects(workspaceId, lastEditedAt desc)`.
- Composite index: `project_memberships(userId, inviteStatus, updatedAt desc)`.
- Composite index: `project_interactions(userId, isStarred, updatedAt desc)`.
- Full-text index for project title search.

## Security Baseline

### Authentication and session

- Signed and encrypted session cookies.
- Refresh token rotation and replay detection.

### Authorization

- Mandatory object-level checks for every project route.
- Role resolution done server-side only.

### Data protection

- Encrypt connector/provider secrets at rest.
- Use short-lived signed URLs for file downloads/uploads.
- Avoid returning secret-bearing fields in API payloads.

### Abuse prevention

- Rate limit auth and public lead endpoints.
- Add captcha/honeypot for unauthenticated forms.
- Add request size limits for uploads and JSON payloads.

### Monitoring and audit

- Structured request logging with requestId.
- Audit events for sensitive operations.
- Alerting for repeated auth failures and connector auth errors.

## Migration Plan from Current IndexedDB-only State

1. Introduce server-side user and project records without breaking existing chat routes.
2. Add one-time migration endpoint to import local chat metadata and file snapshots.
3. Keep local storage as temporary cache only, not source-of-truth.
4. Add conflict policy: latest server write wins with audit trail.

## Compliance Considerations

- Data export endpoint for user data portability.
- Data deletion workflow for account closure.
- Retention policy for logs and deleted project records.

## Acceptance Criteria

1. Every API in specs 18-20 can map to one or more entities here.
2. No endpoint requires data not represented in canonical model.
3. Security baseline controls are enforceable at middleware + service layers.
4. Migration can run without data loss for existing local users.

## API Ownership Note

This document is mandatory and should be approved before database schema implementation begins.
