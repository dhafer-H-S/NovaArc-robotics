# Personal Settings - Knowledge Specification

## Summary

Create the knowledge page for global instructions that apply across all projects.

- Page type: Authenticated app page
- Route: `/settings/knowledge`
- API Required: Yes

## Goals

- Let users define stable global instructions once instead of repeating in prompts.
- Version and audit instruction updates to improve trust and rollback capability.

## User Stories

1. As a user, I can view my current global instructions.
2. As a user, I can edit and save global instructions.
3. As a user, I can restore previous instruction versions.
4. As a user, I can browse example instruction patterns.

## UX Structure

- Main editor panel for global instruction text.
- Primary `Save prompt` button and last saved timestamp.
- Optional version history drawer.
- `Browse examples of instructions` helper link above editor.

## UI States

- Loading editor content.
- Unsaved changes indicator.
- `Save prompt` button disabled when no unsaved changes exist.
- Save in progress and success states.
- Version conflict warning if concurrent edits occur.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| instructionText | string | API |
| version | integer | API |
| updatedAt | datetime | API |
| updatedBy | string | API |
| examples[] | array | API/static |

## API Contracts

### GET /api/v1/me/knowledge

- Purpose: load current global instructions.
- Auth: required.

Response 200

```json
{
  "instructionText": "I am a backend developer...",
  "version": 12,
  "updatedAt": "2026-05-28T09:40:00Z",
  "updatedBy": "usr_01"
}
```

### PUT /api/v1/me/knowledge

- Purpose: replace global instruction text.
- Auth: required; CSRF protected.

Request

```json
{
  "instructionText": "I work mostly in TypeScript. Prefer functional patterns.",
  "baseVersion": 12
}
```

Response 200

```json
{
  "saved": true,
  "version": 13,
  "updatedAt": "2026-05-28T09:45:00Z"
}
```

Errors

- 409 version_conflict
- 422 instruction_too_large
- 400 invalid_content

### GET /api/v1/me/knowledge/versions?limit=20&cursor=

- Purpose: browse previous saved versions.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "version": 12,
      "updatedAt": "2026-05-28T09:40:00Z",
      "updatedBy": "usr_01"
    }
  ],
  "nextCursor": null
}
```

### POST /api/v1/me/knowledge/restore

- Purpose: restore a previous version.
- Auth: required.

Request

```json
{
  "version": 11
}
```

Response 200

```json
{
  "restored": true,
  "version": 14
}
```

## Authorization Rules

- Knowledge data is private to the user account.
- Team/shared project collaborators cannot read personal global knowledge.

## Telemetry

- `settings_knowledge_viewed`
- `knowledge_save_started`
- `knowledge_save_succeeded`
- `knowledge_save_failed`
- `knowledge_restored`

## Acceptance Criteria

1. Save operation is conflict-safe using version checks.
2. Character limit is enforced with clear message before request submit.
3. Restored version becomes active immediately for new conversations.
4. `Save prompt` button is enabled only when editor content is dirty.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
