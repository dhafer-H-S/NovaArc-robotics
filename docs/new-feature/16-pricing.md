# Pricing Page Specification

## Summary

Create a public pricing page with free/pro/teams/enterprise plans, monthly-yearly toggle, FAQ, and checkout entry points.

- Page type: Public marketing page
- Route: `/pricing`
- API Required: Yes

## Goals

- Present transparent plan options and token allocations.
- Provide clear checkout and quote pathways.
- Reduce pricing support questions with FAQ content.

## User Stories

1. As a visitor, I can compare plans quickly.
2. As a visitor, I can switch monthly/yearly pricing view.
3. As a visitor, I can start self-serve checkout for eligible plans.
4. As a visitor, I can request enterprise quote.

## UX Structure

- Page header and billing cycle toggle.
- Plan cards: Free, Pro, Teams, Enterprise.
- Plan card badges and labels (for example `POPULAR` on Teams) are data-driven.
- Enterprise card uses explicit `Ask for a quote` CTA.
- Feature list per tier.
- FAQ accordion.
- Support info bar linking to Help Center.
- Footer links.

## Data Requirements

| Field | Type | Source |
|---|---|---|
| plans[] | array | API |
| billingCycles | array | API/static |
| faqs[] | array | API |
| supportUrl | string | static |
| quoteCtaUrl | string | API/static |
| supportInfoBar | object | API/static |

## API Contracts

### GET /api/v1/marketing/pricing/plans?billingCycle=monthly&currency=USD

- Purpose: load pricing cards and feature matrix.
- Auth: none.

Response 200

```json
{
  "plans": [
    {
      "planId": "free",
      "name": "Free",
      "price": 0,
      "currency": "USD",
      "billingCycle": "monthly",
      "tokens": 1000000,
      "dailyLimit": 300000,
      "features": [
        "Public and private projects",
        "300K tokens daily limit"
      ]
    },
    {
      "planId": "pro_10m",
      "name": "Pro",
      "price": 25,
      "currency": "USD",
      "billingCycle": "monthly",
      "tokens": 10000000,
      "badge": null,
      "actionLabel": "Upgrade",
      "features": [
        "No daily token limit",
        "Unused tokens roll over"
      ]
    },
    {
      "planId": "enterprise",
      "name": "Enterprise",
      "price": null,
      "currency": "USD",
      "billingCycle": "monthly",
      "tokens": null,
      "badge": null,
      "actionLabel": "Ask for a quote",
      "features": [
        "Advanced security and compliance",
        "24/7 priority support",
        "Flexible procurement"
      ]
    }
  ],
  "discountNote": "Save up to 28% with yearly billing"
}
```

### GET /api/v1/marketing/pricing/faqs

- Purpose: fetch faq accordion content.
- Auth: none.

Response 200

```json
{
  "items": [
    {
      "id": "faq_tokens",
      "question": "What are tokens?",
      "answer": "Tokens are small pieces of text consumed by AI operations."
    }
  ],
  "supportInfoBar": {
    "text": "For additional information, please visit our Help Center.",
    "url": "https://support.nova-arc/"
  }
}
```

### POST /api/v1/marketing/pricing/checkout

- Purpose: start checkout for selected plan.
- Auth: optional for anonymous, required for existing account upgrade flow.

Request

```json
{
  "planId": "pro_10m",
  "billingCycle": "monthly",
  "promoCode": null,
  "origin": "/pricing"
}
```

Response 200

```json
{
  "checkoutUrl": "https://billing.example.com/checkout/session_123"
}
```

### POST /api/v1/marketing/pricing/quote

- Purpose: request enterprise quote.
- Auth: none.

Request

```json
{
  "email": "buyer@company.com",
  "company": "Example Inc",
  "teamSize": "500",
  "requirements": "Need SSO and audit logs",
  "sourcePage": "/pricing"
}
```

Response 201

```json
{
  "requestId": "qt_01",
  "status": "received"
}
```

Errors

- 400 invalid_payload
- 429 rate_limited

## Telemetry

- `pricing_page_viewed`
- `pricing_billing_cycle_toggled`
- `pricing_checkout_started`
- `pricing_quote_requested`
- `pricing_faq_expanded`

## SEO and Accessibility Requirements

- Semantic headings for plan comparison.
- FAQ accordion keyboard support and aria attributes.
- Structured metadata for pricing snippets where applicable.

## Acceptance Criteria

1. Pricing values are driven by API and not hardcoded in UI.
2. Checkout CTA opens provider URL for selected plan.
3. FAQ content can be updated without frontend deployment.
4. Enterprise plan card uses `Ask for a quote` CTA and support info bar is visible below FAQ.

## API Ownership Note

API is required for live plan metadata and checkout/quote actions.
