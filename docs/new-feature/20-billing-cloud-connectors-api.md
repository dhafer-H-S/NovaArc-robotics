# Billing, Cloud, and Connectors API Specification

## Summary

Define cross-domain APIs for billing/tokens, cloud resources, app integrations, connectors, and public marketing data services.

- Scope: Backend functionality spec
- API Required: Yes
- Primary consumers: 07, 09, 10, 11, 13, 14, 15, 16, 17, 22, 23

## Objectives

- Centralize subscription and usage visibility.
- Expose cloud and domain operations in a controlled way.
- Standardize connector and integration lifecycle APIs.
- Support marketing page content and conversion endpoints.

## Domain A: Billing and Token APIs

### GET /api/v1/me/subscription

Returns plan tier, billing cycle, status, and next refill date.

### GET /api/v1/me/tokens/usage

Returns monthly quota, used, remaining, rollover, and daily limit stats.

### GET /api/v1/billing/plans?currency=USD

Returns available plan catalog for pricing and subscription settings pages.

### POST /api/v1/me/subscription/checkout

Creates checkout session for plan upgrades.

### POST /api/v1/me/subscription/downgrade

Schedules downgrade/cancel at renewal boundary.

### GET /api/v1/me/subscription/billing-portal

Returns signed billing portal URL for payment and invoices.

### POST /api/v1/me/tokens/reload

Starts checkout for token reload packs when eligible.

## Domain B: Cloud APIs

### GET /api/v1/me/cloud/overview

Returns cloud feature availability and usage summary.

### GET /api/v1/me/cloud/domains

Lists domains associated with account/workspaces.

### POST /api/v1/me/cloud/domains

Adds/connects domain and returns required DNS records.

### DELETE /api/v1/me/cloud/domains/:domainId

Removes domain association.

### GET /api/v1/me/cloud/domains/:domainId/verification

Returns verification/SSL status for polling.

## Domain C: App Integrations and Connectors APIs

### App integrations

- `GET /api/v1/me/app-integrations`
- `POST /api/v1/me/app-integrations/:provider/connect`
- `DELETE /api/v1/me/app-integrations/:provider`
- `GET /api/v1/me/app-integrations/:provider/status`

### Connectors (MCP)

- `GET /api/v1/me/connectors`
- `POST /api/v1/me/connectors`
- `PATCH /api/v1/me/connectors/:connectorId`
- `PATCH /api/v1/me/connectors/:connectorId/tools`
- `POST /api/v1/me/connectors/:connectorId/refresh`
- `DELETE /api/v1/me/connectors/:connectorId`
- `PATCH /api/v1/projects/:projectId/connectors/:connectorId`

## Domain D: Marketing and Help Content APIs

### Enterprise

- `GET /api/v1/marketing/enterprise/content`
- `GET /api/v1/marketing/enterprise/metrics`
- `POST /api/v1/marketing/leads/enterprise-demo`

### Pricing

- `GET /api/v1/marketing/pricing/plans`
- `GET /api/v1/marketing/pricing/faqs`
- `POST /api/v1/marketing/pricing/checkout`
- `POST /api/v1/marketing/pricing/quote`

### Careers

- `GET /api/v1/marketing/careers/content`
- `GET /api/v1/marketing/careers/jobs`
- `POST /api/v1/marketing/careers/interest`

### Help hub

- `GET /api/v1/help/categories`
- `GET /api/v1/help/search`
- `POST /api/v1/help/feedback`

## Domain E: Shared Sites and App Shell APIs

### Shared sites

- `GET /api/v1/shared-sites`
- `GET /api/v1/shared-sites/:siteId/permissions/me`
- `POST /api/v1/shared-sites/:siteId/leave`
- `POST /api/v1/shared-sites/:siteId/shares`

### App shell navigation

- `GET /api/v1/me/navigation`
- `GET /api/v1/me/workspaces`
- `PATCH /api/v1/me/active-workspace`

## Cross-domain Request/Response Patterns

### Standard success envelope (optional)

```json
{
  "data": {},
  "meta": {
    "requestId": "req_01"
  }
}
```

### Standard error envelope

```json
{
  "error": {
    "code": "rate_limited",
    "message": "Too many requests",
    "requestId": "req_01"
  }
}
```

## Security and Compliance Requirements

- Protect all `/me/*` and project endpoints with session auth.
- Use CSRF protection for mutating endpoints.
- Encrypt stored provider tokens and API keys.
- Require captcha/honeypot/rate-limit for public lead endpoints.
- Log audit events for billing changes, domain changes, and connector changes.

## External Provider Dependencies

- Billing provider (checkout/portal, invoices, payment methods).
- Domain/hosting provider for DNS and SSL verification.
- OAuth providers for app integrations.
- ATS provider for careers jobs feed.
- MCP provider availability for connector health.
- Site publishing provider/source-of-truth for shared site metadata.

## SLA and Reliability Notes

- Public marketing endpoints should be cacheable and CDN-accelerated.
- Billing and connector mutation endpoints require stronger consistency.
- Jobs feed and help search can degrade gracefully with stale cache fallback.

## API Ownership Note

This cross-domain API spec is mandatory to support all settings, help, and marketing pages in this feature rollout.
