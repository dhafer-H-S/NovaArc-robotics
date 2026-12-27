/**
 * careers.tsx — Public careers page (route: /careers)
 *
 * Spec: 17-careers.md
 * Public marketing page — no auth required.
 *
 * Sections:
 *  1. MarketingNav
 *  2. Hero + culture statement
 *  3. Values grid (5-card)
 *  4. Perks and benefits
 *  5. Open positions board (grouped by department, department filter)
 *  6. Talent network interest form
 *  7. Footer
 *
 * API: content, jobs, departments — all with static fallbacks.
 * ATS error: retryable error state shown when jobs fetch fails entirely.
 * Jobs are filtered by department client-side (no re-fetch on filter change).
 */
import { json } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useState } from 'react';
import { MarketingNav } from '~/components/marketing/MarketingNav';
import { classNames } from '~/utils/classNames';

// ── Meta ──────────────────────────────────────────────────────────────────────

export const meta: MetaFunction = () => [
  { title: 'Careers | NovaArc' },
  { name: 'description', content: 'Join NovaArc and help reimagine how software is built. Browse open positions.' },
  { property: 'og:title', content: 'Careers at NovaArc' },
  { property: 'og:description', content: 'Help us change how software gets built. View open roles.' },
];

// ── Types ─────────────────────────────────────────────────────────────────────

interface Value {
  id: string;
  title: string;
  body: string;
}

interface Perk {
  id: string;
  title: string;
  region: string;
}

interface Job {
  jobId: string;
  title: string;
  department: string;
  location: string;
  employmentType: string;
  applyUrl: string;
}

interface Department {
  id: string;
  label: string;
  displayOrder: number;
}

interface LoaderData {
  hero: { title: string; subtitle: string };
  values: Value[];
  perks: Perk[];
  jobs: Job[] | null; // null = ATS unavailable
  departments: Department[];
  jobsError: boolean;
}

// ── Fallback content ──────────────────────────────────────────────────────────

const FALLBACK_HERO = {
  title: 'Reimagine how software is built',
  subtitle: 'Join us to change how software gets built — for millions of developers worldwide.',
};

const FALLBACK_VALUES: Value[] = [
  { id: 'own-it', title: 'Own it', body: 'Take responsibility and follow through. We trust each other to get things done.' },
  { id: 'move-fast', title: 'Move fast', body: 'Speed matters. We ship, learn, and iterate — not plan, debate, and delay.' },
  { id: 'think-big', title: 'Think big', body: 'Our ambition is to reshape how the world writes software. Act accordingly.' },
  { id: 'stay-curious', title: 'Stay curious', body: 'Great work starts with genuine curiosity. Ask why, then ask again.' },
  { id: 'be-kind', title: 'Be kind', body: 'Treat teammates, customers, and the community with respect and empathy.' },
];

const FALLBACK_PERKS: Perk[] = [
  { id: 'health', title: 'Health, dental, and vision', region: 'global' },
  { id: 'remote', title: 'Remote-first work', region: 'global' },
  { id: 'equity', title: 'Competitive equity', region: 'global' },
  { id: 'learning', title: 'Learning and development budget', region: 'global' },
  { id: 'retreat', title: 'Annual company retreat', region: 'global' },
  { id: 'hardware', title: 'Hardware setup stipend', region: 'global' },
];

const FALLBACK_DEPARTMENTS: Department[] = [
  { id: 'customer-experience', label: 'Customer Experience', displayOrder: 1 },
  { id: 'engineering', label: 'Engineering', displayOrder: 2 },
  { id: 'marketing', label: 'Marketing', displayOrder: 3 },
  { id: 'sales', label: 'Sales', displayOrder: 4 },
];

