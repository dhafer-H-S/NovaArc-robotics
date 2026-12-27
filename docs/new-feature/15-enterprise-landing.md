# Enterprise Landing Page Specification

## Summary

Create a high-conversion enterprise landing page with trust messaging, feature sections, testimonials, and lead capture CTA.

- Page type: Public marketing page
- Route: `/enterprise`
- API Required: Yes (content + lead capture)

## Goals

- Convert enterprise visitors into qualified demo leads.
- Clearly communicate enterprise differentiators (security, support, deployment).
- Provide proof through customer logos and testimonials.

## Page Sections

1. Top navigation (Community, Enterprise, Resources, Careers, Pricing)
2. Hero video section with scheduler CTA
3. Social proof logos
4. Design system section
5. Enterprise feature tabs (security/support/deployment)
6. Customer story and metrics
7. Priority support highlights
8. Final CTA form
9. Footer links

## User Stories

1. As a visitor, I can understand enterprise value quickly.
2. As a visitor, I can request a demo with email and context.
3. As a visitor, I can choose a rep in the `Schedule a 1:1` flow before submitting.
4. As a visitor, I can navigate to pricing/support/careers from footer.

## UX and Content Requirements

- Sticky top nav with enterprise links and right-side utility actions.
- Primary CTA button and inline lead form in hero and footer.
- Hero scheduler form includes rep selector, work email input, and submit action.
- Trusted logos and measurable outcomes section.
- Accessible section anchors for long-page navigation.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| topNavLinks[] | array | API/static |
| heroContent | object | API |
| salesReps[] | array | API |
| sections[] | array | API |
| testimonials[] | array | API |
| metrics[] | array | API |
| footerLinks[] | array | API/static |

## API Contracts

### GET /api/v1/marketing/enterprise/content

- Purpose: fetch enterprise page content blocks from CMS source.
- Auth: none.

Response 200

```json
{
  "hero": {
    "title": "Prototype to Production",
    "subtitle": "Join leading companies transforming development workflows.",
    "videoUrl": "https://cdn.example.com/enterprise-hero.mp4"
  },
  "sections": [
    {
      "id": "design-system",
      "title": "Your design system, production-ready.",
      "body": "Turn your repos, packages, and docs into an agent-ready system."
    }
  ],
  "testimonials": [
    {
      "quote": "Test it before you judge...",
      "author": "Julien Menard",
      "role": "CTO"
    }
  ],
  "updatedAt": "2026-05-28T08:00:00Z"
}
```

### POST /api/v1/marketing/leads/enterprise-demo

- Purpose: submit enterprise lead form.
- Auth: none.
- Abuse controls: captcha token + rate limiting + honeypot field.

Request

```json
{
  "email": "buyer@company.com",
  "repId": "rep_mason",
  "company": "Example Inc",
  "teamSize": "200",
  "message": "Need SSO and private deployment",
  "sourcePage": "/enterprise",
  "captchaToken": "token_value"
}
```

Response 201

```json
{
  "leadId": "lead_01",
  "status": "received"
}
```

Errors

- 400 invalid_payload
- 429 rate_limited
- 503 lead_service_unavailable

### GET /api/v1/marketing/enterprise/reps

- Purpose: fetch available reps for `Schedule a 1:1` selector.
- Auth: none.

Response 200

```json
{
  "items": [
    { "repId": "rep_mason", "name": "Mason" },
    { "repId": "rep_joe", "name": "Joe" },
    { "repId": "rep_angelo", "name": "Angelo" }
  ]
}
```

### GET /api/v1/marketing/enterprise/metrics

- Purpose: fetch metrics cards and outcome stats.
- Auth: none.

Response 200

```json
{
  "items": [
    { "label": "Time to launch", "value": "3.5mo" },
    { "label": "Primary architect", "value": "1" },
    { "label": "Countries", "value": "50" }
  ]
}
```

## Telemetry

- `enterprise_page_viewed`
- `enterprise_cta_clicked`
- `enterprise_rep_selected`
- `enterprise_lead_submitted`
- `enterprise_section_viewed`

## SEO and Performance Requirements

- Server-rendered metadata and OpenGraph tags.
- LCP target under 2.5s on median desktop.
- Lazy load secondary media below the fold.

## Acceptance Criteria

1. Hero CTA and footer CTA both submit valid lead payloads.
2. Submission success and error states are fully localized and accessible.
3. Content can be updated without frontend code changes.
4. `Schedule a 1:1` form requires valid rep selection and email before submit.

## API Ownership Note

API is required for dynamic content and lead capture. If CMS is not ready, phase 1 can ship with static content but lead submit API remains mandatory.
