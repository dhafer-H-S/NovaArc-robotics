# Careers Page Specification

## Summary

Create a public careers page with company values, team highlights, perks, and open positions feed.

- Page type: Public marketing page
- Route: `/careers`
- API Required: Yes

## Goals

- Communicate company culture and attract qualified candidates.
- Keep job listings fresh from ATS source.
- Drive outbound applications through consistent role cards.

## Page Sections

1. Hero and culture statement
2. Values grid
3. Team snapshot section and `Life at NovaArc` media
4. Perks and benefits
5. Open positions board grouped by department
6. Footer links

## User Stories

1. As a visitor, I can learn company values and culture.
2. As a visitor, I can browse open positions by department.
3. As a visitor, I can click through to apply for a role.

## UX Structure

- Values displayed as a five-card grid.
- Team section supports dense headshot grid with role labels.
- Open positions board groups role rows by department.
- Each role row includes location and `Read more` action.

## UI States

- Loading open positions state (`Loading open positions...`).
- Empty department state when no roles are available.
- ATS error fallback with retry action.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| values[] | array | API/static |
| teamMembers[] | array | API/cms |
| perks[] | array | API/static |
| jobs[] | array | API (ATS proxy) |
| departments[] | array | API |
| socialLinks | object | API/static |

## API Contracts

### GET /api/v1/marketing/careers/content

- Purpose: fetch values, perks, and team section data.
- Auth: none.

Response 200

```json
{
  "hero": {
    "title": "Reimagine how software is built",
    "subtitle": "Join us to change how software gets built"
  },
  "values": [
    { "id": "own-it", "title": "Own it", "body": "Take responsibility and follow through." }
  ],
  "perks": [
    { "id": "health", "title": "Health, dental, and vision", "region": "global" }
  ],
  "updatedAt": "2026-05-28T08:00:00Z"
}
```

### GET /api/v1/marketing/careers/jobs?department=&location=&cursor=&limit=50

- Purpose: list current open roles from ATS integration.
- Auth: none.

Response 200

```json
{
  "items": [
    {
      "jobId": "job_01",
      "title": "Senior Applied AI Engineer",
      "department": "Engineering",
      "location": "Remote",
      "employmentType": "Full-time",
      "applyUrl": "https://jobs.example.com/job_01"
    }
  ],
  "pageInfo": {
    "nextCursor": null
  }
}
```

### GET /api/v1/marketing/careers/departments

- Purpose: fetch department list and ordering for positions board.
- Auth: none.

Response 200

```json
{
  "items": [
    { "id": "customer-experience", "label": "Customer Experience", "displayOrder": 1 },
    { "id": "engineering", "label": "Engineering", "displayOrder": 2 },
    { "id": "marketing", "label": "Marketing", "displayOrder": 3 },
    { "id": "sales", "label": "Sales", "displayOrder": 4 }
  ]
}
```

### POST /api/v1/marketing/careers/interest

- Purpose: optional "join talent network" lead capture.
- Auth: none.

Request

```json
{
  "email": "candidate@example.com",
  "areas": ["Engineering", "Design"],
  "sourcePage": "/careers"
}
```

Response 201

```json
{
  "saved": true,
  "interestId": "int_01"
}
```

Errors

- 429 rate_limited
- 503 ats_unavailable

## Telemetry

- `careers_page_viewed`
- `careers_department_filter_changed`
- `careers_job_apply_clicked`
- `careers_interest_submitted`

## SEO and Performance Requirements

- Indexable job cards and metadata.
- Job feed graceful fallback if ATS API unavailable.
- Images optimized and lazy-loaded for long team grids.

## Acceptance Criteria

1. Open positions are loaded from API and grouped by department.
2. Apply links are validated and open in safe new tab.
3. Jobs section remains usable if one department feed fails.
4. Open positions board shows role rows with a visible `Read more` action.

## API Ownership Note

API is required for jobs feed freshness and optional talent-network capture.
