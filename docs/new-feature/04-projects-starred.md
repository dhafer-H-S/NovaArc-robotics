# Starred Projects Page Specification

## Summary

Create a dedicated view for projects the user has starred, with quick unstar/open actions.

- Page type: Authenticated app page
- Route: `/projects/starred`
- API Required: Yes

## Goals

- Make priority projects easy to return to.
- Keep starred and general project list behavior consistent.

## User Stories

1. As a user, I can view all starred projects.
2. As a user, I can unstar a project from this page.
3. As a user, I can open project details quickly.

## UX Structure

- Header: "Starred projects" with total count.
- Search field and sort selector (default `Last edited`).
- Project card grid layout with preview thumbnail, metadata, and star toggle action.

## UI States

- Loading skeleton list.
- Empty state: "No starred projects" with primary `Browse projects` action.
- Error state with retry.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| projectId | string | API |
| title | string | API |
| ownerName | string | API |
| lastEditedAt | datetime | API |
| role | enum | API |
| isStarred | boolean | API |

## API Contracts

### GET /api/v1/projects?scope=starred&query=&sort=lastEdited&limit=20&cursor=

- Purpose: list starred projects.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "projectId": "prj_01",
      "title": "Interactive Proposal App",
      "ownerName": "Nova User",
      "lastEditedAt": "2026-05-28T09:10:00Z",
      "role": "owner",
      "isStarred": true
    }
  ],
  "pageInfo": {
    "nextCursor": null,
    "totalCount": 4
  }
}
```

### PUT /api/v1/projects/:projectId/star

- Purpose: star project.
- Auth: required; viewer+.

Response 200

```json
{
  "projectId": "prj_01",
  "isStarred": true
}
```

### DELETE /api/v1/projects/:projectId/star

- Purpose: unstar project.
- Auth: required; viewer+.

Response 200

```json
{
  "projectId": "prj_01",
  "isStarred": false
}
```

Errors

- 401 unauthorized
- 404 project_not_found

## Authorization Rules

- Any collaborator with project visibility can star/unstar.
- Starred state is user-specific and never shared across users.

## Telemetry

- `starred_projects_viewed`
- `project_starred`
- `project_unstarred`
- `starred_projects_search_used`
- `starred_browse_projects_clicked`

## Acceptance Criteria

1. Star/unstar updates list state immediately with optimistic UI and rollback on failure.
2. Starred list uses same pagination behavior as all projects page.
3. Empty state includes a visible `Browse projects` button that routes to `/projects`.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
