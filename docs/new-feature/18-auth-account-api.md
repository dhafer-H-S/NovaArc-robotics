# Auth and Account API Specification

## Summary

Define the authentication, session, and account APIs required to support user profile and personal settings pages.

- Scope: Backend functionality spec
- API Required: Yes
- Primary consumers: 01-user-profile, 08-settings-general, 09-settings-subscription-tokens, 12-settings-knowledge, 14-settings-add-on-features

## Objectives

- Introduce secure user identity in a currently anonymous app.
- Provide stable session model for all protected routes.
- Support account/profile read and update operations.
- Allow compatibility with external account providers when needed.

## Auth Strategy

### Recommended phase 1 approach

- Identity source: external provider (GitHub, Google) via OAuth/OIDC.
- Local user record in NovaArc DB with stable internal `userId`.
- Session transport: httpOnly secure cookie (`na_session`) + rotating refresh token.

### Session controls

- Cookie flags: `Secure`, `HttpOnly`, `SameSite=Lax`.
- Session TTL: 12 hours idle, 30 days max lifetime.
- Refresh token rotation on every refresh.
- Device/session list endpoint for security management (phase 2).

## Endpoint Contracts

### POST /api/v1/auth/login

- Purpose: password or provider-token login exchange.
- Auth: none.

Request (provider token example)

```json
{
  "provider": "github",
  "providerToken": "token_value"
}
```

Response 200

```json
{
  "user": {
    "id": "usr_01",
    "email": "user@example.com",
    "displayName": "Nova User"
  },
  "session": {
    "expiresAt": "2026-05-29T10:00:00Z"
  }
}
```

Errors

- 400 invalid_credentials
- 403 account_disabled

### POST /api/v1/auth/logout

- Purpose: revoke current session.
- Auth: required.

Response 204

### POST /api/v1/auth/refresh

- Purpose: rotate refresh token and renew session.
- Auth: refresh cookie required.

Response 200

```json
{
  "expiresAt": "2026-05-29T12:00:00Z"
}
```

### GET /api/v1/auth/me

- Purpose: return current authenticated identity for app bootstrapping.
- Auth: required.

Response 200

```json
{
  "id": "usr_01",
  "email": "user@example.com",
  "displayName": "Nova User",
  "avatarUrl": "https://cdn.example.com/avatar/usr_01.png",
  "planTier": "free"
}
```

### GET /api/v1/me/profile

- Purpose: return full profile model.
- Auth: required.

Response 200

```json
{
  "id": "usr_01",
  "email": "user@example.com",
  "username": "nova-user",
  "displayName": "Nova User",
  "bio": "Building with NovaArc",
  "avatarUrl": "https://cdn.example.com/avatar/usr_01.png",
  "locale": "en-US",
  "timezone": "America/New_York",
  "planTier": "free",
  "createdAt": "2026-05-20T10:30:00Z",
  "lastActiveAt": "2026-05-28T08:12:11Z"
}
```

### PATCH /api/v1/me/profile

- Purpose: update profile fields.
- Auth: required.

Request

```json
{
  "displayName": "Nova User",
  "bio": "Building with NovaArc",
  "locale": "en-US",
  "timezone": "America/New_York"
}
```

Response 200

```json
{
  "updated": true,
  "updatedAt": "2026-05-28T09:30:00Z"
}
```

### POST /api/v1/me/avatar

- Purpose: avatar upload.
- Auth: required.
- Content-Type: multipart/form-data

Response 201

```json
{
  "avatarUrl": "https://cdn.example.com/avatar/usr_01.png"
}
```

### GET /api/v1/me/activity

- Purpose: account-level activity feed.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "id": "evt_01",
      "type": "login",
      "createdAt": "2026-05-28T08:00:00Z",
      "ip": "203.0.113.10"
    }
  ]
}
```

### POST /api/v1/me/account/delete-intent

- Purpose: initiate account deletion flow.
- Auth: required.

Response 200

```json
{
  "requiresExternalPortal": true,
  "redirectUrl": "https://nova-arc/settings/profile"
}
```

## Validation Rules

- Email format validation server-side.
- Bio length max 280 chars.
- Avatar max size 2MB.
- Locale/timezone validated against allowlist.

## Error Model

All errors follow a normalized shape:

```json
{
  "error": {
    "code": "validation_error",
    "message": "displayName is required",
    "requestId": "req_01"
  }
}
```

## Security Controls

- CSRF protection for all mutating endpoints.
- Rate limit login and refresh endpoints.
- Session invalidation on password/provider unlink events.
- Audit log for profile/account mutations.

## Rollout Plan

1. Add `GET /api/v1/auth/me` and session middleware.
2. Add profile read/update endpoints.
3. Add avatar upload and activity feed.
4. Add account deletion handoff and session management enhancements.

## API Ownership Note

This API set is mandatory for protected app pages. If account deletion remains external, endpoint must expose explicit redirect handoff.
