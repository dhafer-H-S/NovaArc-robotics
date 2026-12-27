/**
 * /signup — New account registration page
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs, type MetaFunction, json, redirect } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useNavigation } from '@remix-run/react';
import { getAuthUser } from '~/lib/middleware/auth';
import { execute, queryOne, newId } from '~/lib/db/client';
import { createSession, ensurePersonalWorkspace, ensureSubscription, ensureUserSettings } from '~/lib/services/session';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';
import { useT } from '~/lib/i18n';

export const meta: MetaFunction = () => [
  { title: 'Create account — NovaArc' },
  { name: 'description', content: 'Start building with NovaArc for free.' },
];

interface ActionData {
  error?: string;
  fieldErrors?: { email?: string; password?: string; name?: string; dateOfBirth?: string };
}

/** Whole-years age from an ISO 'YYYY-MM-DD' date, or null if unparseable. */
function computeAge(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dob = new Date(Date.UTC(year, month - 1, day));

  if (dob.getUTCFullYear() !== year || dob.getUTCMonth() !== month - 1 || dob.getUTCDate() !== day) {
    return null;
  }

  const now = new Date();
  let age = now.getUTCFullYear() - year;

  if (now.getUTCMonth() < month - 1 || (now.getUTCMonth() === month - 1 && now.getUTCDate() < day)) {
    age -= 1;
  }

  return age;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const user = await getAuthUser(request, env, 'signup-loader');
  if (user) throw redirect('/');
  return json(null);
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const ip = getClientIp(request);

  // Rate limit: 5 signups per 10 minutes per IP
  try {
    await rateLimit(env.SESSIONS, 'auth:register', ip, { max: 5, windowSecs: 600 }, 'signup-action');
  } catch (e) {
    if (e instanceof Response) throw e;
    return json<ActionData>({ error: 'Too many requests. Please wait before trying again.' }, { status: 429 });
  }

  const formData = await request.formData();
  const name = String(formData.get('name') ?? '').trim();
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const password = String(formData.get('password') ?? '');
  const dateOfBirth = String(formData.get('date_of_birth') ?? '').trim();

  const fieldErrors: ActionData['fieldErrors'] = {};
  if (!name) fieldErrors.name = 'Full name is required.';
  if (!email || !email.includes('@')) fieldErrors.email = 'A valid email is required.';
  if (password.length < 8) fieldErrors.password = 'Password must be at least 8 characters.';

  const age = computeAge(dateOfBirth);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || age === null) {
    fieldErrors.dateOfBirth = 'A valid date of birth is required.';
  } else if (age < 5 || age > 120) {
    fieldErrors.dateOfBirth = 'Please enter a realistic date of birth.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return json<ActionData>({ fieldErrors }, { status: 400 });
  }

  // Check email not already registered
  const existing = await queryOne<{ id: string }>(env.DB, `SELECT id FROM users WHERE email = ?`, email);
  if (existing) {
    return json<ActionData>({ fieldErrors: { email: 'This email is already registered.' } }, { status: 409 });
  }

  // Hash password
  let passwordHash: string;
  try {
    const bcrypt = await import('bcryptjs');
    passwordHash = await bcrypt.hash(password, 10);
  } catch {
    return json<ActionData>({ error: 'Registration service error. Please try again.' }, { status: 500 });
  }

  const userId = newId('usr');
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

  await execute(
    env.DB,
    `INSERT INTO users (id, email, username, display_name, role, status, account_type, password_hash, date_of_birth, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'user', 'active', 'standard', ?, ?, ?, ?)`,
    userId,
    email,
    email.split('@')[0].slice(0, 30),
    name,
    passwordHash,
    dateOfBirth,
    now,
    now,
  );

  await ensurePersonalWorkspace(env.DB, userId, name);
  await ensureSubscription(env.DB, userId);
  await ensureUserSettings(env.DB, userId);

  // Free accounts are auto-activated — start a session and drop the user on the dashboard.
  const { cookie } = await createSession(env.DB, env.SESSIONS, userId, ip);

  return redirect('/', { headers: { 'Set-Cookie': cookie } });
}

