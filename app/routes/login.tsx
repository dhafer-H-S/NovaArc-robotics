/**
 * /login — Sign-in page
 *
 * Handles auth directly via DB services (no internal HTTP proxy).
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs, type MetaFunction, json, redirect } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useNavigation, useSearchParams } from '@remix-run/react';
import { getAuthUser } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { createSession, ensurePersonalWorkspace, ensureSubscription, ensureUserSettings } from '~/lib/services/session';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';
import { useT } from '~/lib/i18n';

export const meta: MetaFunction = () => [
  { title: 'Sign in — NovaArc' },
  { name: 'description', content: 'Sign in to your NovaArc account.' },
];

interface ActionData {
  error?: string;
}

/** Redirect already-authenticated users away from the login page. */
export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const url = new URL(request.url);
  const next = url.searchParams.get('next') ?? '/';

  const user = await getAuthUser(request, env, 'login-loader');
  if (user) throw redirect(next);

  return json(null);
}

/** Handle form submission — authenticate directly via D1. */
export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const url = new URL(request.url);
  const next = url.searchParams.get('next') ?? '/';
  const ip = getClientIp(request);

  // Rate limit: 10 attempts per minute per IP
  try {
    await rateLimit(env.SESSIONS, 'auth:login', ip, { max: 10, windowSecs: 60 }, 'login-action');
  } catch (e) {
    if (e instanceof Response) throw e;
    return json<ActionData>({ error: 'Too many sign-in attempts. Please wait a minute.' }, { status: 429 });
  }

  const formData = await request.formData();
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const password = String(formData.get('password') ?? '');

  if (!email || !password) {
    return json<ActionData>({ error: 'Email and password are required.' }, { status: 400 });
  }

  // Look up user by email
  const user = await queryOne<{
    id: string; email: string; display_name: string; password_hash: string | null;
    role: string; status: string; account_type: string;
  }>(
    env.DB,
    `SELECT id, email, display_name, password_hash, role, status, account_type FROM users WHERE email = ?`,
    email,
  );

  if (!user || !user.password_hash) {
    return json<ActionData>({ error: 'Invalid email or password.' }, { status: 401 });
  }

  if (user.status === 'pending') {
    return json<ActionData>({ error: 'Your account is pending approval. Please contact an administrator.' }, { status: 403 });
  }

  if (user.status === 'suspended' || user.status === 'inactive') {
    return json<ActionData>({ error: 'This account has been suspended. Contact support.' }, { status: 403 });
  }

  if (user.status === 'deleted') {
    return json<ActionData>({ error: 'This account has been deleted. Contact support if this is unexpected.' }, { status: 403 });
  }

  // Verify password
  let valid = false;
  try {
    const bcrypt = await import('bcryptjs');
    valid = await bcrypt.compare(password, user.password_hash);
  } catch {
    return json<ActionData>({ error: 'Authentication service error. Please try again.' }, { status: 500 });
  }

  if (!valid) {
    return json<ActionData>({ error: 'Invalid email or password.' }, { status: 401 });
  }

  // Ensure supporting rows exist
  await ensurePersonalWorkspace(env.DB, user.id, user.display_name || user.email);
  await ensureSubscription(env.DB, user.id);
  await ensureUserSettings(env.DB, user.id);

  const { cookie } = await createSession(env.DB, env.SESSIONS, user.id, ip);

  return new Response(null, {
    status: 302,
    headers: { Location: next, 'Set-Cookie': cookie },
  });
}

