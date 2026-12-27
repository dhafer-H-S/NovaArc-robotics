# Recently Viewed Projects Page Specification

## Summary

Create a dedicated recency feed showing projects the user opened recently, across owned and shared projects.

- Page type: Authenticated app page
- Route: `/projects/recent`
- API Required: Yes

## Goals

- Speed up context switching between active projects.
- Provide a clear timeline of recently accessed work.

## User Stories

1. As a user, I can view projects I opened recently.
2. As a user, I can reopen a project from the recency list.
3. As a user, I can remove an item from my recent list.

## UX Structure

- Header: "Recently viewed" and optional clear-history action.
- List view sorted by `lastViewedAt` descending.
- Secondary metadata: owner and role badges.

## UI States

- Loading skeleton list.
- Empty state: "No recent projects yet".
- Error state with retry.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| projectId | string | API |
| title | string | API |
| ownerName | string | API |
| role | enum | API |
| lastViewedAt | datetime | API |
| previewImageUrl | string | API |

## API Contracts

### GET /api/v1/projects/recent?limit=20&cursor=

- Purpose: fetch recent projects for current user.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "projectId": "prj_01",
      "title": "Interactive Proposal App",
      "ownerName": "Nova User",
      "role": "owner",
      "lastViewedAt": "2026-05-28T10:58:00Z",
      "previewImageUrl": "https://cdn.example.com/p/prj_01.png"
    }
  ],
  "pageInfo": {
    "nextCursor": null
  }
}
```

### POST /api/v1/projects/:projectId/viewed

- Purpose: write a recency event whenever a project is opened.
- Auth: required; viewer+.

Request

```json
{
  "source": "projects_list"
}
```

Response 204

### DELETE /api/v1/projects/recent/:projectId

- Purpose: remove a project from the current user's recency list.
- Auth: required.

Response 204

### DELETE /api/v1/projects/recent

- Purpose: clear all recent entries for current user.
- Auth: required.

Response 204

Errors

- 401 unauthorized
- 404 project_not_found

## Authorization Rules

- Recency list is user-specific and cannot be viewed by other users.
- View events only accepted if caller has access to the project.

## Telemetry

- `recent_projects_viewed`
- `project_recent_opened`
- `project_recent_removed`
- `recent_projects_cleared`

## Acceptance Criteria

1. List order is strictly descending by `lastViewedAt`.
2. Removing one item does not affect other users.
3. View event write is best-effort and must not block project navigation.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
