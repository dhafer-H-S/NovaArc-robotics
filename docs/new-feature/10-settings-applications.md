# Personal Settings - Applications Specification

## Summary

Create the applications page to manage external app integrations (Supabase, Netlify, Figma, GitHub).

- Page type: Authenticated app page
- Route: `/settings/applications`
- API Required: Yes

## Goals

- Make integration connection state visible and actionable.
- Provide safe connect/disconnect flows per provider.
- Clarify when identity/account management is handled externally.

## User Stories

1. As a user, I can view connection status for each provider.
2. As a user, I can start provider connect flow.
3. As a user, I can disconnect provider access.
4. As a user, I can see provider-specific help links and scopes.
5. As a user, when GitHub is already connected, I can follow provider revoke instructions instead of seeing a connect button.

## UX Structure

- Integration cards grouped by provider.
- Card fields: provider logo, description, status, last connected at, action button.
- GitHub connected state shows provider revoke instructions link in card body.
- Footer includes external account-management link: `Manage how you log in`.

## UI States

- Loading provider cards.
- Connected status with metadata.
- Error status with reconnect CTA.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| provider | enum(supabase,netlify,figma,github) | API |
| status | enum(connected,disconnected,error,pending) | API |
| connectedAt | datetime/null | API |
| accountLabel | string/null | API |
| scopes | string[] | API |
| helpUrl | string | static/API |
| managementUrl | string/null | API |
| revokeUrl | string/null | API |
| canConnect | boolean | API |
| statusDetail | string/null | API |

## API Contracts

### GET /api/v1/me/app-integrations

- Purpose: list integration status for all providers.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "provider": "github",
      "status": "connected",
      "connectedAt": "2026-05-26T15:00:00Z",
      "accountLabel": "nova-user",
      "scopes": ["repo", "read:org"],
      "helpUrl": "https://support.nova-arc/integrations/git",
      "managementUrl": "https://nova-arc/settings/apps",
      "revokeUrl": "https://github.com/settings/apps/authorizations",
      "canConnect": false,
      "statusDetail": "Connected via GitHub authorization"
    }
  ]
}
```

### POST /api/v1/me/app-integrations/:provider/connect

- Purpose: create OAuth/connect intent and redirect URL.
- Auth: required.

Response 200

```json
{
  "provider": "github",
  "redirectUrl": "https://github.com/login/oauth/authorize?...",
  "state": "st_123"
}
```

### GET /api/v1/me/app-integrations/:provider/callback

- Purpose: OAuth callback handler (server route).
- Auth: session required + oauth state validation.

Response 302

- Redirects to `/settings/applications?provider=github&status=connected`

### DELETE /api/v1/me/app-integrations/:provider

- Purpose: disconnect provider token/association.
- Auth: required.

Response 204

### GET /api/v1/me/app-integrations/:provider/status

- Purpose: poll connection status while callback completes.
- Auth: required.

Response 200

```json
{
  "provider": "github",
  "status": "connected"
}
```

### GET /api/v1/me/app-integrations/:provider/revoke-info

- Purpose: return provider-specific revoke guidance for connected integrations.
- Auth: required.

Response 200

```json
{
  "provider": "github",
  "revokeUrl": "https://github.com/settings/apps/authorizations",
  "instructions": "Open GitHub authorizations and revoke NovaArc."
}
```

Errors

- 400 unsupported_provider
- 401 unauthorized
- 409 integration_disconnect_blocked

## Authorization Rules

- User can manage only their personal integration links in this page.
- Team/org-level integrations are out of scope for this page.

## Telemetry

- `settings_applications_viewed`
- `integration_connect_started`
- `integration_connect_succeeded`
- `integration_connect_failed`
- `integration_disconnected`

## Acceptance Criteria

1. Provider states are accurate after browser refresh.
2. OAuth callback validates state and origin server-side.
3. Disconnect removes stored tokens and revokes access metadata.
4. GitHub connected card shows revoke instructions and does not show `Connect` CTA.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
