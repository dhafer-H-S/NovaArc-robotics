# Home Dashboard Page Specification

## Summary

Create the authenticated home dashboard shown after login, including the prompt composer hero, quick-start actions, and recently viewed projects.

- Page type: Authenticated app page
- Route: `/` (primary), `/home` (alias)
- API Required: Yes

## Goals

- Provide a clear launch point for new project creation.
- Surface recently viewed work to reduce navigation friction.
- Keep entry actions aligned with the NovaArc workflow: prompt, Plan mode, import/start shortcuts.

## User Stories

1. As a user, I can start a new project from the hero composer.
2. As a user, I can switch creation mode (Standard, Design System, Plan) before submitting.
3. As a user, I can start from quick options (Figma, GitHub, Team template).
4. As a user, I can open recently viewed projects from the same page.
5. As a user, I can navigate to Home, Projects, Starred, Recently viewed, Shared with you, and Docs and Help center from the sidebar.

## UX Structure

- Left app sidebar:
  - Account/workspace selector with plan badge.
  - Navigation items: Home, Projects, Starred, Recently viewed, Shared with you, Docs and Help center.
  - Footer social links area.
- Main hero:
  - Top marketing nav links: Community, Enterprise, Resources, Careers, Pricing.
  - Title and subtitle.
  - Prompt composer with:
    - prompt input
    - add/attach action
    - mode selector (Standard)
    - Design System selector
    - Plan toggle
    - primary `Build now` action
  - Quick-start pills: Figma, GitHub, Team template.
- Recently viewed section:
  - heading and `View all` action.
  - project cards with preview and metadata.

## UI States

- Loading state for dashboard payload.
- Empty recent projects state with hidden section or empty hint.
- Composer validation state when input is empty.
- Error state for dashboard payload failures with retry.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| userDisplayName | string | API |
| activeWorkspace | object | API |
| planTier | enum(free,pro,teams,enterprise) | API |
| composerDefaults | object | API |
| quickStartItems[] | array | API/static |
| recentlyViewedProjects[] | array | API |
| topNavLinks[] | array | static/API |

## API Contracts

### GET /api/v1/home/dashboard

- Purpose: load all home dashboard data in one payload.
- Auth: required.

Response 200

```json
{
  "user": {
    "id": "usr_01",
    "displayName": "Nova User"
  },
  "workspace": {
    "id": "ws_personal",
    "name": "Nova User",
    "planTier": "free"
  },
  "composerDefaults": {
    "mode": "standard",
    "useDesignSystem": false,
    "planMode": false,
    "placeholder": "Let's build a dashboard to track KPI"
  },
  "quickStartItems": [
    { "id": "figma", "label": "Figma", "enabled": true },
    { "id": "github", "label": "GitHub", "enabled": true },
    { "id": "team-template", "label": "Team template", "enabled": true }
  ],
  "recentlyViewedProjects": [
    {
      "projectId": "prj_01",
      "title": "Interactive Proposal App",
      "lastViewedAt": "2026-05-28T09:20:00Z",
      "previewImageUrl": "https://cdn.example.com/p/prj_01.png"
    }
  ]
}
```

### POST /api/v1/home/compose/start

- Purpose: create/open project from home composer submission.
- Auth: required.

Request

```json
{
  "prompt": "Build a dashboard to track KPI",
  "mode": "standard",
  "designSystemId": null,
  "planMode": false
}
```

Response 201

```json
{
  "projectId": "prj_99",
  "redirectTo": "/chat/prj_99"
}
```

### POST /api/v1/home/quick-start

- Purpose: start quick flows from home pills.
- Auth: required.

Request

```json
{
  "source": "github"
}
```

Response 200

```json
{
  "redirectTo": "/projects/import/github"
}
```

Errors

- 400 invalid_mode
- 401 unauthorized
- 429 rate_limited

## Authorization Rules

- Home dashboard is available to authenticated users only.
- Quick-start actions must verify workspace-level permissions.

## Telemetry

- `home_dashboard_viewed`
- `home_compose_submitted`
- `home_mode_changed`
- `home_quick_start_clicked`
- `home_recent_project_opened`

## Acceptance Criteria

1. Home page loads in one dashboard request plus lazy image fetches.
2. Composer creates a new project and redirects correctly.
3. Quick-start actions route users into matching import/create flows.
4. Sidebar navigation items are present and active state is accurate.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
