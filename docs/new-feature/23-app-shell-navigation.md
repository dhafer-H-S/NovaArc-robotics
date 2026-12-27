# App Shell and Navigation Specification

## Summary

Define the global authenticated shell and settings shell navigation system shown across dashboard, projects, and settings pages.

- Scope: Cross-cutting UI functionality
- Applies to routes: `/`, `/home`, `/projects*`, `/help`, `/settings*`
- API Required: Yes

## Goals

- Provide consistent left navigation and account context on all app pages.
- Support workspace switching and plan visibility.
- Provide a dedicated settings shell with `Back` and section navigation.

## User Stories

1. As a user, I can switch workspaces from the shell account selector.
2. As a user, I can see my current plan tier in the shell header area.
3. As a user, I can navigate with one-click links from the left sidebar.
4. As a user, I can open Docs and Help center in a safe external context.
5. As a user, I can move between settings sections from a dedicated settings sidebar.
6. As a user, I can return from settings to the previous app context via `Back`.

## UX Structure

### Global app shell

- Left fixed sidebar:
  - Account/workspace switcher card with plan badge.
  - Nav links in order: Home, Projects, Starred, Recently viewed, Shared with you, Docs and Help center.
  - Active item highlight and keyboard focus states.
  - Bottom social link icons.
- Main content panel:
  - Route-specific content area.

### Settings shell

- Left settings sidebar:
  - `Back` action at top.
  - Section group title `Personal Settings`.
  - Items in order: General, Subscription and Tokens, Applications, Cloud, Knowledge, Connectors (MCP), Add-on features.
- Right content panel:
  - Selected settings page content.

## UI States

- Shell loading state with placeholder nav.
- Workspace switch in progress state.
- External docs link open error fallback.
- Settings route 404 state when section key is invalid.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| activeUser | object | API |
| activeWorkspace | object | API |
| availableWorkspaces[] | array | API |
| planTier | enum | API |
| navItems[] | array | static/API |
| settingsNavItems[] | array | static |
| socialLinks[] | array | static/API |

## API Contracts

### GET /api/v1/me/navigation

- Purpose: load shell context and nav metadata.
- Auth: required.

Response 200

```json
{
  "activeUser": {
    "id": "usr_01",
    "email": "user@example.com",
    "displayName": "Nova User"
  },
  "activeWorkspace": {
    "id": "ws_personal",
    "name": "Nova User",
    "planTier": "free"
  },
  "navItems": [
    { "id": "home", "label": "Home", "path": "/" },
    { "id": "projects", "label": "Projects", "path": "/projects" },
    { "id": "starred", "label": "Starred", "path": "/projects/starred" },
    { "id": "recent", "label": "Recently viewed", "path": "/projects/recent" },
    { "id": "shared", "label": "Shared with you", "path": "/projects/shared" },
    { "id": "help", "label": "Docs and Help center", "path": "https://support.nova-arc/", "external": true }
  ]
}
```

### GET /api/v1/me/workspaces

- Purpose: list workspaces shown in workspace switcher.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "workspaceId": "ws_personal",
      "name": "Nova User",
      "planTier": "free"
    },
    {
      "workspaceId": "ws_team_01",
      "name": "Product Team",
      "planTier": "teams"
    }
  ]
}
```

### PATCH /api/v1/me/active-workspace

- Purpose: switch active workspace context.
- Auth: required.

Request

```json
{
  "workspaceId": "ws_team_01"
}
```

Response 200

```json
{
  "switched": true,
  "activeWorkspace": {
    "workspaceId": "ws_team_01",
    "name": "Product Team",
    "planTier": "teams"
  }
}
```

Errors

- 401 unauthorized
- 403 workspace_access_denied
- 404 workspace_not_found

## Authorization Rules

- User must be a member of workspace to switch into it.
- Shell response must include only routes/features user can access.

## Telemetry

- `app_shell_loaded`
- `sidebar_nav_clicked`
- `workspace_switch_started`
- `workspace_switch_succeeded`
- `workspace_switch_failed`
- `settings_back_clicked`

## Acceptance Criteria

1. Shell is consistent across all authenticated app pages.
2. Nav active state tracks current route without full page reload.
3. Workspace switch updates downstream data queries consistently.
4. Settings shell preserves selected section and back behavior.
5. External docs/help link uses secure new-tab behavior.

## API Ownership Note

Backend/API implementation is required for workspace-aware shell behavior.
