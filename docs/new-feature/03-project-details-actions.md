# Project Details and Actions Page Specification

## Summary

Create a project details view with metadata, collaborators, integrations, activity timeline, and advanced lifecycle actions.

- Page type: Authenticated app page
- Route: `/projects/:projectId`
- API Required: Yes

## Goals

- Provide a single source of truth for project-level settings and operations.
- Reduce destructive mistakes by surfacing transfer/archive restrictions before action.
- Enable role-aware control over project configuration.

## User Stories

1. As a user, I can view project metadata and ownership.
2. As an owner, I can archive/restore/delete the project.
3. As an owner, I can transfer project ownership after eligibility checks.
4. As an editor, I can download project code.
5. As a collaborator, I can inspect project activity history.

## UX Structure

- Header: project title, status badge, quick actions.
- Left column: metadata and integration status.
- Right column: activity feed and collaborator summary.
- Danger zone section: archive/delete/transfer actions with confirmation dialogs.

## UI States

- Loading: skeleton details cards.
- Not found: 404 page with return to projects CTA.
- Forbidden: role-based permission message.
- Action blocked: inline warning with blocking reasons.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| projectId | string | API |
| title | string | API |
| description | string | API |
| owner | object | API |
| role | enum | API |
| status | enum(active,archived,deleted) | API |
| visibility | enum | API |
| integrations | object | API |
| collaboratorsCount | number | API |
| customDomain | string/null | API |
| createdAt | datetime | API |
| updatedAt | datetime | API |

## API Contracts

### GET /api/v1/projects/:projectId

- Purpose: load complete project details.
- Auth: required.

Response 200

```json
{
  "projectId": "prj_01",
  "title": "Interactive Proposal App",
  "description": "Customer-facing app",
  "owner": {
    "id": "usr_01",
    "name": "Nova User",
    "email": "user@example.com"
  },
  "role": "owner",
  "status": "active",
  "visibility": "private",
  "integrations": {
    "github": true,
    "supabase": false,
    "netlify": false
  },
  "customDomain": null,
  "createdAt": "2026-05-20T10:00:00Z",
  "updatedAt": "2026-05-28T11:00:00Z"
}
```

Errors

- 401 unauthorized
- 403 forbidden
- 404 project_not_found

### GET /api/v1/projects/:projectId/activity?cursor=&limit=30

- Purpose: load audit feed for project actions.
- Auth: required; viewer+.

Response 200

```json
{
  "items": [
    {
      "id": "act_01",
      "type": "project_renamed",
      "actor": "Nova User",
      "createdAt": "2026-05-28T10:58:00Z",
      "metadata": {
        "oldTitle": "Old Title",
        "newTitle": "Interactive Proposal App"
      }
    }
  ],
  "nextCursor": null
}
```

### POST /api/v1/projects/:projectId/archive

- Purpose: archive project.
- Auth: required; owner/co_owner.

Request

```json
{
  "reason": "No longer active"
}
```

Response 200

```json
{
  "projectId": "prj_01",
  "status": "archived"
}
```

### POST /api/v1/projects/:projectId/restore

- Purpose: restore archived project.
- Auth: required; owner/co_owner.

Response 200

```json
{
  "projectId": "prj_01",
  "status": "active"
}
```

### POST /api/v1/projects/:projectId/download

- Purpose: generate signed zip download URL.
- Auth: required; editor+.

Response 200

```json
{
  "downloadUrl": "https://downloads.example.com/prj_01.zip?sig=...",
  "expiresAt": "2026-05-28T11:15:00Z"
}
```

### POST /api/v1/projects/:projectId/transfer/validate

- Purpose: preflight transfer eligibility.
- Auth: required; owner only.

Response 200

```json
{
  "allowed": false,
  "reasons": [
    "active_github_integration",
    "custom_domain_attached"
  ]
}
```

### POST /api/v1/projects/:projectId/transfer

- Purpose: execute transfer after preflight pass.
- Auth: required; owner only.

Request

```json
{
  "targetType": "user",
  "targetId": "other.user@example.com"
}
```

Response 202

```json
{
  "transferId": "trf_01",
  "status": "invitation_sent"
}
```

## Authorization Rules

- Viewer: read details and activity.
- Editor: download project and non-destructive actions.
- Co-owner/Owner: archive, restore, transfer, delete.

## Telemetry

- `project_details_viewed`
- `project_archive_requested`
- `project_archive_succeeded`
- `project_restore_succeeded`
- `project_download_requested`
- `project_transfer_validated`
- `project_transfer_started`

## Acceptance Criteria

1. Details endpoint and activity endpoint are loaded independently.
2. Forbidden actions are hidden and protected server-side.
3. Transfer action cannot proceed when preflight fails.
4. Download URL expires and cannot be reused after expiration.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
