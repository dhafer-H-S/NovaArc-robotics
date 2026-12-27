/**
 * _app.settings.addons.tsx — Add-on features (route: /settings/addons)
 *
 * Spec: 14-settings-add-on-features.md
 * Add-ons: Dynamic Reasoning, Image Generation
 * Plan-gated: requires pro+ tier (locked for free users).
 * Data: user_settings.general_json + subscriptions tier from D1.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, execute } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

// ── Types ─────────────────────────────────────────────────────────────────────

interface AddonSettings {
  dynamicReasoning: boolean;
  imageGeneration: boolean;
}

const ADDON_DEFAULTS: AddonSettings = {
  dynamicReasoning: false,
  imageGeneration: false,
};

function parseAddonSettings(raw: string | null): AddonSettings {
  if (!raw) return ADDON_DEFAULTS;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      dynamicReasoning: Boolean(parsed.dynamicReasoning ?? false),
      imageGeneration: Boolean(parsed.imageGeneration ?? false),
    };
  } catch {
    return ADDON_DEFAULTS;
  }
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const [sub, settings] = await Promise.all([
    queryOne<{ tier: string }>(env.DB, `SELECT tier FROM subscriptions WHERE user_id = ?`, user.id),
    queryOne<{ general_json: string | null }>(env.DB, `SELECT general_json FROM user_settings WHERE user_id = ?`, user.id),
  ]);

  const tier = sub?.tier ?? 'free';
  const isPaid = ['pro', 'teams', 'enterprise'].includes(tier);

  // Parse addon settings from general_json
  let current = ADDON_DEFAULTS;
  if (settings?.general_json) {
    try {
      const parsed = JSON.parse(settings.general_json) as Record<string, unknown>;
      current = {
        dynamicReasoning: Boolean(parsed.dynamicReasoning ?? false),
        imageGeneration: Boolean(parsed.imageGeneration ?? false),
      };
    } catch {
      // use defaults
    }
  }

  return json({
    tier,
    isPaid,
    addons: {
      dynamicReasoning: {
        enabled: isPaid && current.dynamicReasoning,
        available: isPaid,
        lockReason: isPaid ? null : 'paid_plan_required',
      },
      imageGeneration: {
        enabled: isPaid && current.imageGeneration,
        available: isPaid,
        lockReason: isPaid ? null : 'paid_plan_required',
      },
    },
  });
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  // Check plan gating
  const sub = await queryOne<{ tier: string }>(env.DB, `SELECT tier FROM subscriptions WHERE user_id = ?`, user.id);
  const tier = sub?.tier ?? 'free';
  const isPaid = ['pro', 'teams', 'enterprise'].includes(tier);

  if (!isPaid) {
    return json({ ok: false, error: 'Add-ons require a paid plan.' }, { status: 402 });
  }

  const fd = await request.formData();
  const field = fd.get('field') as string;

  // Load current settings
  const row = await queryOne<{ general_json: string | null }>(env.DB, `SELECT general_json FROM user_settings WHERE user_id = ?`, user.id);
  let current: Record<string, unknown> = {};
  if (row?.general_json) {
    try { current = JSON.parse(row.general_json) as Record<string, unknown>; } catch { /* ignore */ }
  }

  if (field === 'dynamicReasoning') {
    current.dynamicReasoning = fd.get('dynamicReasoning') === 'true';
  } else if (field === 'imageGeneration') {
    current.imageGeneration = fd.get('imageGeneration') === 'true';
  } else {
    return json({ ok: false, error: 'Unknown field' }, { status: 400 });
  }

  await execute(
    env.DB,
    `INSERT INTO user_settings (user_id, general_json) VALUES (?, ?)
     ON CONFLICT (user_id) DO UPDATE SET general_json = excluded.general_json`,
    user.id,
    JSON.stringify(current),
  );

  return json({ ok: true });
}

// ── Sub-components ────────────────────────────────────────────────────────────

interface AddonRowProps {
  label: string;
  description: string;
  tokenImpact: string;
  field: string;
  enabled: boolean;
  available: boolean;
  lockReason: string | null;
}

function AddonRow({ label, description, tokenImpact, field, enabled, available, lockReason }: AddonRowProps) {
  const navigation = useNavigation();
  const isSaving = navigation.state === 'submitting' && navigation.formData?.get('field') === field;

  return (
    <div className={classNames(
      'flex items-start justify-between gap-4 py-4 border-b border-novaArc-elements-borderColor last:border-0',
      !available && 'opacity-60',
    )}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium text-novaArc-elements-textPrimary">{label}</p>
          {lockReason && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary border border-novaArc-elements-borderColor">
              Pro+
            </span>
          )}
        </div>
        <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">{description}</p>
        <p className="text-xs text-yellow-400/80 mt-1">
          <span className="i-ph:warning-circle-bold inline w-3 h-3 mr-0.5" />
          {tokenImpact}
        </p>
      </div>

      <div className="flex-shrink-0 mt-0.5">
        {available ? (
          <Form method="post">
            <input type="hidden" name="field" value={field} />
            <button
              type="submit"
              name={field}
              value={enabled ? 'false' : 'true'}
              disabled={isSaving}
              aria-checked={enabled}
              role="switch"
              className={classNames(
                'relative w-10 h-5 rounded-full transition-colors duration-200 disabled:opacity-50',
                enabled ? 'bg-accent' : 'bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor',
              )}
            >
              <span className={classNames(
                'absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200',
                enabled ? 'translate-x-5' : 'translate-x-0',
              )} />
            </button>
          </Form>
        ) : (
          <div className="w-10 h-5 rounded-full bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor cursor-not-allowed" />
        )}
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AddonsPage() {
  const { tier, isPaid, addons } = useLoaderData<typeof loader>();
  const actionData = useActionData<{ ok: boolean; error?: string }>();

  return (
    <div className="max-w-2xl mx-auto px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-novaArc-elements-textPrimary">Add-on features</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Control optional high-cost capabilities.
        </p>
      </div>

      {/* Plan gate banner */}
      {!isPaid && (
        <div className="mb-6 rounded-xl border border-accent/30 bg-accent/5 px-5 py-4 flex items-start gap-3">
          <div className="i-ph:lock-bold w-5 h-5 text-accent flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-semibold text-novaArc-elements-textPrimary">
              Add-on features require a paid plan
            </p>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
              You're on the <strong className="capitalize">{tier}</strong> plan. Upgrade to Pro or Teams to enable add-ons.
            </p>
          </div>
          <a
            href="/settings/subscription"
            className="flex-shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-accent text-white hover:bg-accent/90 transition-colors"
          >
            Upgrade
          </a>
        </div>
      )}

      {/* Error feedback */}
      {actionData?.ok === false && actionData.error && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          {actionData.error}
        </div>
      )}

      {/* Add-on rows */}
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-5 divide-y divide-novaArc-elements-borderColor">
        <AddonRow
          label="Dynamic reasoning"
          description="Enables extended chain-of-thought reasoning for complex problems. Significantly increases token consumption per request."
          tokenImpact="Uses 3–10× more tokens per message."
          field="dynamicReasoning"
          enabled={addons.dynamicReasoning.enabled}
          available={addons.dynamicReasoning.available}
          lockReason={addons.dynamicReasoning.lockReason}
        />
        <AddonRow
          label="Image generation"
          description="Generate images directly within chat using AI image models."
          tokenImpact="Each image uses ~500–2,000 tokens."
          field="imageGeneration"
          enabled={addons.imageGeneration.enabled}
          available={addons.imageGeneration.available}
          lockReason={addons.imageGeneration.lockReason}
        />
      </div>
    </div>
  );
}