const PERK_ICONS: Record<string, string> = {
  health: 'i-ph:heart-bold',
  remote: 'i-ph:house-bold',
  equity: 'i-ph:chart-line-up-bold',
  learning: 'i-ph:graduation-cap-bold',
  retreat: 'i-ph:airplane-bold',
  hardware: 'i-ph:laptop-bold',
};

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request }: LoaderFunctionArgs) {
  const base = new URL(request.url).origin;

  const [contentRes, jobsRes, deptsRes] = await Promise.allSettled([
    fetch(`${base}/api/marketing/careers/content`),
    fetch(`${base}/api/marketing/careers/jobs?limit=50`),
    fetch(`${base}/api/marketing/careers/departments`),
  ]);

  let hero = FALLBACK_HERO;
  let values = FALLBACK_VALUES;
  let perks = FALLBACK_PERKS;
  let jobs: Job[] | null = [];
  let departments = FALLBACK_DEPARTMENTS;
  let jobsError = false;

  if (contentRes.status === 'fulfilled' && contentRes.value.ok) {
    try {
      const data = await contentRes.value.json<{
        hero?: typeof FALLBACK_HERO;
        values?: Value[];
        perks?: Perk[];
      }>();
      if (data.hero) hero = data.hero;
      if (data.values?.length) values = data.values;
      if (data.perks?.length) perks = data.perks;
    } catch { /* use fallback */ }
  }

  if (jobsRes.status === 'fulfilled' && jobsRes.value.ok) {
    try {
      const data = await jobsRes.value.json<{ items?: Job[] }>();
      jobs = data.items ?? [];
    } catch {
      jobsError = true;
      jobs = null;
    }
  } else {
    jobsError = true;
    jobs = null;
  }

  if (deptsRes.status === 'fulfilled' && deptsRes.value.ok) {
    try {
      const data = await deptsRes.value.json<{ items?: Department[] }>();
      if (data.items?.length) {
        departments = [...data.items].sort((a, b) => a.displayOrder - b.displayOrder);
      }
    } catch { /* use fallback */ }
  }

  return json<LoaderData>({ hero, values, perks, jobs, departments, jobsError });
}

// ── Action ────────────────────────────────────────────────────────────────────

type ActionData = { success: true } | { error: string };

