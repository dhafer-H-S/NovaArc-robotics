# All Projects Page Specification

## Summary

Build a central projects dashboard that lists all projects the user can access (owned + shared), with search, sorting, and lifecycle actions.

- Page type: Authenticated app page
- Route: `/projects`
- API Required: Yes

## Goals

- Replace chat-only history navigation with a scalable projects dashboard.
- Enable fast project discovery through filters and search.
- Expose core project actions in one place.

## User Stories

1. As a user, I can view all projects I can access.
2. As a user, I can search by project name.
3. As a user, I can sort by last edited, created date, and name.
4. As a user, I can create, rename, duplicate, transfer, and delete a project.
5. As a user, I can open project details from the list.

## UX Structure

- Header row: title, total count, create project button.
- Utility row: search input, sort dropdown, optional filter chips.
- Grid/List body: project cards with context menu actions.
- Pagination/footer: load more button or infinite scroll.

## UI States

- Loading: skeleton cards.
- Empty (no projects): CTA to create project.
- Empty (search): message "No matching projects".
- Error: retry panel with error id.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| projectId | string | API |
| title | string | API |
| description | string | API |
| ownerName | string | API |
| role | enum(viewer,editor,co_owner,owner) | API |
| isStarred | boolean | API |
| visibility | enum(private,team,link) | API |
| lastEditedAt | datetime | API |
| lastViewedAt | datetime | API |
| previewImageUrl | string | API |
| integrationFlags | object | API |

## API Contracts

### GET /api/v1/projects?scope=all&query=&sort=lastEdited&limit=20&cursor=

- Purpose: fetch projects list.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "projectId": "prj_01",
      "title": "Interactive Proposal App",
      "description": "Customer-facing app",
      "ownerName": "Nova User",
      "role": "owner",
      "isStarred": false,
      "visibility": "private",
      "lastEditedAt": "2026-05-28T09:10:00Z",
      "lastViewedAt": "2026-05-28T09:30:00Z",
      "previewImageUrl": "https://cdn.example.com/p/prj_01.png",
      "integrationFlags": {
        "github": true,
        "supabase": false,
        "customDomain": false
      }
    }
  ],
  "pageInfo": {
    "nextCursor": null,
    "totalCount": 42
  }
}
```

Errors

- 400 invalid_query
- 401 unauthorized

### POST /api/v1/projects

- Purpose: create project from prompt metadata or blank template.
- Auth: required.

Request

```json
{
  "title": "New Project",
  "seedPrompt": "Build a dashboard",
  "templateId": null
}
```

Response 201

```json
{
  "projectId": "prj_99",
  "title": "New Project",
  "createdAt": "2026-05-28T11:00:00Z"
}
```

### PATCH /api/v1/projects/:projectId

- Purpose: update project metadata (rename, description, star from menu).
- Auth: required; role `editor` or higher for metadata edits.

Request

```json
{
  "title": "Renamed Project",
  "description": "Updated description"
}
```

Response 200

```json
{
  "updated": true,
  "projectId": "prj_01"
}
```

### DELETE /api/v1/projects/:projectId

- Purpose: soft delete project from owner/team scope.
- Auth: required; role `owner` or `co_owner`.

Response 204

### POST /api/v1/projects/:projectId/duplicate

- Purpose: duplicate project code/settings into a new project.
- Auth: required; role `viewer` or higher can duplicate.

Request

```json
{
  "targetWorkspaceId": "ws_personal",
  "copyDatabaseStructure": true,
  "keepSupabaseConnection": false
}
```

Response 201

```json
{
  "projectId": "prj_02",
  "chatHistoryCopied": false,
  "warnings": [
    "GitHub and Netlify settings are not copied"
  ]
}
```

### POST /api/v1/projects/:projectId/transfer

- Purpose: transfer ownership to workspace or another user.
- Auth: required; role `owner` only.

Request

```json
{
  "targetType": "workspace",
  "targetId": "ws_team_01"
}
```

Response 202

```json
{
  "status": "pending_confirmation",
  "transferId": "trf_01"
}
```

Errors

- 409 transfer_blocked_due_to_integrations

## Authorization Rules

- View list: any authenticated user.
- Edit metadata: editor+.
- Delete/transfer: owner or co-owner depending on policy.

## Telemetry

- `projects_page_viewed`
- `projects_search_used`
- `projects_sort_changed`
- `project_created`
- `project_renamed`
- `project_deleted`
- `project_duplicated`
- `project_transfer_started`

## Acceptance Criteria

1. List query supports pagination and stable sorting.
2. Search is debounced and returns results under 500ms p95 for first page.
3. Mutations update list state without full page reload.
4. Restricted actions are hidden/disabled based on role.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
