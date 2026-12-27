# User Profile Page Specification

## Summary

Create a dedicated profile page where the user can view and update personal account data, avatar, and recent activity.

- Page type: Authenticated app page
- Route: `/profile`
- API Required: Yes

## Goals

- Give users one trusted place to manage account identity data.
- Reduce support load from unclear account ownership and login confusion.
- Prepare for future team/workspace and billing features.

## User Stories

1. As a logged-in user, I can view my profile details.
2. As a logged-in user, I can edit display fields (name, bio, locale, timezone).
3. As a logged-in user, I can upload or replace my avatar.
4. As a logged-in user, I can review recent account activity for security visibility.

## UX Structure

- Header: page title, last updated timestamp.
- Left panel: avatar card with upload/remove actions.
- Right panel: editable profile form.
- Bottom section: recent account activity timeline.

## UI States

- Loading: skeleton for profile card and form.
- Success: toast "Profile updated".
- Validation error: inline error text by field.
- Auth error: redirect to sign-in.
- Server error: non-blocking error banner with retry button.

## Data Requirements

| Field | Type | Editable | Source |
|---|---|---|---|
| id | string | No | API |
| email | string | No (display only) | API |
| username | string | No (phase 1) | API |
| displayName | string | Yes | API |
| bio | string | Yes | API |
| avatarUrl | string | Yes | API |
| locale | string | Yes | API |
| timezone | string | Yes | API |
| planTier | enum | No | API |
| createdAt | datetime | No | API |
| lastActiveAt | datetime | No | API |

## API Contracts

### GET /api/v1/me/profile

- Purpose: Load profile page data.
- Auth: Required session cookie.

Response 200

```json
{
  "id": "usr_01JZ...",
  "email": "user@example.com",
  "username": "nova-user",
  "displayName": "Nova User",
  "bio": "Building full-stack products with NovaArc",
  "avatarUrl": "https://cdn.example.com/avatar/usr_01JZ.png",
  "locale": "en-US",
  "timezone": "America/New_York",
  "planTier": "free",
  "createdAt": "2026-05-20T10:30:00Z",
  "lastActiveAt": "2026-05-28T08:12:11Z"
}
```

Errors

- 401 unauthorized
- 500 internal_error

### PATCH /api/v1/me/profile

- Purpose: Update editable profile fields.
- Auth: Required session cookie + CSRF token.

Request

```json
{
  "displayName": "Nova User",
  "bio": "Building full-stack products with NovaArc",
  "locale": "en-US",
  "timezone": "America/New_York"
}
```

Response 200

```json
{
  "updated": true,
  "profile": {
    "displayName": "Nova User",
    "bio": "Building full-stack products with NovaArc",
    "locale": "en-US",
    "timezone": "America/New_York",
    "updatedAt": "2026-05-28T09:11:10Z"
  }
}
```

Errors

- 400 invalid_payload
- 401 unauthorized
- 422 validation_error

### POST /api/v1/me/avatar

- Purpose: Upload avatar image.
- Auth: Required session cookie.
- Content-Type: `multipart/form-data`

Request fields

- file (required): png, jpg, webp

Response 201

```json
{
  "avatarUrl": "https://cdn.example.com/avatar/usr_01JZ.png"
}
```

Errors

- 400 unsupported_file_type
- 413 payload_too_large
- 401 unauthorized

### GET /api/v1/me/activity?limit=20&cursor=...

- Purpose: Load activity timeline (login, profile edits, security events).
- Auth: Required.

Response 200

```json
{
  "items": [
    {
      "id": "evt_01",
      "type": "profile_updated",
      "description": "Display name changed",
      "createdAt": "2026-05-28T09:11:10Z",
      "ip": "203.0.113.11"
    }
  ],
  "nextCursor": null
}
```

## Authorization Rules

- User can only access own profile (`me`).
- Admin override endpoints are out of scope for this page.

## Telemetry

- `profile_viewed`
- `profile_update_submitted`
- `profile_update_failed`
- `avatar_upload_started`
- `avatar_upload_succeeded`
- `avatar_upload_failed`

## Acceptance Criteria

1. Profile loads in under 1.5s p95 when session is valid.
2. All editable fields validate before request submission.
3. Avatar update reflects across header/session within 5 seconds.
4. Unauthorized users cannot access route.

## API Ownership Note

Backend/API implementation is required for this page before frontend route rollout.
