/**
 * _app._index.tsx — Home dashboard page (route: /)
 *
 * Spec: 22-home-dashboard.md
 * - Hero compose panel (prompt input, mode selector, plan toggle)
 * - Quick-start pills: Figma, GitHub, Team template
 * - Recently viewed projects grid
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { ClientOnly } from 'remix-utils/client-only';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useState, useRef, useEffect } from 'react';
import { useStore } from '@nanostores/react';
import { pendingAttachments } from '~/lib/stores/attachments';
import { savePendingMedia } from '~/lib/persistence/pendingMedia';
import { nanoid } from 'nanoid';
import { requireAuth, getAuthUser } from '~/lib/middleware/auth';
import { useT } from '~/lib/i18n';
import { kidsModeStore, teenModeStore } from '~/lib/stores/theme';
import { TeenBanner } from '~/components/shell/TeenBanner';
import { queryOne } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';
import { usePromptEnhancer } from '~/lib/hooks/usePromptEnhancer';
import { assessPromptQuality } from '~/lib/prompt-quality';
import { LandingPage as LandingPageFull } from '~/components/marketing/LandingPage';
import { PlusMenu } from '~/components/chat/PlusMenu';
import { VoiceInputButton } from '~/components/chat/VoiceInputButton';
import { ChatModePicker } from '~/components/chat/ChatModePicker';
import { PromptLibraryModal } from '~/components/chat/PromptLibraryModal';
import { BUILD_MODES, PROJECT_LAUNCHERS, getBuildModeMeta, normalizeBuildMode, type BuildMode } from '~/lib/build-modes';
import { normalizeChatMode, type ChatMode } from '~/lib/chat-modes';

// Cap the compose textarea so it scrolls internally instead of growing the whole
// page. Without a cap, streamed enhancer output re-grows the page on every token,
// which thrashes layout and blocks the user from scrolling while text streams in.
const COMPOSE_TEXTAREA_MAX_HEIGHT = 240;

function resizeComposeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  const scrollHeight = el.scrollHeight;
  el.style.height = `${Math.min(scrollHeight, COMPOSE_TEXTAREA_MAX_HEIGHT)}px`;
  el.style.overflowY = scrollHeight > COMPOSE_TEXTAREA_MAX_HEIGHT ? 'auto' : 'hidden';
}

// ── Types ─────────────────────────────────────────────────────────────────────

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  const user = await getAuthUser(request, env, requestId);

  if (!user) {
    return json({ authenticated: false as const });
  }

  const workspace = await queryOne<{ name: string; tier: string }>(
    env.DB,
    `SELECT w.name, COALESCE(s.tier, 'free') as tier
     FROM user_active_workspace uaw
     JOIN workspaces w ON w.id = uaw.workspace_id
     LEFT JOIN subscriptions s ON s.user_id = w.owner_user_id
     WHERE uaw.user_id = ?`,
    user.id,
  );

  return json({
    authenticated: true as const,
    userDisplayName: user.displayName,
    workspace: workspace ?? { name: user.displayName, tier: 'free' },
    composerDefaults: {
      placeholder: "What do you want to build today?",
      chatMode: 'agent' as const,
    },
  });
}

// ── Action (compose submit) ───────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const formData = await request.formData();
  const intent = formData.get('intent') as string;

  // Quick-start redirect
  if (intent === 'quick-start') {
    const source = formData.get('source') as string;
    const destinations: Record<string, string> = {
      figma:           '/projects/import/figma',
      github:          '/projects/import/github',
      'team-template': '/projects/templates',
    };
    throw redirect(destinations[source] ?? '/projects');
  }

  // Compose submit — delegate to API route for project creation
  const prompt = (formData.get('prompt') as string | null)?.trim() ?? '';
  const chatMode = normalizeChatMode(formData.get('chatMode') as string | null);
  const buildMode = normalizeBuildMode(formData.get('buildMode') as string | null);

  if (!prompt) {
    return json({ error: 'Please enter a prompt.' }, { status: 400 });
  }

  const res = await fetch(new URL('/api/home/compose', request.url).toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: request.headers.get('Cookie') ?? '',
    },
    body: JSON.stringify({ prompt, chatMode, buildMode }),
  });

  if (!res.ok) {
    let message = 'Failed to start project. Please try again.';

    try {
      const payload = await res.json() as {
        error?: { message?: string } | string;
        message?: string;
      };

      if (typeof payload?.error === 'string' && payload.error.trim()) {
        message = payload.error;
      } else if (typeof payload?.error === 'object' && typeof payload.error?.message === 'string' && payload.error.message.trim()) {
        message = payload.error.message;
      } else if (typeof payload?.message === 'string' && payload.message.trim()) {
        message = payload.message;
      }
    } catch {
      // ignore payload parse issues; keep generic fallback message
    }

    return json({ error: message }, { status: res.status });
  }

  const { redirectTo } = (await res.json()) as { redirectTo?: string };
  throw redirect(redirectTo ?? '/projects');
}

// ── Landing page (guest view) ─────────────────────────────────────────────────

function LandingPage() {
  const [prompt, setPrompt] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [planMode, setPlanMode] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim()) return;
    setShowModal(true);
  }

  function handlePromptChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setPrompt(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${e.target.scrollHeight}px`;
  }

  return (
    <div className="relative min-h-screen overflow-x-hidden text-white" style={{ background: '#0A0A0A' }}>
      {/* Radial accent glow */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[60vh]"
        style={{
          background:
            'radial-gradient(ellipse 80% 60% at 50% 100%, rgba(43,166,255,0.16) 0%, transparent 70%)',
        }}
      />

      {/* Nav */}
      <header className="relative z-10 flex items-center justify-between px-6 py-4 max-w-7xl mx-auto">
        <span className="text-xl font-bold tracking-tight">NovaArc</span>

        <nav className="hidden md:flex items-center gap-6 text-sm text-gray-400">
          {['Enterprise', 'Resources', 'Careers', 'Pricing'].map((item) => (
            <a key={item} href="#" className="hover:text-white transition-colors">
              {item}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <Link to="/login" className="text-sm text-gray-300 hover:text-white transition-colors px-3 py-1.5">
            Sign in
          </Link>
          <Link
            to="/signup"
            className="text-sm font-medium px-4 py-1.5 rounded-full transition-colors"
            style={{ background: 'linear-gradient(135deg, #7C3AED 0%, #A855F7 100%)', color: '#fff' }}
          >
            Get started
          </Link>
        </div>
      </header>

      {/* Hero */}
      <main className="relative z-10 flex flex-col items-center text-center px-6 pt-20 pb-32">
        <h1 className="text-5xl sm:text-6xl font-bold tracking-tight leading-tight mb-4 max-w-3xl">
          What will you{' '}
          <em
            className="not-italic"
            style={{
              background: 'linear-gradient(90deg, #A855F7 0%, #E0AAFF 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              backgroundClip: 'text',
            }}
          >
            build
          </em>{' '}
          today?
        </h1>
        <p className="text-lg text-gray-400 mb-10 max-w-md">
          Create stunning apps &amp; websites by chatting with AI.
        </p>

        {/* Composer box */}
        <form
          onSubmit={handleSubmit}
          className="w-full max-w-2xl rounded-2xl border border-gray-700/60 overflow-hidden focus-within:border-[#A855F7]/50 transition-colors"
          style={{ background: 'rgba(255,255,255,0.04)' }}
        >
          <div className="flex items-start gap-2 px-4 pt-4 pb-2">
            <button
              type="button"
              className="mt-0.5 flex-shrink-0 w-7 h-7 flex items-center justify-center rounded-lg border border-gray-700/60 text-gray-400 hover:text-white hover:border-gray-500 transition-colors text-lg leading-none"
              aria-label="Attach file"
            >
              +
            </button>
            <textarea
              ref={textareaRef}
              value={prompt}
              onChange={handlePromptChange}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (prompt.trim()) setShowModal(true);
                }
              }}
              placeholder="Let's build an MVP for my startup that..."
              rows={3}
              className="flex-1 resize-none bg-transparent text-sm text-white placeholder:text-gray-500 focus:outline-none leading-relaxed"
            />
          </div>

          <div className="flex items-center gap-2 px-3 pb-3 pt-1">
            <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer select-none">
              <span
                role="switch"
                aria-checked={planMode}
                onClick={() => setPlanMode((v) => !v)}
                className="relative w-8 h-4 rounded-full transition-colors cursor-pointer"
                style={{ background: planMode ? '#7C3AED' : 'rgba(255,255,255,0.12)' }}
              >
                <span
                  className="absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow transition-transform"
                  style={{ transform: planMode ? 'translateX(16px)' : 'none' }}
                />
              </span>
              Plan
            </label>

            <div className="flex-1" />

            <button
              type="submit"
              disabled={!prompt.trim()}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-medium text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              style={{ background: 'linear-gradient(135deg, #7C3AED 0%, #A855F7 100%)' }}
            >
              Build now →
            </button>
          </div>
        </form>

        {/* Import pills */}
        <div className="flex items-center gap-3 mt-4 text-sm text-gray-500 flex-wrap justify-center">
          <span>or import from</span>
          {[
            {
              label: 'Figma',
              icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 24c2.208 0 4-1.792 4-4v-4H8c-2.208 0-4 1.792-4 4s1.792 4 4 4z" fill="#0ACF83"/>
                  <path d="M4 12c0-2.208 1.792-4 4-4h4v8H8c-2.208 0-4-1.792-4-4z" fill="#A259FF"/>
                  <path d="M4 4c0-2.208 1.792-4 4-4h4v8H8C5.792 8 4 6.208 4 4z" fill="#F24E1E"/>
                  <path d="M12 0h4c2.208 0 4 1.792 4 4s-1.792 4-4 4h-4V0z" fill="#FF7262"/>
                  <path d="M20 12c0 2.208-1.792 4-4 4s-4-1.792-4-4 1.792-4 4-4 4 1.792 4 4z" fill="#1ABCFE"/>
                </svg>
              ),
            },
            {
              label: 'GitHub',
              icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12z"/>
                </svg>
              ),
            },
          ].map(({ label, icon }) => (
            <button
              key={label}
              type="button"
              onClick={() => setShowModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-gray-700/60 hover:border-gray-500 hover:text-gray-300 transition-colors text-gray-400"
            >
              {icon}
              {label}
            </button>
          ))}
        </div>

        {/* Feature cards */}
        <div className="mt-24 grid grid-cols-1 sm:grid-cols-3 gap-4 w-full max-w-3xl text-left">
          {[
            {
              icon: '⚡',
              title: 'Build faster',
              desc: 'From idea to working app in minutes. Describe what you want and watch it come to life.',
            },
            {
              icon: '🤝',
              title: 'Collaborate',
              desc: 'Invite your team, share projects, and build together with real-time sync.',
            },
            {
              icon: '🏢',
              title: 'Enterprise ready',
              desc: 'SSO, audit logs, advanced permissions, and dedicated support for your org.',
            },
          ].map(({ icon, title, desc }) => (
            <div
              key={title}
              className="rounded-xl border border-gray-800 p-6"
              style={{ background: 'rgba(255,255,255,0.03)' }}
            >
              <div className="text-2xl mb-3">{icon}</div>
              <h3 className="text-sm font-semibold text-white mb-1">{title}</h3>
              <p className="text-xs text-gray-500 leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </main>

      {/* Login modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={(e) => e.target === e.currentTarget && setShowModal(false)}
        >
          <div
            className="relative w-full max-w-sm mx-4 rounded-2xl border border-gray-700/60 p-8"
            style={{ background: '#111' }}
          >
            <button
              onClick={() => setShowModal(false)}
              className="absolute top-4 right-4 w-7 h-7 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors text-xl leading-none"
              aria-label="Close"
            >
              ×
            </button>

            <div className="text-center mb-6">
              <p className="text-3xl font-bold text-white mb-3">NovaArc</p>
              <p className="text-sm text-gray-400 leading-relaxed">
                To use NovaArc you must log into an existing account or create one using one of the
                options below.
              </p>
            </div>

            <div className="flex flex-col gap-3">
              <Link
                to="/login"
                className="flex items-center gap-3 w-full px-4 py-3 rounded-xl border border-gray-700/60 text-sm text-white hover:bg-white/5 transition-colors"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                </svg>
                Sign in with Google
              </Link>

              <Link
                to="/login"
                className="flex items-center gap-3 w-full px-4 py-3 rounded-xl border border-gray-700/60 text-sm text-white hover:bg-white/5 transition-colors"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12z"/>
                </svg>
                Sign in with GitHub
              </Link>

              <Link
                to="/login"
                className="flex items-center justify-center w-full px-4 py-3 rounded-xl border border-gray-700/60 text-sm text-white hover:bg-white/5 transition-colors"
              >
                Sign in with email and password
              </Link>
            </div>

            <p className="text-xs text-gray-600 text-center mt-5 leading-relaxed">
              By signing in, you accept the{' '}
              <a href="#" className="underline hover:text-gray-400">Terms of Service</a>
              {' '}and acknowledge our{' '}
              <a href="#" className="underline hover:text-gray-400">Privacy Policy</a>.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

function HomeDashboard() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  if (!data.authenticated) return null;

  const { userDisplayName, composerDefaults } = data;
  const navigation = useNavigation();
  const d = useT();
  const isKids = useStore(kidsModeStore);
  const isTeen = useStore(teenModeStore);
  const firstName = userDisplayName.split(' ')[0];
  const isSubmitting = navigation.state === 'submitting';

  const [prompt, setPrompt] = useState('');
  const [chatModeSel, setChatModeSel] = useState<ChatMode>(composerDefaults.chatMode);
  const [buildMode, setBuildMode] = useState<BuildMode>('auto');
  const [promptLibraryOpen, setPromptLibraryOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const attachments = useStore(pendingAttachments);
  const { enhancingPrompt, promptEnhanced, enhancePrompt, resetEnhancer } = usePromptEnhancer();

  // Low-content prompt detection: when the user clicks Build with a thin prompt
  // we offer to enhance it first. `lowContentAck` is set once the user has
  // decided (enhance or build-anyway) so we don't re-prompt on the next submit.
  const [showLowContentDialog, setShowLowContentDialog] = useState(false);
  const [lowContentReason, setLowContentReason] = useState('');
  const lowContentAckRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const submitBuild = () => {
    // Trigger the underlying Form submit (which performs the POST + redirect).
    const form = formRef.current;
    if (!form) return;
    if (typeof form.requestSubmit === 'function') {
      form.requestSubmit();
    } else {
      form.submit();
    }
  };

  // Prepend file attachments into the prompt on form submit
  function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    // ── Low-content gate ────────────────────────────────────────────────
    // If the prompt is thin and the user hasn't acknowledged yet (and hasn't
    // already enhanced it), pause the build and offer to plan or enhance first.
    // Only in Agent mode — Plan mode will clarify via questions, Ask never builds.
    if (chatModeSel === 'agent' && !lowContentAckRef.current && !promptEnhanced && prompt.trim().length > 0) {
      const quality = assessPromptQuality(prompt);
      if (quality.isLowContent) {
        e.preventDefault();
        setLowContentReason(quality.reason);
        setShowLowContentDialog(true);
        return;
      }
    }

    if (attachments.length === 0) return;
    e.preventDefault();
    const form = e.currentTarget;
    const textBlocks = attachments
      .filter((a) => a.kind === 'text')
      .map((a) => `<file_attachment name="${a.name}">\n${a.content}\n</file_attachment>`)
      .join('\n\n');
    const promptWithAttachments = textBlocks ? `${textBlocks}\n\n${prompt}` : prompt;

    // Image/video files are handed off to the new project's chat page via IndexedDB
    // (they survive the POST→redirect), where they're uploaded as real project
    // assets so they appear in the Media panel and are used in the build.
    const mediaFiles = attachments
      .filter((a) => (a.kind === 'image' || a.kind === 'video') && a.file)
      .map((a) => a.file as File);

    const proceed = () => {
      pendingAttachments.set([]);
      const promptInput = form.querySelector<HTMLTextAreaElement>('textarea[name="prompt"]');
      if (promptInput) promptInput.value = promptWithAttachments;
      form.submit();
    };

    if (mediaFiles.length > 0) {
      savePendingMedia(mediaFiles).then(proceed).catch(proceed);
    } else {
      proceed();
    }
  }

  // Auto-grow textarea
  function handlePromptChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setPrompt(e.target.value);
    resetEnhancer();
    lowContentAckRef.current = false;
    resizeComposeTextarea(e.target);
  }

  // keep the textarea sized to content when prompt changes programmatically (voice, library, enhancer)
  useEffect(() => {
    resizeComposeTextarea(textareaRef.current);
  }, [prompt]);

  // User chose to enhance the thin prompt first, then build.
  async function handleEnhanceThenBuild() {
    setShowLowContentDialog(false);
    lowContentAckRef.current = true;
    await enhancePrompt(prompt, setPrompt, buildMode);
    // Give React a tick to flush the enhanced value into the textarea, then build.
    setTimeout(() => submitBuild(), 60);
  }

  // User chose to build with their original prompt as-is.
  function handleBuildAnyway() {
    setShowLowContentDialog(false);
    lowContentAckRef.current = true;
    setTimeout(() => submitBuild(), 0);
  }

  // User chose to switch to Plan mode — the assistant will ask clarifying questions
  // before building, which is the best fit for a thin prompt.
  function handleSwitchToPlanThenBuild() {
    setShowLowContentDialog(false);
    lowContentAckRef.current = true;
    setChatModeSel('plan');
    setTimeout(() => submitBuild(), 60);
  }

  return (
    <div className="min-h-full px-6 py-10 max-w-4xl mx-auto flex flex-col justify-center">
      {/* Greeting */}
      <h1 className="text-3xl font-bold text-novaArc-elements-textPrimary mb-1">
        {isKids
          ? (getTimeOfDay() === 'morning' ? d.home.kidsGreeting(firstName) : getTimeOfDay() === 'afternoon' ? d.home.kidsGreetingAfternoon(firstName) : d.home.kidsGreetingEvening(firstName))
          : isTeen
          ? (getTimeOfDay() === 'morning' ? d.home.teenGreeting(firstName) : getTimeOfDay() === 'afternoon' ? d.home.teenGreetingAfternoon(firstName) : d.home.teenGreetingEvening(firstName))
          : (getTimeOfDay() === 'morning' ? d.home.greeting(firstName) : getTimeOfDay() === 'afternoon' ? d.home.greetingAfternoon(firstName) : d.home.greetingEvening(firstName))
        }
      </h1>
      <p className="text-novaArc-elements-textSecondary mb-8">{isKids ? d.home.kidsSubtitle : isTeen ? d.home.teenSubtitle : d.home.subtitle}</p>

      {/* ── Compose panel ─────────────────────────────────────────────── */}
      <Form method="post" className="mb-6" onSubmit={handleFormSubmit} ref={formRef}>
        <input type="hidden" name="intent" value="compose" />
        <input type="hidden" name="chatMode" value={chatModeSel} />
        <input type="hidden" name="buildMode" value={buildMode} />

        <div className="rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 shadow-sm overflow-hidden focus-within:border-accent/50 transition-colors">
          {/* Textarea */}
          <textarea
            ref={textareaRef}
            name="prompt"
            value={prompt}
            onChange={handlePromptChange}
            placeholder={getBuildModeMeta(buildMode)?.placeholder ?? composerDefaults.placeholder}
            rows={3}
            className="w-full resize-none bg-transparent px-4 pt-4 pb-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none"
          />

          {/* Pending file attachment chips */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 px-4 pt-1 pb-1">
              {attachments.map((att, i) => {
                const removeBtn = (
                  <button
                    type="button"
                    onClick={() => pendingAttachments.set(pendingAttachments.get().filter((_, j) => j !== i))}
                    style={{ color: 'inherit', opacity: 0.7 }}
                    className="hover:opacity-100 transition-opacity"
                    aria-label={`Remove ${att.name}`}
                  >
                    <div className="i-ph:x text-xs" />
                  </button>
                );
                if ((att.kind === 'image' || att.kind === 'video') && att.previewUrl) {
                  return (
                    <div
                      key={i}
                      style={{ background: 'rgba(124,101,246,0.12)', border: '1px solid rgba(124,101,246,0.35)', color: 'rgba(180,165,255,0.95)' }}
                      className="flex items-center gap-2 pl-1 pr-2 py-1 rounded-lg text-xs font-medium"
                    >
                      {att.kind === 'image' ? (
                        <img src={att.previewUrl} alt={att.name} className="w-8 h-8 rounded object-cover shrink-0" />
                      ) : (
                        <div className="relative w-8 h-8 rounded overflow-hidden shrink-0 bg-black/30">
                          <video src={att.previewUrl} className="w-full h-full object-cover" muted playsInline />
                          <div className="absolute inset-0 flex items-center justify-center">
                            <div className="i-ph:play-fill text-white/90 text-sm" />
                          </div>
                        </div>
                      )}
                      <span className="max-w-[140px] truncate">{att.name}</span>
                      {removeBtn}
                    </div>
                  );
                }
                return (
                  <div
                    key={i}
                    style={{ background: 'rgba(124,101,246,0.12)', border: '1px solid rgba(124,101,246,0.35)', color: 'rgba(180,165,255,0.95)' }}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
                  >
                    <div className={att.kind === 'image' ? 'i-ph:image shrink-0' : att.kind === 'video' ? 'i-ph:video shrink-0' : att.kind === 'pdf' ? 'i-ph:file-pdf shrink-0' : 'i-ph:file-code shrink-0'} />
                    <span className="max-w-[160px] truncate">{att.name}</span>
                    <div className="ml-0.5">{removeBtn}</div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Toolbar */}
          <div className="flex items-center gap-2 px-3 pb-3 pt-1">
            {/* + Add menu */}
            <ClientOnly>{() => (
              <PlusMenu
                inputLength={prompt.length}
                onOpenPromptLibrary={() => setPromptLibraryOpen(true)}
              />
            )}</ClientOnly>

            {/* Voice dictation — speak to fill the prompt */}
            <ClientOnly>{() => (
              <VoiceInputButton
                value={prompt}
                onChange={setPrompt}
                disabled={isSubmitting}
                onStop={() => textareaRef.current?.focus()}
              />
            )}</ClientOnly>

            {/* Chat-mode picker (Agent / Plan / Ask) */}
            <ClientOnly>{() => (
              <ChatModePicker value={chatModeSel} onChange={setChatModeSel} />
            )}</ClientOnly>

            <div className="flex-1" />

            {/* Enhance prompt */}
            <button
              type="button"
              onClick={() => enhancePrompt(prompt, setPrompt, buildMode)}
              disabled={!prompt.trim() || enhancingPrompt}
              title={enhancingPrompt ? 'Enhancing…' : 'Enhance prompt with AI'}
              className={classNames(
                'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                enhancingPrompt || promptEnhanced
                  ? 'bg-accent/20 text-accent'
                  : 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary hover:text-accent hover:bg-accent/10',
                (!prompt.trim() || enhancingPrompt) && 'opacity-50 cursor-not-allowed',
              )}
            >
              {enhancingPrompt ? (
                <>
                  <div className="i-svg-spinners:90-ring-with-bg w-3.5 h-3.5" />
                  <span>Enhancing…</span>
                </>
              ) : promptEnhanced ? (
                <>
                  <div className="i-ph:sparkle-bold w-3.5 h-3.5" />
                  <span>Enhanced!</span>
                </>
              ) : (
                <>
                  <div className="i-ph:magic-wand-bold w-3.5 h-3.5" />
                  <span>{d.home.enhancePrompt}</span>
                </>
              )}
            </button>

            {/* Submit */}
            <button
              type="submit"
              disabled={(!prompt.trim() && attachments.length === 0) || isSubmitting}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-accent text-white text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-accent/90 transition-colors"
            >
              {isSubmitting ? (
                <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin" />
              ) : (
                <div className="i-ph:lightning-bold w-4 h-4" />
              )}
              {d.home.buildNow}
            </button>
          </div>
        </div>

        {/* ── Build-mode chips + project launchers ─────────────────────── */}
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-2">
            {BUILD_MODES.map((m) => {
              const active = buildMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  title={m.description}
                  onClick={() => setBuildMode((cur) => (cur === m.id ? 'auto' : m.id))}
                  className={classNames(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium whitespace-nowrap transition-colors shrink-0',
                    active
                      ? 'text-white'
                      : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary',
                  )}
                  style={
                    active
                      ? { background: m.color, borderColor: m.color }
                      : undefined
                  }
                >
                  <div className={classNames(m.icon, 'w-3.5 h-3.5')} style={{ color: active ? '#fff' : m.color }} />
                  {m.label}
                </button>
              );
            })}

            {/* Direct-start launchers (route straight into their intake flow). */}
            {PROJECT_LAUNCHERS.map((l) => (
              <Link
                key={l.id}
                to={l.href}
                title={l.description}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap transition-opacity shrink-0 hover:opacity-90"
                style={{ background: l.color, borderColor: l.color, color: '#fff' }}
              >
                <div className={classNames(l.icon, 'w-3.5 h-3.5')} />
                {l.label}
                <div className="i-ph:arrow-right-bold w-3 h-3 opacity-80" />
              </Link>
            ))}
          </div>
          {buildMode !== 'auto' && (
            <p className="mt-1.5 text-xs text-novaArc-elements-textSecondary">
              <span className="font-medium" style={{ color: getBuildModeMeta(buildMode)?.color }}>
                {getBuildModeMeta(buildMode)?.label}
              </span>{' '}
              mode is active — {getBuildModeMeta(buildMode)?.description}
            </p>
          )}
        </div>
      </Form>

      {/* Teen motivational banner */}
      {isTeen && <ClientOnly>{() => <TeenBanner />}</ClientOnly>}

      {actionData?.error && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {actionData.error}
        </div>
      )}

      {/* Prompt Library Modal */}
      <ClientOnly>{() => (
        <PromptLibraryModal
          open={promptLibraryOpen}
          onClose={() => setPromptLibraryOpen(false)}
          onSelect={(content) => {
            setPrompt(content);
            setPromptLibraryOpen(false);
            if (textareaRef.current) {
              textareaRef.current.style.height = 'auto';
              textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
              textareaRef.current.focus();
            }
          }}
        />
      )}</ClientOnly>

      {/* ── Low-content prompt confirmation ──────────────────────────── */}
      {showLowContentDialog && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          onClick={() => setShowLowContentDialog(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="i-ph:warning-bold mt-0.5 text-xl text-amber-400" />
              <div>
                <h2 className="text-base font-semibold text-novaArc-elements-textPrimary">
                  Your prompt needs more detail
                </h2>
                <p className="mt-1 text-sm text-novaArc-elements-textSecondary">
                  {lowContentReason || 'This prompt is light on detail.'} It&apos;s too thin to build a great result
                  right away. Let NovaArc plan it with you — answer a couple of quick questions so the AI builds
                  exactly what you have in mind. You can also enhance the prompt instead.
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-3">
              <button
                type="button"
                onClick={handleSwitchToPlanThenBuild}
                className="flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-accent/20 transition-colors hover:bg-accent/90"
              >
                <div className="i-ph:list-checks-bold w-4 h-4" />
                Plan it first (recommended)
              </button>
              <button
                type="button"
                onClick={handleEnhanceThenBuild}
                className="flex items-center justify-center gap-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 px-4 py-2.5 text-sm font-medium text-novaArc-elements-textPrimary transition-colors hover:border-accent/40"
              >
                <div className="i-ph:sparkle-bold w-4 h-4" />
                Enhance &amp; build
              </button>
              <button
                type="button"
                onClick={handleBuildAnyway}
                className="self-center text-xs font-medium text-novaArc-elements-textTertiary underline-offset-2 transition-colors hover:text-novaArc-elements-textSecondary hover:underline"
              >
                Build anyway with my short prompt
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function getTimeOfDay(): string {
  const h = new Date().getHours();
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  return 'evening';
}

// ── Default export (dual-mode router) ────────────────────────────────────

export default function HomeRoute() {
  const data = useLoaderData<typeof loader>();
  return data.authenticated ? <HomeDashboard /> : <LandingPageFull />;
}
