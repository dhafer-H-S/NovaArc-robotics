/**
 * Auth Panel (P8)
 *
 * Helps users add authentication to their AI-built projects.
 * Shows popular auth provider options and injects the required
 * env vars + sends an AI prompt to set up the chosen provider.
 */
import { useState } from 'react';
import { useStore } from '@nanostores/react';
import { toast } from 'react-toastify';
import { currentProjectId } from '~/lib/stores/project';
import { classNames } from '~/utils/classNames';

interface AuthProvider {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  docsUrl: string;
  envVars: { key: string; label: string; placeholder: string; hint?: string }[];
  aiPrompt: string;
}

const AUTH_PROVIDERS: AuthProvider[] = [
  {
    id: 'clerk',
    name: 'Clerk',
    description: 'Drop-in auth with UI components. Best for React & Next.js apps.',
    icon: 'i-ph:seal-check',
    color: '#6C47FF',
    docsUrl: 'https://clerk.com/docs',
    envVars: [
      { key: 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', label: 'Publishable Key', placeholder: 'pk_test_...', hint: 'From Clerk Dashboard → API Keys' },
      { key: 'CLERK_SECRET_KEY', label: 'Secret Key', placeholder: 'sk_test_...' },
    ],
    aiPrompt: 'Set up Clerk authentication in this project. Install @clerk/nextjs (or @clerk/react for Vite), wrap the app with <ClerkProvider>, add sign-in/sign-up pages, and protect routes. Use the NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY env vars that are already configured.',
  },
  {
    id: 'supabase-auth',
    name: 'Supabase Auth',
    description: 'Full auth suite built into Supabase. OAuth, magic links, and more.',
    icon: 'i-ph:database',
    color: '#3ECF8E',
    docsUrl: 'https://supabase.com/docs/guides/auth',
    envVars: [
      { key: 'NEXT_PUBLIC_SUPABASE_URL', label: 'Supabase URL', placeholder: 'https://xxx.supabase.co' },
      { key: 'NEXT_PUBLIC_SUPABASE_ANON_KEY', label: 'Anon Key', placeholder: 'eyJ...' },
    ],
    aiPrompt: 'Set up Supabase Auth in this project. Install @supabase/supabase-js and @supabase/auth-helpers-nextjs (or the appropriate package for this framework), create a supabase client, add sign-in/sign-up/sign-out functionality, and add route protection using the NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY env vars that are already configured.',
  },
  {
    id: 'nextauth',
    name: 'NextAuth / Auth.js',
    description: 'Flexible auth for Next.js. Supports dozens of OAuth providers.',
    icon: 'i-ph:lock-simple',
    color: '#0070F3',
    docsUrl: 'https://authjs.dev',
    envVars: [
      { key: 'AUTH_SECRET', label: 'Auth Secret', placeholder: 'random-32-char-string', hint: 'Generate with: openssl rand -hex 32' },
      { key: 'AUTH_GITHUB_ID', label: 'GitHub OAuth Client ID', placeholder: 'Ov23li...' },
      { key: 'AUTH_GITHUB_SECRET', label: 'GitHub OAuth Client Secret', placeholder: 'abc123...' },
    ],
    aiPrompt: 'Set up NextAuth.js (Auth.js) in this Next.js project. Install next-auth, create the /api/auth/[...nextauth] route, configure GitHub OAuth provider, add the SessionProvider to the app layout, and create sign-in/sign-out buttons. Use the AUTH_SECRET, AUTH_GITHUB_ID, and AUTH_GITHUB_SECRET env vars that are already configured.',
  },
  {
    id: 'firebase',
    name: 'Firebase Auth',
    description: 'Google-backed auth with social login, phone, and anonymous auth.',
    icon: 'i-ph:flame',
    color: '#FF6D00',
    docsUrl: 'https://firebase.google.com/docs/auth/web',
    envVars: [
      { key: 'NEXT_PUBLIC_FIREBASE_API_KEY', label: 'API Key', placeholder: 'AIzaSy...' },
      { key: 'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN', label: 'Auth Domain', placeholder: 'myapp.firebaseapp.com' },
      { key: 'NEXT_PUBLIC_FIREBASE_PROJECT_ID', label: 'Project ID', placeholder: 'my-app-12345' },
    ],
    aiPrompt: 'Set up Firebase Auth in this project. Install firebase, create a firebase.ts config file using the NEXT_PUBLIC_FIREBASE_* env vars that are already configured, implement email/password and Google sign-in, and add an auth context provider. Show a protected route example.',
  },
];

interface ProviderFormState {
  values: Record<string, string>;
  loading: boolean;
}

interface AuthPanelProps {
  onSendMessage?: (message: string) => void;
}

export function AuthPanel({ onSendMessage }: AuthPanelProps) {
  const projectId = useStore(currentProjectId);
  const [selected, setSelected] = useState<AuthProvider | null>(null);
  const [form, setForm] = useState<ProviderFormState>({ values: {}, loading: false });
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});

  const handleSelectProvider = (p: AuthProvider) => {
    setSelected(p);
    setForm({ values: Object.fromEntries(p.envVars.map((v) => [v.key, ''])), loading: false });
    setShowKeys({});
  };

  const handleSetup = async () => {
    if (!projectId || !selected) return;

    const missing = selected.envVars.filter((v) => !form.values[v.key]?.trim());
    if (missing.length > 0) {
      toast.error(`Fill in: ${missing.map((v) => v.label).join(', ')}`);
      return;
    }

    setForm((f) => ({ ...f, loading: true }));

    try {
      // Save each env var
      for (const envVar of selected.envVars) {
        const val = form.values[envVar.key]?.trim();
        if (!val) continue;
        const res = await fetch(`/api/projects/${projectId}/env-vars`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: envVar.key, value: val }),
        });
        if (!res.ok) throw new Error(`Failed to save ${envVar.key}`);
      }

      toast.success(`${selected.name} credentials saved`);

      // Send AI prompt to set up the provider
      onSendMessage?.(selected.aiPrompt);

      setSelected(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Setup failed');
    }

    setForm((f) => ({ ...f, loading: false }));
  };

  if (!projectId) {
    return (
      <div className="h-full flex items-center justify-center text-novaArc-elements-textTertiary text-sm">
        No project open
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-novaArc-elements-background-depth-1">
      <div className="p-6">

        {!selected ? (
          <>
            {/* Header */}
            <div className="mb-6">
              <h2 className="text-base font-bold text-novaArc-elements-textPrimary">Authentication</h2>
              <p className="text-xs text-novaArc-elements-textSecondary mt-1">
                Add authentication to your project. Choose a provider and NovaArc will configure it for you.
              </p>
            </div>

            {/* Provider cards */}
            <div className="grid grid-cols-1 gap-3">
              {AUTH_PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => handleSelectProvider(p)}
                  className="flex items-start gap-4 p-4 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 hover:border-novaArc-elements-borderColorActive text-left transition-colors group"
                >
                  <div
                    className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
                    style={{ backgroundColor: p.color + '22', border: `1px solid ${p.color}44` }}
                  >
                    <div className={classNames(p.icon, 'text-xl')} style={{ color: p.color }} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-novaArc-elements-textPrimary">{p.name}</span>
                    </div>
                    <p className="text-xs text-novaArc-elements-textSecondary mt-0.5 leading-relaxed">{p.description}</p>
                  </div>
                  <div className="i-ph:arrow-right text-novaArc-elements-textTertiary group-hover:text-novaArc-elements-textPrimary flex-shrink-0 mt-0.5 transition-colors" />
                </button>
              ))}
            </div>

            <p className="text-xs text-novaArc-elements-textTertiary text-center mt-6">
              Your API keys are stored as encrypted env vars and injected into the container.
            </p>
          </>
        ) : (
          <>
            {/* Provider setup form */}
            <div className="mb-4 flex items-center gap-2">
              <button
                onClick={() => setSelected(null)}
                className="i-ph:arrow-left text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-base transition-colors"
              />
              <div
                className="w-8 h-8 rounded-lg flex items-center justify-center"
                style={{ backgroundColor: selected.color + '22', border: `1px solid ${selected.color}44` }}
              >
                <div className={classNames(selected.icon, 'text-base')} style={{ color: selected.color }} />
              </div>
              <h2 className="text-sm font-bold text-novaArc-elements-textPrimary">
                Set up {selected.name}
              </h2>
              <a
                href={selected.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto text-xs text-novaArc-elements-item-contentAccent hover:underline"
              >
                Docs ↗
              </a>
            </div>

            <div className="space-y-4">
              {selected.envVars.map((v) => (
                <div key={v.key}>
                  <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                    {v.label}
                    {v.hint && (
                      <span className="ml-1.5 text-novaArc-elements-textTertiary font-normal">{v.hint}</span>
                    )}
                  </label>
                  <div className="relative">
                    <input
                      type={showKeys[v.key] ? 'text' : 'password'}
                      value={form.values[v.key] ?? ''}
                      onChange={(e) => setForm((f) => ({ ...f, values: { ...f.values, [v.key]: e.target.value } }))}
                      placeholder={v.placeholder}
                      className="w-full px-3 py-2 pr-10 text-sm rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-novaArc-elements-item-contentAccent font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKeys((s) => ({ ...s, [v.key]: !s[v.key] }))}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
                    >
                      <div className={classNames('text-base', showKeys[v.key] ? 'i-ph:eye-slash' : 'i-ph:eye')} />
                    </button>
                  </div>
                </div>
              ))}

              <div className="pt-2 space-y-2">
                <button
                  onClick={handleSetup}
                  disabled={form.loading}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity"
                >
                  {form.loading ? (
                    <><div className="i-svg-spinners:90-ring-with-bg text-base" />Saving & configuring…</>
                  ) : (
                    <>Configure {selected.name} with NovaArc</>
                  )}
                </button>
                <p className="text-xs text-novaArc-elements-textTertiary text-center">
                  Saves keys as env vars, then asks NovaArc to integrate {selected.name} into your project.
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