export default function LoginPage() {
  const actionData = useActionData<ActionData>();
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const next = searchParams.get('next') ?? '/';
  const isSubmitting = navigation.state === 'submitting';
  const justRegistered = searchParams.get('registered') === '1';
  const justReset = searchParams.get('reset') === 'success';
  const d = useT();

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--nova-arc-elements-bg-depth-1)] px-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 mb-6">
            <span className="flex items-center justify-center w-8 h-8 rounded-[5px] bg-accent-600" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M7.398 9.091h-3.58L10.364 2 8.602 6.909h3.58L5.636 14l1.762-4.909Z" fill="white" />
              </svg>
            </span>
            <span className="text-xl font-semibold text-[var(--nova-arc-elements-textPrimary)]">NovaArc</span>
          </div>
          <h1 className="text-2xl font-bold text-[var(--nova-arc-elements-textPrimary)] mb-2">{d.auth.login.title}</h1>
          <p className="text-[var(--nova-arc-elements-textSecondary)] text-sm">{d.auth.login.subtitle}</p>
        </div>

        {/* Card */}
        <div className="bg-[var(--nova-arc-elements-bg-depth-2)] border border-[var(--nova-arc-elements-borderColor)] rounded-xl p-8 shadow-sm">
          <Form method="post" action={`/login?next=${encodeURIComponent(next)}`} noValidate>
            {justRegistered && (
              <div role="status" className="mb-6 rounded-lg bg-purple-500/10 border border-purple-500/30 px-4 py-3 text-sm text-purple-400">
                {d.auth.login.pendingApproval}
              </div>
            )}
            {justReset && (
              <div role="status" className="mb-6 rounded-lg bg-green-500/10 border border-green-500/30 px-4 py-3 text-sm text-green-400">
                {d.auth.login.passwordReset}
              </div>
            )}
            {actionData?.error && (
              <div
                role="alert"
                className="mb-6 rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400"
              >
                {actionData.error}
              </div>
            )}

            <div className="space-y-5">
              {/* Email */}
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)] mb-1.5">
                  {d.auth.login.email}
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                  placeholder={d.auth.login.emailPlaceholder}
                />
              </div>

              {/* Password */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="password" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)]">
                    {d.auth.login.password}
                  </label>
                  <Link
                    to="/forgot-password"
                    className="text-xs text-accent-500 hover:text-accent-600 transition-colors"
                  >
                    {d.auth.login.forgotPassword}
                  </Link>
                </div>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                  placeholder={d.auth.login.passwordPlaceholder}
                />
              </div>

              {/* Submit */}
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-2.5 px-4 rounded-lg text-sm font-semibold bg-accent-500 hover:bg-accent-600 disabled:opacity-60 disabled:cursor-not-allowed text-white transition-colors focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:ring-offset-2 focus:ring-offset-[var(--nova-arc-elements-bg-depth-2)]"
              >
                {isSubmitting ? d.auth.login.signingIn : d.auth.login.signIn}
              </button>
            </div>
          </Form>

          {/* Divider */}
          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[var(--nova-arc-elements-borderColor)]" />
            </div>
            <div className="relative flex justify-center">
              <span className="px-3 text-xs text-[var(--nova-arc-elements-textTertiary)] bg-[var(--nova-arc-elements-bg-depth-2)]">
                {d.auth.login.noAccount}
              </span>
            </div>
          </div>

          <Link
            to="/signup"
            className="block w-full py-2.5 px-4 rounded-lg text-sm font-semibold text-center border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] hover:bg-[var(--nova-arc-elements-bg-depth-3)] transition-colors"
          >
            {d.auth.login.createAccount}
          </Link>
        </div>

        {/* Footer links */}
        <div className="mt-6 text-center text-xs text-[var(--nova-arc-elements-textTertiary)] space-x-4">
          <Link to="/enterprise" className="hover:text-[var(--nova-arc-elements-textSecondary)] transition-colors">{d.auth.login.enterprise}</Link>
          <Link to="/pricing" className="hover:text-[var(--nova-arc-elements-textSecondary)] transition-colors">{d.auth.login.pricing}</Link>
          <span className="text-[var(--nova-arc-elements-textTertiary)] opacity-50 cursor-not-allowed select-none">{d.auth.login.docs}</span>
        </div>
      </div>
    </div>
  );
}
