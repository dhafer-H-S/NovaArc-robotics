# Personal Settings - Cloud Specification

## Summary

Create the cloud page to show cloud usage and domain management (overview and domains tab).

- Page type: Authenticated app page
- Route: `/settings/cloud`
- API Required: Yes

## Goals

- Show cloud feature availability by plan.
- Provide visibility into usage and domain inventory.
- Support add/remove domain operations for eligible users.

## User Stories

1. As a user, I can view my cloud feature availability.
2. As a user, I can see cloud usage metrics.
3. As a user, I can view and manage connected domains.
4. As a user on restricted plan, I can see clear upgrade path.

## UX Structure

- Tabs: Overview and Your domains.
- Overview cards: Hosting, Database, Analytics capability summary.
- Domain table: domain name, status, ssl state, last check, actions.

## UI States

- Plan locked state with upgrade CTA.
- Domain list loading and empty states.
- Domain verification pending state.
- Error state for DNS/verification failures.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| cloudEnabled | boolean | API |
| planTier | enum | API |
| hostingUsage | object | API |
| analyticsUsage | object | API |
| domains[] | array | API |
| docsUrl | string | static |

## API Contracts

### GET /api/v1/me/cloud/overview

- Purpose: load cloud capabilities and usage summary.
- Auth: required.

Response 200

```json
{
  "cloudEnabled": false,
  "planTier": "free",
  "capabilities": {
    "hosting": false,
    "database": false,
    "analytics": false
  },
  "usage": {
    "hostingRequestsThisMonth": 0,
    "bandwidthGbThisMonth": 0,
    "publishedSites": 0
  }
}
```

### GET /api/v1/me/cloud/domains?cursor=&limit=20

- Purpose: list owned or connected domains.
- Auth: required.

Response 200

```json
{
  "items": [
    {
      "domainId": "dom_01",
      "hostname": "example.com",
      "status": "active",
      "sslStatus": "issued",
      "lastCheckedAt": "2026-05-28T09:00:00Z"
    }
  ],
  "pageInfo": {
    "nextCursor": null
  }
}
```

### POST /api/v1/me/cloud/domains

- Purpose: add/connect domain.
- Auth: required; plan check enforced server-side.

Request

```json
{
  "hostname": "myapp.com",
  "projectId": "prj_01"
}
```

Response 201

```json
{
  "domainId": "dom_02",
  "status": "verification_required",
  "dnsRecords": [
    {
      "type": "CNAME",
      "name": "www",
      "value": "cname.hosting.example.com"
    }
  ]
}
```

### DELETE /api/v1/me/cloud/domains/:domainId

- Purpose: detach or delete domain association.
- Auth: required.

Response 204

### GET /api/v1/me/cloud/domains/:domainId/verification

- Purpose: check verification and ssl status.
- Auth: required.

Response 200

```json
{
  "domainId": "dom_02",
  "status": "active",
  "sslStatus": "issued",
  "verifiedAt": "2026-05-28T10:00:00Z"
}
```

Errors

- 402 cloud_feature_requires_upgrade
- 409 domain_already_in_use
- 422 invalid_hostname

## Authorization Rules

- Domain actions are user/workspace scoped and require ownership.
- Domain verification checks should not expose other account data.

## Telemetry

- `settings_cloud_viewed`
- `cloud_upgrade_clicked`
- `domain_add_started`
- `domain_add_failed`
- `domain_removed`

## Acceptance Criteria

1. Locked plans show capabilities and upgrade CTA without broken controls.
2. Domain workflows provide clear DNS instructions.
3. Verification polling can recover from transient DNS delays.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
