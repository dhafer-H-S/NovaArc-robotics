# Personal Settings - General Specification

## Summary

Create the general settings page for appearance and day-to-day behavior preferences.

- Page type: Authenticated app page
- Route: `/settings/general`
- API Required: Yes

## Goals

- Let users personalize the product experience without editing project settings.
- Ensure settings persist across devices.

## User Stories

1. As a user, I can set theme (light, dark, system).
2. As a user, I can toggle token usage visibility in chat.
3. As a user, I can toggle sound notifications.
4. As a user, I can set default model/agent for new projects.
5. As a user, I can toggle editor line wrapping.
6. As a user, I can toggle open-source design system visibility.

## UX Structure

- Setting groups: Appearance and notifications, Chat, Code, Design systems.
- Each setting row includes title, description, and control (select/toggle).
- Save behavior: auto-save per change with optimistic UI.
- `Default model` selector applies only to new projects and does not override existing project model state.

## UI States

- Loading settings placeholders.
- Save in progress indicator per control.
- Save error rollback with retry.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| theme | enum(light,dark,system) | API |
| showTokenUsageInChat | boolean | API |
| soundNotification | boolean | API |
| defaultModel | string | API |
| editorLineWrapping | boolean | API |
| showOpenSourceDesignSystems | boolean | API |
| updatedAt | datetime | API |

## API Contracts

### GET /api/v1/me/settings/general

- Purpose: load current general settings.
- Auth: required.

Response 200

```json
{
  "theme": "dark",
  "showTokenUsageInChat": false,
  "soundNotification": true,
  "defaultModel": "standard",
  "editorLineWrapping": true,
  "showOpenSourceDesignSystems": true,
  "updatedAt": "2026-05-28T10:10:00Z"
}
```

### PATCH /api/v1/me/settings/general

- Purpose: update one or more settings.
- Auth: required; CSRF protected.

Request

```json
{
  "theme": "system",
  "soundNotification": false
}
```

Response 200

```json
{
  "updated": true,
  "settings": {
    "theme": "system",
    "soundNotification": false,
    "updatedAt": "2026-05-28T10:12:00Z"
  }
}
```

Errors

- 400 invalid_setting_value
- 401 unauthorized
- 422 validation_error

## Authorization Rules

- Users can only read/write own personal settings.

## Telemetry

- `settings_general_viewed`
- `settings_general_changed`
- `settings_general_change_failed`

## Acceptance Criteria

1. All toggles persist after refresh and new session login.
2. Theme applies globally within 100ms after save confirmation.
3. Invalid model keys are rejected server-side.
4. Changing `Default model` affects only newly created projects.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
