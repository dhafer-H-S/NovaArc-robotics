# Personal Settings - Add-on Features Specification

## Summary

Create the add-on features page to manage optional high-cost capabilities such as dynamic reasoning and image generation.

- Page type: Authenticated app page
- Route: `/settings/add-ons`
- API Required: Yes

## Goals

- Let users control expensive capabilities intentionally.
- Enforce plan and policy gating for paid-only add-ons.
- Provide usage impact transparency.

## User Stories

1. As a user, I can view which add-ons are available for my plan.
2. As an eligible user, I can enable/disable dynamic reasoning.
3. As an eligible user, I can enable/disable image generation.
4. As an ineligible user, I can see why a feature is locked and how to upgrade.

## UX Structure

- Notice banner for plan-gated availability.
- Setting rows with description and token impact hint.
- Toggle controls disabled when unavailable.

## UI States

- Loading settings and entitlement data.
- Locked state with upgrade CTA.
- Toggle update in-progress state.
- Policy-blocked state if admin disables feature.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| dynamicReasoningEnabled | boolean | API |
| imageGenerationEnabled | boolean | API |
| dynamicReasoningAvailable | boolean | API |
| imageGenerationAvailable | boolean | API |
| lockReason | string/null | API |
| updatedAt | datetime | API |

## API Contracts

### GET /api/v1/me/settings/add-ons

- Purpose: load add-on states and eligibility.
- Auth: required.

Response 200

```json
{
  "dynamicReasoning": {
    "enabled": false,
    "available": false,
    "lockReason": "paid_plan_required"
  },
  "imageGeneration": {
    "enabled": false,
    "available": false,
    "lockReason": "paid_plan_required"
  },
  "updatedAt": "2026-05-28T09:50:00Z"
}
```

### PATCH /api/v1/me/settings/add-ons

- Purpose: update add-on toggle states.
- Auth: required.

Request

```json
{
  "dynamicReasoning": true,
  "imageGeneration": false
}
```

Response 200

```json
{
  "updated": true,
  "settings": {
    "dynamicReasoning": true,
    "imageGeneration": false,
    "updatedAt": "2026-05-28T10:00:00Z"
  }
}
```

### GET /api/v1/me/features/entitlements

- Purpose: central plan/policy entitlements for feature gating.
- Auth: required.

Response 200

```json
{
  "planTier": "free",
  "entitlements": {
    "dynamicReasoning": false,
    "imageGeneration": false
  },
  "policyLocks": {
    "dynamicReasoning": null,
    "imageGeneration": null
  }
}
```

Errors

- 402 feature_requires_paid_plan
- 403 feature_disabled_by_policy
- 422 invalid_toggle_request

## Authorization Rules

- Personal toggle changes apply only to current user.
- If org policy exists, policy override wins over user preference.

## Telemetry

- `settings_addons_viewed`
- `addon_toggle_changed`
- `addon_toggle_blocked`
- `addon_upgrade_clicked`

## Acceptance Criteria

1. Locked add-ons never turn on client-side when entitlement is false.
2. Toggle changes are reflected in new chat sessions.
3. Clear explanation appears when a feature is blocked by plan or policy.

## API Ownership Note

Backend/API implementation is required for this page before frontend release.