export async function action({ request }: ActionFunctionArgs) {
  const formData = await request.formData();
  const email = String(formData.get('email') ?? '').trim();
  const areas = formData.getAll('areas').map(String);

  if (!email) {
    return json<ActionData>({ error: 'Email is required.' }, { status: 400 });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json<ActionData>({ error: 'Please enter a valid email address.' }, { status: 400 });
  }

  const base = new URL(request.url).origin;

  try {
    const res = await fetch(`${base}/api/marketing/careers/interest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, areas, sourcePage: '/careers' }),
    });

    if (res.status === 429) {
      return json<ActionData>({ error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    if (res.status === 503) {
      return json<ActionData>({ error: 'Service temporarily unavailable. Please try again shortly.' }, { status: 503 });
    }

    if (!res.ok) {
      return json<ActionData>({ error: 'Could not save your interest. Please try again.' }, { status: 500 });
    }

    return json<ActionData>({ success: true });
  } catch {
    return json<ActionData>({ error: 'Unable to submit. Please try again.' }, { status: 500 });
  }
}

// ── OpenPositions ─────────────────────────────────────────────────────────────

function OpenPositions({
  jobs,
  jobsError,
  departments,
}: {
  jobs: Job[] | null;
  jobsError: boolean;
  departments: Department[];
}) {
  const [activeDept, setActiveDept] = useState<string>('all');

  if (jobsError || jobs === null) {
    return (
      <div className="text-center py-12">
        <span className="i-ph:warning-bold text-3xl text-yellow-400 mb-3 block" aria-hidden="true" />
        <p className="text-novaArc-elements-textSecondary mb-4">
          Unable to load open positions right now.
        </p>
        <a
          href="/careers"
          className="text-sm font-medium text-accent-500 hover:underline"
        >
          Retry ↺
        </a>
      </div>
    );
  }

  const filteredJobs = activeDept === 'all'
    ? jobs
    : jobs.filter((j) => j.department.toLowerCase().replace(/\s+/g, '-') === activeDept);

  const groupedByDept = departments.reduce<Record<string, Job[]>>((acc, dept) => {
    const deptJobs = filteredJobs.filter(
      (j) => j.department.toLowerCase().replace(/\s+/g, '-') === dept.id,
    );
    if (deptJobs.length > 0) acc[dept.id] = deptJobs;
    return acc;
  }, {});

  const groupedDeptIds = Object.keys(groupedByDept);

  return (
    <div>
      {/* Department filter tabs */}
      <div className="flex flex-wrap gap-2 mb-8" role="group" aria-label="Filter by department">
        <button
          type="button"
          onClick={() => setActiveDept('all')}
          aria-pressed={activeDept === 'all'}
          className={classNames(
            'px-4 py-1.5 rounded-full text-sm font-medium transition-colors',
            activeDept === 'all'
              ? 'bg-accent-600 text-white'
              : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary border border-novaArc-elements-borderColor hover:text-novaArc-elements-textPrimary',
          )}
        >
          All departments
        </button>
        {departments.map((dept) => {
          const count = jobs.filter(
            (j) => j.department.toLowerCase().replace(/\s+/g, '-') === dept.id,
          ).length;

          return (
            <button
              key={dept.id}
              type="button"
              onClick={() => setActiveDept(dept.id)}
              aria-pressed={activeDept === dept.id}
              className={classNames(
                'px-4 py-1.5 rounded-full text-sm font-medium transition-colors',
                activeDept === dept.id
                  ? 'bg-accent-600 text-white'
                  : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary border border-novaArc-elements-borderColor hover:text-novaArc-elements-textPrimary',
              )}
            >
              {dept.label}
              {count > 0 && (
                <span className="ml-1.5 text-xs opacity-70">({count})</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Job list */}
      {jobs.length === 0 ? (
        <div className="text-center py-12 text-novaArc-elements-textSecondary text-sm">
          Loading open positions…
        </div>
      ) : groupedDeptIds.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-novaArc-elements-textSecondary text-sm">
            No open positions in this department right now.
          </p>
          <button
            type="button"
            onClick={() => setActiveDept('all')}
            className="mt-2 text-sm text-accent-500 hover:underline"
          >
            View all departments
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {groupedDeptIds.map((deptId) => {
            const dept = departments.find((d) => d.id === deptId);
            const deptJobs = groupedByDept[deptId];

            return (
              <div key={deptId}>
                <h3 className="text-sm font-semibold uppercase tracking-widest text-novaArc-elements-textTertiary mb-3">
                  {dept?.label ?? deptId}
                </h3>
                <div className="divide-y divide-novaArc-elements-borderColor border border-novaArc-elements-borderColor rounded-xl overflow-hidden">
                  {deptJobs.map((job) => (
                    <div
                      key={job.jobId}
                      className="flex items-center justify-between gap-4 px-5 py-4 bg-novaArc-elements-background-depth-2 hover:bg-novaArc-elements-background-depth-3 transition-colors"
                    >
                      <div>
                        <p className="font-medium text-novaArc-elements-textPrimary text-sm">{job.title}</p>
                        <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
                          {job.location} · {job.employmentType}
                        </p>
                      </div>
                      <a
                        href={job.applyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-shrink-0 text-xs font-semibold text-accent-500 hover:text-accent-400 hover:underline transition-colors"
                        aria-label={`Read more about ${job.title}`}
                      >
                        Read more ↗
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function CareersPage() {
  const { hero, values, perks, jobs, departments, jobsError } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const interestSubmitting = navigation.state === 'submitting';

  const interestSuccess = actionData && 'success' in actionData;
  const interestError = actionData && 'error' in actionData ? actionData.error : null;

  const AREA_OPTIONS = ['Engineering', 'Design', 'Marketing', 'Sales', 'Customer Experience', 'Operations'];

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* ── Hero ────────────────────────────────────────────────────── */}
      <section
        className="pt-32 pb-20 text-center px-6 bg-gradient-to-b from-novaArc-elements-background-depth-2 to-novaArc-elements-background-depth-1"
        aria-labelledby="careers-heading"
      >
        <div className="max-w-3xl mx-auto">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-accent-500 mb-4">
            <span className="i-ph:briefcase-bold" aria-hidden="true" /> We're hiring
          </span>
          <h1 id="careers-heading" className="text-4xl sm:text-5xl font-bold leading-tight mb-5">
            {hero.title}
          </h1>
          <p className="text-novaArc-elements-textSecondary text-lg max-w-xl mx-auto mb-8">
            {hero.subtitle}
          </p>
          <a
            href="#positions"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-accent-600 hover:bg-accent-700 text-white font-semibold transition-colors"
          >
            View open positions
            <span className="i-ph:arrow-down-bold" aria-hidden="true" />
          </a>
        </div>
      </section>

      {/* ── Values ──────────────────────────────────────────────────── */}
      <section className="py-24 px-6" aria-labelledby="values-heading">
        <div className="max-w-7xl mx-auto">
          <h2 id="values-heading" className="text-3xl font-bold text-center mb-12">
            What we believe in
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-5">
            {values.map((value) => (
              <div
                key={value.id}
                className="rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5"
              >
                <p className="font-bold text-novaArc-elements-textPrimary mb-2">{value.title}</p>
                <p className="text-sm text-novaArc-elements-textSecondary leading-snug">{value.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Perks ───────────────────────────────────────────────────── */}
      <section className="py-24 px-6 bg-novaArc-elements-background-depth-2 border-y border-novaArc-elements-borderColor" aria-labelledby="perks-heading">
        <div className="max-w-7xl mx-auto">
          <h2 id="perks-heading" className="text-3xl font-bold text-center mb-12">
            Perks and benefits
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {perks.map((perk) => {
              const icon = PERK_ICONS[perk.id] ?? 'i-ph:star-bold';

              return (
                <div
                  key={perk.id}
                  className="flex items-start gap-4 rounded-xl bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor p-5"
                >
                  <span className={classNames(icon, 'text-2xl text-accent-500 flex-shrink-0 mt-0.5')} aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-novaArc-elements-textPrimary text-sm">{perk.title}</p>
                    {perk.region !== 'global' && (
                      <p className="text-xs text-novaArc-elements-textTertiary mt-0.5 capitalize">{perk.region}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── Open positions ──────────────────────────────────────────── */}
      <section id="positions" className="py-24 px-6" aria-labelledby="positions-heading">
        <div className="max-w-4xl mx-auto">
          <h2 id="positions-heading" className="text-3xl font-bold text-center mb-12">
            Open positions
          </h2>
          <OpenPositions jobs={jobs} jobsError={jobsError} departments={departments} />
        </div>
      </section>

      {/* ── Talent network interest form ─────────────────────────────── */}
      <section className="py-20 px-6 bg-novaArc-elements-background-depth-2 border-t border-novaArc-elements-borderColor" aria-labelledby="interest-heading">
        <div className="max-w-lg mx-auto text-center">
          <h2 id="interest-heading" className="text-2xl font-bold mb-2">
            Don't see the right role?
          </h2>
          <p className="text-novaArc-elements-textSecondary text-sm mb-8">
            Join our talent network and we'll reach out when something opens up.
          </p>

          {interestSuccess ? (
            <div className="py-8">
              <span className="i-ph:check-circle-bold w-10 h-10 text-green-500 mx-auto mb-3 block" aria-hidden="true" />
              <p className="font-semibold text-novaArc-elements-textPrimary">You're on the list!</p>
              <p className="text-sm text-novaArc-elements-textSecondary mt-1">
                We'll reach out when a matching role opens up.
              </p>
            </div>
          ) : (
            <Form method="post" className="flex flex-col gap-4 text-left">
              {interestError && (
                <div className="rounded-lg bg-red-500/10 border border-red-500/20 p-3 text-sm text-red-400" role="alert">
                  {interestError}
                </div>
              )}

              <div>
                <label htmlFor="interest-email" className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                  Email address *
                </label>
                <input
                  id="interest-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:ring-2 focus:ring-accent/50"
                />
              </div>

              <fieldset>
                <legend className="text-xs font-medium text-novaArc-elements-textSecondary mb-2">
                  Areas of interest
                </legend>
                <div className="flex flex-wrap gap-2">
                  {AREA_OPTIONS.map((area) => (
                    <label key={area} className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        name="areas"
                        value={area}
                        className="rounded border-novaArc-elements-borderColor text-accent-500 focus:ring-accent-500/50"
                      />
                      <span className="text-sm text-novaArc-elements-textSecondary">{area}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <button
                type="submit"
                disabled={interestSubmitting}
                className="w-full py-2.5 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text hover:bg-novaArc-elements-button-primary-backgroundHover font-semibold text-sm transition-colors disabled:opacity-60"
              >
                {interestSubmitting ? 'Saving…' : 'Join talent network'}
              </button>
            </Form>
          )}
        </div>
      </section>

      {/* ── Footer ──────────────────────────────────────────────────── */}
      <footer className="border-t border-novaArc-elements-borderColor py-12">
        <div className="max-w-7xl mx-auto px-6 flex flex-wrap items-center justify-between gap-6">
          <div>
            <p className="font-bold text-novaArc-elements-textPrimary">NovaArc</p>
            <p className="text-xs text-novaArc-elements-textTertiary mt-1">
              © {new Date().getFullYear()} NovaArc, Inc.
            </p>
          </div>
          <nav className="flex flex-wrap gap-6" aria-label="Footer navigation">
            {[
              { label: 'Pricing', to: '/pricing' },
              { label: 'Enterprise', to: '/enterprise' },
              { label: 'Privacy', to: '/privacy' },
              { label: 'Terms', to: '/terms' },
            ].map((link) => (
              <Link
                key={link.label}
                to={link.to}
                className="text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
              >
                {link.label}
              </Link>
            ))}
            <a
              href="https://novaarc.app/help"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
            >
              Support
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
