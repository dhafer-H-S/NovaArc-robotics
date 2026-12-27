# Project and Sharing API Specification

## Summary

Define project lifecycle, collaboration, starred/recent views, and invite APIs required by all project pages.

- Scope: Backend functionality spec
- API Required: Yes
- Primary consumers: 02, 03, 04, 05, 06, 22

## Objectives

- Move from local-only chat history to server-backed project records.
- Enforce role-based access at API layer.
- Support sharing and collaboration patterns for NovaArc workflows.
- Support `Shared with you` tabs for both shared projects and shared sites.

## Canonical Role Model

- `owner`: full control, can transfer/delete/manage roles.
- `co_owner`: near-full control except some billing-sensitive actions.
- `editor`: can edit code/prompt, cannot transfer/delete.
- `viewer`: read-only.

## Capability Matrix

| Capability | owner | co_owner | editor | viewer |
|---|---:|---:|---:|---:|
| Open project | yes | yes | yes | yes |
| Prompt and code edit | yes | yes | yes | no |
| View env vars | yes | yes | yes | no |
| Share and manage roles | yes | yes | no | no |
| Delete or transfer | yes | policy | no | no |

## Endpoint Contracts

### GET /api/v1/projects?scope=all|starred&query=&sort=&limit=&cursor=

- Purpose: list projects based on scope.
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
      "isStarred": false,
      "visibility": "private",
      "lastEditedAt": "2026-05-28T09:10:00Z",
      "lastViewedAt": "2026-05-28T09:30:00Z"
    }
  ],
  "pageInfo": {
    "nextCursor": null,
    "totalCount": 42
  }
}
```

### GET /api/v1/projects/:projectId

- Purpose: fetch project details.
- Auth: required; viewer+.

### POST /api/v1/projects

- Purpose: create project.
- Auth: required.

Request

```json
{
  "title": "New Project",
  "seedPrompt": "Build a dashboard"
}
```

Response 201

```json
{
  "projectId": "prj_99"
}
```

### PATCH /api/v1/projects/:projectId

- Purpose: update metadata.
- Auth: editor+.

### DELETE /api/v1/projects/:projectId

- Purpose: delete or soft-delete project.
- Auth: owner/co_owner policy.

Response 204

### POST /api/v1/projects/:projectId/duplicate

- Purpose: create copy of project.
- Auth: viewer+.

Request

```json
{
  "targetWorkspaceId": "ws_personal",
  "copyDatabaseStructure": true,
  "keepSupabaseConnection": false
}
```

### POST /api/v1/projects/:projectId/transfer/validate

- Purpose: preflight transfer restrictions.
- Auth: owner.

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

- Purpose: transfer to user or workspace.
- Auth: owner.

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

### PUT /api/v1/projects/:projectId/star

- Purpose: star project for current user.
- Auth: viewer+.

### DELETE /api/v1/projects/:projectId/star

- Purpose: unstar project for current user.
- Auth: viewer+.

### GET /api/v1/projects/recent?cursor=&limit=

- Purpose: list recently viewed projects.
- Auth: required.

### POST /api/v1/projects/:projectId/viewed

- Purpose: write recent-view event.
- Auth: viewer+.

### DELETE /api/v1/projects/recent/:projectId

- Purpose: remove one item from recency list.
- Auth: required.

### GET /api/v1/projects/shared?status=accepted|pending&cursor=&limit=

- Purpose: list shared projects and pending invites.
- Auth: required.

### GET /api/v1/shared-sites?scope=shared&query=&cursor=&limit=

- Purpose: list shared published sites for the current user.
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

- Purpose: accept/reject invite.
- Auth: required.

Request

```json
{
  "decision": "accept"
}
```

### GET /api/v1/projects/:projectId/permissions/me

- Purpose: resolve effective capabilities for UI and enforcement checks.
- Auth: required.

### POST /api/v1/projects/:projectId/leave

- Purpose: leave shared project.
- Auth: required; non-owner.

### GET /api/v1/shared-sites/:siteId/permissions/me

- Purpose: resolve effective capabilities for shared site actions.
- Auth: required.

### POST /api/v1/shared-sites/:siteId/leave

- Purpose: remove current user access from a shared site.
- Auth: required.

### GET /api/v1/projects/:projectId/activity

- Purpose: project audit timeline.
- Auth: viewer+.

### POST /api/v1/projects/:projectId/download

- Purpose: create signed download URL.
- Auth: editor+.

## Share and Invite Endpoints

### POST /api/v1/projects/:projectId/shares

- Purpose: create invite link or email invite.
- Auth: owner/co_owner or editor if policy allows.

Request (link access update)

```json
{
  "type": "link",
  "role": "viewer"
}
```

Request (email invite)

```json
{
  "type": "email",
  "email": "collab@example.com",
  "role": "editor"
}
```

### PATCH /api/v1/projects/:projectId/collaborators/:userId

- Purpose: change role for collaborator.
- Auth: owner/co_owner.

### DELETE /api/v1/projects/:projectId/collaborators/:userId

- Purpose: revoke collaborator access.
- Auth: owner/co_owner.

### POST /api/v1/shared-sites/:siteId/shares

- Purpose: create share link or invite for site-level collaboration.
- Auth: owner/co_owner.

### DELETE /api/v1/shared-sites/:siteId/collaborators/:userId

- Purpose: revoke collaborator access from shared site.
- Auth: owner/co_owner.

## Error Codes

- `project_not_found`
- `forbidden`
- `role_not_sufficient`
- `transfer_blocked_due_to_integrations`
- `invite_already_resolved`
- `link_access_policy_blocked`
- `shared_site_not_found`

## Security Controls

- Server-side policy checks on every mutating endpoint.
- Object-level access checks with project membership join.
- Audit log for share/invite/role changes.
- Rate limiting for invite creation and transfer actions.

## Rollout Plan

1. Add project list/details/read endpoints.
2. Add project mutations and starred/recent.
3. Add sharing/invite model and endpoints.
4. Add shared-sites listing and permissions endpoints.
5. Add transfer/download and activity timeline.

## API Ownership Note

This API set is mandatory for all project surfaces and must be implemented before those pages leave beta.