export default function SignupPage() {
  const actionData = useActionData<ActionData>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === 'submitting';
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
          <h1 className="text-2xl font-bold text-[var(--nova-arc-elements-textPrimary)] mb-2">{d.auth.signup.title}</h1>
          <p className="text-[var(--nova-arc-elements-textSecondary)] text-sm">{d.auth.signup.subtitle}</p>
        </div>

        {/* Card */}
        <div className="bg-[var(--nova-arc-elements-bg-depth-2)] border border-[var(--nova-arc-elements-borderColor)] rounded-xl p-8 shadow-sm">
          <Form method="post" action="/signup" noValidate>
            {actionData?.error && (
              <div
                role="alert"
                className="mb-6 rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400"
              >
                {actionData.error}
              </div>
            )}

            <div className="space-y-5">
              {/* Full name */}
              <div>
                <label htmlFor="name" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)] mb-1.5">
                  {d.auth.signup.name}
                </label>
                <input
                  id="name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  aria-describedby={actionData?.fieldErrors?.name ? 'name-error' : undefined}
                  className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                  placeholder={d.auth.signup.namePlaceholder}
                />
                {actionData?.fieldErrors?.name && (
                  <p id="name-error" className="mt-1.5 text-xs text-red-400">{actionData.fieldErrors.name}</p>
                )}
              </div>

              {/* Date of birth */}
              <div>
                <label htmlFor="date_of_birth" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)] mb-1.5">
                  {d.auth.signup.dob}
                </label>
                <input
                  id="date_of_birth"
                  name="date_of_birth"
                  type="date"
                  autoComplete="bday"
                  required
                  aria-describedby={actionData?.fieldErrors?.dateOfBirth ? 'dob-error' : undefined}
                  className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                />
                {actionData?.fieldErrors?.dateOfBirth && (
                  <p id="dob-error" className="mt-1.5 text-xs text-red-400">{actionData.fieldErrors.dateOfBirth}</p>
                )}
              </div>

              {/* Email */}
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)] mb-1.5">
                  {d.auth.signup.email}
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  aria-describedby={actionData?.fieldErrors?.email ? 'email-error' : undefined}
                  className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                  placeholder={d.auth.signup.emailPlaceholder}
                />
                {actionData?.fieldErrors?.email && (
                  <p id="email-error" className="mt-1.5 text-xs text-red-400">{actionData.fieldErrors.email}</p>
                )}
              </div>

              {/* Password */}
              <div>
                <label htmlFor="password" className="block text-sm font-medium text-[var(--nova-arc-elements-textPrimary)] mb-1.5">
                  {d.auth.signup.password}
                </label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  aria-describedby={actionData?.fieldErrors?.password ? 'password-error' : undefined}
                  className="w-full px-3 py-2.5 rounded-lg text-sm bg-[var(--nova-arc-elements-bg-depth-3)] border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] placeholder-[var(--nova-arc-elements-textTertiary)] focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500 transition-colors"
                  placeholder={d.auth.signup.passwordPlaceholder}
                />
                {actionData?.fieldErrors?.password && (
                  <p id="password-error" className="mt-1.5 text-xs text-red-400">{actionData.fieldErrors.password}</p>
                )}
              </div>

              {/* Terms */}
              <p className="text-xs text-[var(--nova-arc-elements-textTertiary)]">
                {d.auth.signup.termsPrefix}{' '}
                <a href="/legal/terms" className="text-accent-500 hover:underline">{d.auth.signup.terms}</a>
                {' '}{d.auth.signup.and}{' '}
                <a href="/legal/privacy" className="text-accent-500 hover:underline">{d.auth.signup.privacy}</a>.
              </p>

              {/* Submit */}
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-2.5 px-4 rounded-lg text-sm font-semibold bg-accent-500 hover:bg-accent-600 disabled:opacity-60 disabled:cursor-not-allowed text-white transition-colors focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:ring-offset-2 focus:ring-offset-[var(--nova-arc-elements-bg-depth-2)]"
              >
                {isSubmitting ? d.auth.signup.creating : d.auth.signup.create}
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
                {d.auth.signup.hasAccount}
              </span>
            </div>
          </div>

          <Link
            to="/login"
            className="block w-full py-2.5 px-4 rounded-lg text-sm font-semibold text-center border border-[var(--nova-arc-elements-borderColor)] text-[var(--nova-arc-elements-textPrimary)] hover:bg-[var(--nova-arc-elements-bg-depth-3)] transition-colors"
          >
            {d.auth.signup.signIn}
          </Link>
        </div>

        {/* Footer links */}
        <div className="mt-6 text-center text-xs text-[var(--nova-arc-elements-textTertiary)] space-x-4">
          <Link to="/enterprise" className="hover:text-[var(--nova-arc-elements-textSecondary)] transition-colors">{d.auth.signup.enterprise}</Link>
          <Link to="/pricing" className="hover:text-[var(--nova-arc-elements-textSecondary)] transition-colors">{d.auth.signup.pricing}</Link>
          <span className="text-[var(--nova-arc-elements-textTertiary)] opacity-50 cursor-not-allowed select-none">{d.auth.signup.docs}</span>
        </div>
      </div>
    </div>
  );
}
