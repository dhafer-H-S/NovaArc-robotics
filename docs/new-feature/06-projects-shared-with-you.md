# Shared With You Page Specification

## Summary

Create a page for resources shared with the current user, with two tabs: shared projects and shared sites.

- Page type: Authenticated app page
- Route: `/projects/shared`
- API Required: Yes

## Goals

- Make collaboration entry points obvious.
- Surface permission boundaries (viewer/editor/co-owner).
- Support shared projects and published shared sites in one place.
- Allow invite acceptance/rejection and leave-access actions.

## User Stories

1. As a user, I can see all projects shared with me.
2. As a user, I can switch between `Shared projects` and `Shared sites` tabs.
3. As a user, I can see my role for each shared project.
4. As a user, I can accept or reject pending project invites.
5. As a user, I can leave access to a shared project or shared site.

## UX Structure

- Header: "Shared with you" and project count.
- Tabs: Shared projects | Shared sites.
- Shared projects tab: cards with owner, role, last edited, and access icon.
- Shared sites tab: cards with site name, URL, owner, and site status badge.
- Empty-state CTA for both tabs: `Read more`.

## UI States

- Loading skeleton tabs.
- Empty shared projects list.
- Empty shared sites list.
- Empty pending invites state (shown only when invite filter is enabled).
- Error state with retry.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| entityType | enum(project,site) | API |
| projectId | string | API |
| siteId | string | API |
| title | string | API |
| ownerName | string | API |
| role | enum(viewer,editor,co_owner) | API |
| inviteStatus | enum(pending,accepted,rejected) | API |
| lastEditedAt | datetime | API |
| canEdit | boolean | API |
| siteUrl | string | API |
| siteStatus | enum(active,disabled,archived) | API |

## API Contracts

### GET /api/v1/projects/shared?tab=projects&status=accepted&query=&cursor=&limit=20

- Purpose: list shared projects and/or pending invites.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "projectId": "prj_77",
      "title": "FORMA Coach",
      "ownerName": "Team Owner",
      "role": "editor",
      "inviteStatus": "accepted",
      "lastEditedAt": "2026-05-25T13:00:00Z",
      "canEdit": true
    }
  ],
  "pageInfo": {
    "nextCursor": null
  }
}
```

### GET /api/v1/shared-sites?scope=shared&query=&cursor=&limit=20

- Purpose: list shared published sites.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "siteId": "site_12",
      "title": "Marketing Site",
      "siteUrl": "https://site.example.com",
      "ownerName": "Team Owner",
      "siteStatus": "active",
      "canEdit": false
    }
  ],
  "pageInfo": {
    "nextCursor": null
  }
}
```

### POST /api/v1/project-invites/:inviteId/respond

- Purpose: accept or reject pending invite.
- Auth: required.

Request

```json
{
  "decision": "accept"
}
```

Response 200

```json
{
  "inviteId": "inv_01",
  "status": "accepted",
  "projectId": "prj_77"
}
```

Errors

- 400 invalid_decision
- 404 invite_not_found
- 409 invite_already_resolved

### GET /api/v1/projects/:projectId/permissions/me

- Purpose: show effective permissions for current user.
- Auth: required.

Response 200

```json
{
  "projectId": "prj_77",
  "role": "editor",
  "capabilities": {
    "open": true,
    "prompt": true,
    "editCode": true,
    "viewEnvVars": true,
    "share": false,
    "delete": false
  }
}
```

### GET /api/v1/shared-sites/:siteId/permissions/me

- Purpose: show effective permissions for current user on a shared site.
- Auth: required.

Response 200

```json
{
  "siteId": "site_12",
  "capabilities": {
    "open": true,
    "viewSettings": false,
    "unpublish": false
  }
}
```

### POST /api/v1/projects/:projectId/leave

- Purpose: remove current user access from a shared project.
- Auth: required; non-owner only.

Response 204

### POST /api/v1/shared-sites/:siteId/leave

- Purpose: remove current user access from a shared site.
- Auth: required.

Response 204

## Authorization Rules

- Owner cannot leave own project through this endpoint.
- Invite response requires invite recipient identity match.
- Permissions endpoint must be derived server-side.
- Shared-site leave action cannot remove site owner access.

## Telemetry

- `shared_projects_viewed`
- `shared_sites_viewed`
- `project_invite_accepted`
- `project_invite_rejected`
- `shared_project_left`
- `shared_site_left`
- `shared_read_more_clicked`

## Acceptance Criteria

1. `Shared projects` and `Shared sites` tabs are clearly separated.
2. Invite response updates UI instantly and persists after reload.
3. Role and capabilities are always rendered from backend response.
4. Users cannot escalate their own permissions client-side.
5. Empty states show a visible `Read more` action for recovery/help.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
