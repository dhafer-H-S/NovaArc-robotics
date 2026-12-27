/**
 * /reset-password — Complete password reset using a token
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs, type MetaFunction, json, redirect } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useT } from '~/lib/i18n';
import { execute } from '~/lib/db/client';

export const meta: MetaFunction = () => [
  { title: 'Reset password — NovaArc' },
];

interface LoaderData {
  valid: boolean;
  token: string;
}

interface ActionData {
  error?: string;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const url = new URL(request.url);
  const token = url.searchParams.get('token') ?? '';

  if (!token) return json<LoaderData>({ valid: false, token: '' });

  const raw = await env.SESSIONS.get(`pwd_reset:${token}`);
  return json<LoaderData>({ valid: raw !== null, token });
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const formData = await request.formData();
  const token = String(formData.get('token') ?? '');
  const password = String(formData.get('password') ?? '');
  const confirm = String(formData.get('confirm') ?? '');

  if (!token) return json<ActionData>({ error: 'Invalid reset link.' }, { status: 400 });
  if (!password || password.length < 8) {
    return json<ActionData>({ error: 'Password must be at least 8 characters.' }, { status: 400 });
  }
  if (password !== confirm) {
    return json<ActionData>({ error: 'Passwords do not match.' }, { status: 400 });
  }

  const key = `pwd_reset:${token}`;
  const raw = await env.SESSIONS.get(key);
  if (!raw) return json<ActionData>({ error: 'Reset link has expired or already been used.' }, { status: 400 });

  let userId: string;
  try {
    userId = JSON.parse(raw).userId;
  } catch {
    return json<ActionData>({ error: 'Invalid reset link.' }, { status: 400 });
  }

  let hash: string;
  try {
    const bcrypt = await import('bcryptjs');
    hash = await bcrypt.hash(password, 10);
  } catch {
    return json<ActionData>({ error: 'Password hashing failed. Please try again.' }, { status: 500 });
  }

  await execute(env.DB, `UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`, hash, userId);
  await env.SESSIONS.delete(key);

  throw redirect('/login?reset=success');
}

export default function ResetPasswordPage() {
  const { valid, token } = useLoaderData<LoaderData>();
  const actionData = useActionData<ActionData>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === 'submitting';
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
          <h1 className="text-2xl font-bold text-[var(--nova-arc-elements-textPrimary)] mb-2">{d.auth.resetPassword.title}</h1>
        </div>

        <div className="bg-[var(--nova-arc-elements-bg-depth-2)] border border-[var(--nova-arc-elements-borderColor)] rounded-xl p-8 shadow-sm">

          {!valid ? (
            <div className="text-center">
              <div className="mb-4 rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400">
                {d.auth.resetPassword.invalidLink}
              </div>
              <Link to="/forgot-password" className="text-sm text-accent-500 hover:text-accent-600 transition-colors">
                {d.auth.resetPassword.requestNew}
              </Link>
            </div>
          ) : (
            <Form method="post">
              <input type="hidden" name="token" value={token} />

              {actionData?.error && (
                <div role="alert" className="mb-5 rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400">
                  {actionData.error}
                </div>
              )}

              <div className="space-y-5">
                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)] mb-1.5">
                    {d.auth.resetPassword.newPassword}
                  </label>
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    placeholder={d.auth.resetPassword.passwordPlaceholder}
                    className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="confirm" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)] mb-1.5">
                    {d.auth.resetPassword.confirmPassword}
                  </label>
                  <input
                    id="confirm"
                    name="confirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    placeholder={d.auth.resetPassword.confirmPlaceholder}
                    className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 px-4 rounded-lg text-sm font-semibold bg-accent-500 hover:bg-accent-600 disabled:opacity-60 disabled:cursor-not-allowed text-white transition-colors focus:outline-none focus:ring-2 focus:ring-accent-500/50"
                >
                  {isSubmitting ? d.auth.resetPassword.saving : d.auth.resetPassword.setPassword}
                </button>
              </div>
            </Form>
          )}

          <div className="mt-6 text-center">
            <Link to="/login" className="text-sm text-accent-500 hover:text-accent-600 transition-colors">
              {d.auth.resetPassword.backToSignIn}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
