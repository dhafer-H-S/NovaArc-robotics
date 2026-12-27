/**
 * /forgot-password — Request a password reset link
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs, type MetaFunction, json, redirect } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useNavigation } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { queryOne } from '~/lib/db/client';
import { getAuthUser } from '~/lib/middleware/auth';
import { useT } from '~/lib/i18n';

export const meta: MetaFunction = () => [
  { title: 'Forgot password — NovaArc' },
];

interface ActionData {
  error?: string;
  resetLink?: string;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const user = await getAuthUser(request, env, 'forgot-password-loader');
  if (user) throw redirect('/');
  return json(null);
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const formData = await request.formData();
  const email = String(formData.get('email') ?? '').trim().toLowerCase();

  if (!email || !email.includes('@')) {
    return json<ActionData>({ error: 'Please enter a valid email address.' }, { status: 400 });
  }

  // Look up user — silently succeed even if not found (prevent email enumeration)
  const user = await queryOne<{ id: string; email: string }>(
    env.DB,
    `SELECT id, email FROM users WHERE email = ? AND status IN ('active','pending')`,
    email,
  );

  if (user) {
    const token = nanoid(32);
    const key = `pwd_reset:${token}`;
    await env.SESSIONS.put(key, JSON.stringify({ userId: user.id }), { expirationTtl: 3600 });

    const origin = new URL(request.url).origin;
    const resetLink = `${origin}/reset-password?token=${token}`;
    return json<ActionData>({ resetLink });
  }

  // Don't reveal whether email exists
  return json<ActionData>({ resetLink: undefined });
}

export default function ForgotPasswordPage() {
  const actionData = useActionData<ActionData>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === 'submitting';
  const submitted = navigation.state === 'idle' && actionData !== undefined;
  const d = useT();

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--nova-arc-elements-bg-depth-1)] px-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 mb-6">
            <span className="flex items-center justify-center w-8 h-8 rounded-[5px] bg-accent-600" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M7.398 9.091h-3.58L10.364 2 8.602 6.909h3.58L5.636 14l1.762-4.909Z" fill="white" />
              </svg>
            </span>
            <span className="text-xl font-semibold text-[var(--nova-arc-elements-textPrimary)]">NovaArc</span>
          </div>
          <h1 className="text-2xl font-bold text-[var(--nova-arc-elements-textPrimary)] mb-2">{d.auth.forgotPassword.title}</h1>
          <p className="text-[var(--nova-arc-elements-textSecondary)] text-sm">{d.auth.forgotPassword.subtitle}</p>
        </div>

        <div className="bg-[var(--nova-arc-elements-bg-depth-2)] border border-[var(--nova-arc-elements-borderColor)] rounded-xl p-8 shadow-sm">

          {actionData?.error && (
            <div role="alert" className="mb-5 rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400">
              {actionData.error}
            </div>
          )}

          {submitted && !actionData?.error && (
            <div className="mb-5 rounded-lg bg-green-500/10 border border-green-500/30 px-4 py-3 text-sm text-green-400">
              {actionData?.resetLink
                ? d.auth.forgotPassword.linkReady
                : d.auth.forgotPassword.linkSent}
            </div>
          )}

          {actionData?.resetLink && (
            <div className="mb-5">
              <label className="block text-xs text-[var(--nova-arc-elements-textSecondary)] mb-1">{d.auth.forgotPassword.linkLabel}</label>
              <div className="flex gap-2">
                <input
                  readOnly
                  value={actionData.resetLink}
                  className="flex-1 text-xs font-mono px-3 py-2 rounded-lg bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] focus:outline-none"
                  onClick={(e) => (e.target as HTMLInputElement).select()}
                />
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(actionData.resetLink!)}
                  className="px-3 py-2 rounded-lg text-xs bg-accent-500 text-white hover:bg-accent-600 transition-colors"
                >
                  {d.auth.forgotPassword.copy}
                </button>
              </div>
            </div>
          )}

          {!actionData?.resetLink && (
            <Form method="post">
              <div className="space-y-5">
                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)] mb-1.5">
                    {d.auth.forgotPassword.email}
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    placeholder={d.auth.forgotPassword.emailPlaceholder}
                    className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 px-4 rounded-lg text-sm font-semibold bg-accent-500 hover:bg-accent-600 disabled:opacity-60 disabled:cursor-not-allowed text-white transition-colors focus:outline-none focus:ring-2 focus:ring-accent-500/50"
                >
                  {isSubmitting ? d.auth.forgotPassword.generating : d.auth.forgotPassword.getLink}
                </button>
              </div>
            </Form>
          )}

          <div className="mt-6 text-center">
            <Link to="/login" className="text-sm text-accent-500 hover:text-accent-600 transition-colors">
              {d.auth.forgotPassword.backToSignIn}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
