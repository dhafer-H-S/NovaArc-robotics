# Personal Settings - Connectors (MCP) Specification

## Summary

Create a connectors management page to add built-in and custom MCP servers, configure auth, and control tool permissions.

- Page type: Authenticated app page
- Route: `/settings/connectors`
- API Required: Yes

## Goals

- Provide secure connector onboarding for external tools.
- Let users control which tools are enabled globally.
- Allow refresh, edit, and delete connector lifecycle operations.

## User Stories

1. As a user, I can view configured connectors and their status.
2. As a user, I can add a built-in connector and authenticate.
3. As a user, I can add a custom connector (name, URL, transport, auth).
4. As a user, I can enable/disable tools for a connector.
5. As a user, I can refresh, edit, or delete a connector.

## UX Structure

- Connector grid with built-ins and custom card.
- Connector details panel with status badge and actions.
- Form modal for custom connector setup.
- Tool permission checklist per connector.
- Built-in connector catalog parity requirement: Notion, Linear, GitHub, Context7, Miro, Sentry, Granola, Shaders, Jira.

## UI States

- Loading connectors list.
- Connected/offline/error statuses.
- Auth pending state during OAuth/API key setup.
- Action-level errors (refresh failed, invalid URL, auth denied).

## Data Requirements

| Field | Type | Source |
|---|---|---|
| connectorId | string | API |
| catalogKey | string | API |
| name | string | API |
| provider | string | API |
| isBuiltIn | boolean | API |
| url | string | API |
| transport | enum(http,sse) | API |
| authType | enum(api_key,mcp_oauth,none) | API |
| status | enum(connected,offline,error,pending) | API |
| autoEnableForNewProjects | boolean | API |
| tools[] | array | API |
| updatedAt | datetime | API |

## API Contracts

### GET /api/v1/connectors/catalog

- Purpose: return built-in connector catalog and display order.
- Auth: required.

Response 200

```json
{
  "items": [
    { "catalogKey": "notion", "name": "Notion", "authType": "mcp_oauth", "displayOrder": 1 },
    { "catalogKey": "linear", "name": "Linear", "authType": "mcp_oauth", "displayOrder": 2 },
    { "catalogKey": "github", "name": "GitHub", "authType": "mcp_oauth", "displayOrder": 3 },
    { "catalogKey": "context7", "name": "Context7", "authType": "api_key", "displayOrder": 4 },
    { "catalogKey": "miro", "name": "Miro", "authType": "mcp_oauth", "displayOrder": 5 },
    { "catalogKey": "sentry", "name": "Sentry", "authType": "api_key", "displayOrder": 6 },
    { "catalogKey": "granola", "name": "Granola", "authType": "mcp_oauth", "displayOrder": 7 },
    { "catalogKey": "shaders", "name": "Shaders", "authType": "none", "displayOrder": 8 },
    { "catalogKey": "jira", "name": "Jira", "authType": "mcp_oauth", "displayOrder": 9 }
  ]
}
```

### GET /api/v1/me/connectors

- Purpose: list all configured connectors and statuses.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "connectorId": "cnr_01",
      "name": "GitHub",
      "provider": "github",
      "isBuiltIn": true,
      "url": null,
      "transport": "http",
      "authType": "mcp_oauth",
      "status": "connected",
      "autoEnableForNewProjects": true,
      "tools": [
        { "name": "list_prs", "enabled": true },
        { "name": "delete_repo", "enabled": false }
      ],
      "updatedAt": "2026-05-28T09:00:00Z"
    }
  ]
}
```

### POST /api/v1/me/connectors

- Purpose: create built-in or custom connector.
- Auth: required.

Request (custom example)

```json
{
  "name": "Help Center MCP",
  "provider": "custom",
  "url": "https://support.nova-arc/mcp",
  "transport": "http",
  "authType": "none",
  "autoEnableForNewProjects": false
}
```

Response 201

```json
{
  "connectorId": "cnr_02",
  "status": "pending"
}
```

### PATCH /api/v1/me/connectors/:connectorId

- Purpose: edit connector metadata and defaults.
- Auth: required.

Request

```json
{
  "name": "Notion Team",
  "autoEnableForNewProjects": true
}
```

Response 200

```json
{
  "updated": true
}
```

### PATCH /api/v1/me/connectors/:connectorId/tools

- Purpose: enable/disable connector tools globally.
- Auth: required.

Request

```json
{
  "tools": [
    { "name": "read_pages", "enabled": true },
    { "name": "delete_pages", "enabled": false }
  ]
}
```

Response 200

```json
{
  "updated": true
}
```

### POST /api/v1/me/connectors/:connectorId/refresh

- Purpose: refresh connector health and available tools.
- Auth: required.

Response 200

```json
{
  "status": "connected",
  "toolCount": 18
}
```

### DELETE /api/v1/me/connectors/:connectorId

- Purpose: remove connector configuration.
- Auth: required.

Response 204

### PATCH /api/v1/projects/:projectId/connectors/:connectorId

- Purpose: enable/disable connector per project from project context.
- Auth: required; editor+ for project.

Request

```json
{
  "enabled": true
}
```

Response 200

```json
{
  "projectId": "prj_01",
  "connectorId": "cnr_01",
  "enabled": true
}
```

Errors

- 400 invalid_connector_config
- 401 unauthorized
- 403 forbidden
- 409 connector_auth_expired

## Security Requirements

- API keys must be encrypted at rest and never returned in plain text.
- OAuth tokens must be stored server-side only.
- Tool permissions must be enforced server-side, not only UI-side.

## Telemetry

- `settings_connectors_viewed`
- `connector_created`
- `connector_updated`
- `connector_refreshed`
- `connector_deleted`
- `connector_tool_permissions_updated`

## Acceptance Criteria

1. Connector secrets are never exposed in responses.
2. Offline connectors can be refreshed without page reload.
3. Tool toggles persist and apply to subsequent agent runs.
4. Per-project enablement does not change global tool permissions.
5. Built-in connectors render in catalog order and include the required built-in set.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
