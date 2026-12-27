/**
 * GET /api/me/features/entitlements
 * Returns plan-level feature gates for the authenticated user.
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, parseJson } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface Entitlements {
  dynamicReasoning: boolean;
  imageGeneration: boolean;
  customDomains: boolean;
  prioritySupport: boolean;
  tokenRollover: boolean;
  teamCollaboration: boolean;
}

const PLAN_ENTITLEMENTS: Record<string, Entitlements> = {
  free:       { dynamicReasoning: false, imageGeneration: false, customDomains: false, prioritySupport: false, tokenRollover: false, teamCollaboration: false },
  pro:        { dynamicReasoning: true,  imageGeneration: true,  customDomains: false, prioritySupport: false, tokenRollover: true,  teamCollaboration: false },
  teams:      { dynamicReasoning: true,  imageGeneration: true,  customDomains: true,  prioritySupport: false, tokenRollover: true,  teamCollaboration: true  },
  enterprise: { dynamicReasoning: true,  imageGeneration: true,  customDomains: true,  prioritySupport: true,  tokenRollover: true,  teamCollaboration: true  },
  demo:       { dynamicReasoning: false, imageGeneration: false, customDomains: false, prioritySupport: false, tokenRollover: false, teamCollaboration: false },
};

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const [sub, settings] = await Promise.all([
    queryOne<{ tier: string }>(
      env.DB,
      `SELECT tier FROM subscriptions WHERE user_id = ?`,
      user.id,
    ),
    queryOne<{ add_ons_json: string }>(
      env.DB,
      `SELECT add_ons_json FROM user_settings WHERE user_id = ?`,
      user.id,
    ),
  ]);

  const tier = sub?.tier ?? 'free';
  const base = PLAN_ENTITLEMENTS[tier] ?? PLAN_ENTITLEMENTS.free;
  const addOns = parseJson<{ dynamicReasoning?: boolean; imageGeneration?: boolean }>(
    settings?.add_ons_json ?? null, {},
  );

  // User-level add-on toggles can only disable — not enable beyond plan
  const entitlements: Entitlements = {
    ...base,
    dynamicReasoning: base.dynamicReasoning && (addOns.dynamicReasoning !== false),
    imageGeneration: base.imageGeneration && (addOns.imageGeneration !== false),
  };

  return new Response(JSON.stringify({ planTier: tier, entitlements }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
