# Personal Settings - Subscription and Tokens Specification

## Summary

Create the subscription and token management page for usage visibility, plan changes, and billing portal access.

- Page type: Authenticated app page
- Route: `/settings/subscription-tokens`
- API Required: Yes

## Goals

- Show current token usage and renewal timing clearly.
- Support upgrade/downgrade/reload flows with safe redirects to billing provider when required.
- Reduce billing confusion from plan transition states.

## User Stories

1. As a user, I can view current token balance and refill date.
2. As a user, I can compare plan options and start upgrade.
3. As a user, I can schedule downgrade/cancel subscription.
4. As a user, I can open billing portal for payment methods and invoices.
5. As an eligible user, I can buy token reload packs.

## UX Structure

- Usage summary card: token balance, monthly quota, daily cap status.
- Plan cards: free/pro/teams with pricing toggle monthly/yearly.
- Actions: upgrade, create team, reload tokens, billing details.

## UI States

- Loading usage and plans independently.
- Pending downgrade badge if scheduled.
- Billing provider unavailable error panel.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| planTier | enum(free,pro,teams,enterprise) | API |
| billingCycle | enum(monthly,yearly) | API |
| monthlyTokenQuota | number | API |
| tokensRemaining | number | API |
| dailyLimit | number/null | API |
| nextRefillAt | datetime | API |
| rolloverTokens | number | API |
| downgradeScheduledAt | datetime/null | API |
| canReloadTokens | boolean | API |

## API Contracts

### GET /api/v1/me/subscription

- Purpose: load plan and billing state.
- Auth: required.

Response 200

```json
{
  "planTier": "free",
  "billingCycle": "monthly",
  "status": "active",
  "downgradeScheduledAt": null,
  "nextRefillAt": "2026-06-01T00:00:00Z",
  "canReloadTokens": false
}
```

### GET /api/v1/me/tokens/usage

- Purpose: load token usage metrics.
- Auth: required.

Response 200

```json
{
  "monthlyTokenQuota": 1000000,
  "tokensUsed": 191000,
  "tokensRemaining": 809000,
  "rolloverTokens": 0,
  "dailyLimit": 300000,
  "dailyUsed": 120000
}
```

### GET /api/v1/billing/plans?currency=USD

- Purpose: fetch available plans and prices shown in UI.
- Auth: optional for catalog, recommended required in settings page.

Response 200

```json
{
  "plans": [
    {
      "planId": "pro_10m_monthly",
      "tier": "pro",
      "price": 25,
      "currency": "USD",
      "tokens": 10000000,
      "billingCycle": "monthly"
    }
  ]
}
```

### POST /api/v1/me/subscription/checkout

- Purpose: create checkout session for upgrade or plan change.
- Auth: required.

Request

```json
{
  "planId": "pro_10m_monthly",
  "promoCode": null
}
```

Response 200

```json
{
  "checkoutUrl": "https://billing.example.com/checkout/session_123"
}
```

### POST /api/v1/me/subscription/downgrade

- Purpose: schedule downgrade/cancellation at renewal boundary.
- Auth: required.

Request

```json
{
  "targetPlanId": "free"
}
```

Response 200

```json
{
  "scheduled": true,
  "effectiveAt": "2026-06-15T00:00:00Z"
}
```

### GET /api/v1/me/subscription/billing-portal

- Purpose: generate redirect URL for payment method/invoices.
- Auth: required.

Response 200

```json
{
  "portalUrl": "https://billing.example.com/portal/session_abc"
}
```

### POST /api/v1/me/tokens/reload

- Purpose: purchase extra token pack (eligible plans only).
- Auth: required.

Request

```json
{
  "packId": "reload_10m"
}
```

Response 200

```json
{
  "checkoutUrl": "https://billing.example.com/checkout/reload_456"
}
```

Errors

- 400 invalid_plan_selection
- 403 not_eligible_for_reload
- 409 downgrade_locked_due_to_recent_upgrade

## Authorization Rules

- Page is user-scoped only.
- Team-level billing actions must be restricted to team billing admins.

## Telemetry

- `settings_subscription_viewed`
- `subscription_checkout_started`
- `subscription_downgrade_scheduled`
- `billing_portal_opened`
- `token_reload_started`

## Acceptance Criteria

1. Token values match backend source-of-truth within one refresh cycle.
2. Upgrade/downgrade flows show clear effective date messaging.
3. Billing portal link expires and cannot be reused after timeout.

## API Ownership Note

Backend/API implementation is required for this page before frontend release. Some actions intentionally redirect to external billing provider flows.
