# Help Center Hub Page Specification

## Summary

Create an in-product help hub that links to support documentation, common actions, and support contact paths.

- Page type: Authenticated app page
- Route: `/help`
- API Required: Phase-based (No in phase 1, Yes in phase 2)

## Goals

- Keep users inside the product for common troubleshooting paths.
- Reduce friction between product and support docs.
- Add searchable help experience in a later phase.

## User Stories

1. As a user, I can open curated help topics from inside the app.
2. As a user, I can jump to account, billing, tokens, projects, and connectors docs.
3. As a paid user, I can find support contact details quickly.
4. As a user, I can search docs inside app (phase 2).

## UX Structure

- Header: "Help Center" and quick support links.
- Section cards: Getting started, Projects, Account & Billing, Connectors, Troubleshooting.
- Featured links list from support docs.
- Optional search panel (phase 2).

## UI States

- Phase 1 loading: local static card skeleton.
- Phase 2 loading: search result skeleton.
- Empty search state with suggested categories.
- Error state if remote help index unavailable.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| title | string | static or API |
| description | string | static or API |
| url | string | static or API |
| category | string | static or API |
| tags | string[] | API (phase 2) |
| popularityScore | number | API (phase 2) |

## API Requirement Decision

### Phase 1 (launch quickly)

- API required: No.
- Implementation: static curated links to external docs (`support.nova-arc`) and product pages.

### Phase 2 (search and analytics)

- API required: Yes.
- Implementation: index/proxy endpoint for searchable in-app docs.

## Phase 2 API Contracts

### GET /api/v1/help/categories

- Purpose: list help categories and counts.
- Auth: optional (public-safe).

Response 200

```json
{
  "items": [
    {
      "id": "account-subscription",
      "title": "Account and subscriptions",
      "count": 12
    }
  ]
}
```

### GET /api/v1/help/search?q=&category=&limit=10&cursor=

- Purpose: search indexed help content.
- Auth: optional.

Response 200

```json
{
  "items": [
    {
      "id": "doc_tokens",
      "title": "Tokens",
      "snippet": "Understand tokens, buy more, and token FAQs.",
      "url": "https://support.nova-arc/account-and-subscription/tokens",
      "category": "account-subscription",
      "updatedAt": "2026-05-20T00:00:00Z"
    }
  ],
  "pageInfo": {
    "nextCursor": null
  }
}
```

### POST /api/v1/help/feedback

- Purpose: collect doc helpfulness feedback from in-app hub.
- Auth: optional but recommended.

Request

```json
{
  "docId": "doc_tokens",
  "helpful": true,
  "comment": "Clear explanation"
}
```

Response 201

```json
{
  "saved": true
}
```

## Authorization Rules

- Phase 1 links can be public-safe.
- Feedback endpoint should rate-limit anonymous calls.

## Telemetry

- `help_hub_viewed`
- `help_link_clicked`
- `help_search_performed`
- `help_feedback_submitted`

## Acceptance Criteria

1. Phase 1 launches without backend dependencies.
2. Top support categories are accessible in one click.
3. Phase 2 search returns relevant docs with pagination.
4. External links open safely in new tab with rel security attributes.

## API Ownership Note

API is optional for phase 1 and required for phase 2 search/feedback capabilities.
