/**
 * LandingPage.tsx — Rich public landing page for unauthenticated visitors.
 *
 * Design: NovaArc brand identity.
 * Color: Purple gradient palette.
 * Social: Instagram + LinkedIn only.
 *
 * Sections:
 *  1. Sticky nav (Instagram + LinkedIn)
 *  2. Hero + Composer
 *  3. Trusted by logo strip
 *  4. "Empowering product builders" — glowing orb
 *  5. "The best model, every time" — interactive model card
 *  6. Stats diptych — 98% errors / 1000× scale
 *  7. "Build with your design system" — design token cards
 *  8. "Everything you need to scale" — 6-card infra grid
 *  9. "Whatever your role" — persona cards with mock UIs
 * 10. CTA with arc glow + composer
 * 11. Footer
 * 12. Login modal
 */
import { Link } from '@remix-run/react';
import { useState, useRef } from 'react';

// ── Brand palette ─────────────────────────────────────────────────────────────
const P = {
  accent: '#A855F7',
  accentLight: '#C084FC',
  accentLighter: '#E0AAFF',
  accentDark: '#7C3AED',
  glow: 'rgba(168,85,247,0.18)',
  glowMid: 'rgba(168,85,247,0.10)',
  glowFaint: 'rgba(168,85,247,0.05)',
  border: 'rgba(168,85,247,0.22)',
  borderFaint: 'rgba(255,255,255,0.07)',
};

const GRADIENT_TEXT: React.CSSProperties = {
  background: `linear-gradient(100deg, ${P.accent} 0%, ${P.accentLighter} 100%)`,
  WebkitBackgroundClip: 'text',
  WebkitTextFillColor: 'transparent',
  backgroundClip: 'text',
};

const BTN_PRIMARY: React.CSSProperties = {
  background: `linear-gradient(135deg, ${P.accentDark} 0%, ${P.accent} 100%)`,
};

// ── SVG helpers ───────────────────────────────────────────────────────────────

function InstagramSVG({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/>
    </svg>
  );
}

function LinkedInSVG({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
    </svg>
  );
}

function GoogleSVG() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  );
}

// ── Gradient text helper ──────────────────────────────────────────────────────

function Accent({ children }: { children: React.ReactNode }) {
  return (
    <em className="not-italic" style={GRADIENT_TEXT}>
      {children}
    </em>
  );
}

// ── Composer box ──────────────────────────────────────────────────────────────

function Composer({
  placeholder = 'Describe what you want to build...',
  onNeedAuth,
}: {
  placeholder?: string;
  onNeedAuth: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [planMode, setPlanMode] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setPrompt(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${e.target.scrollHeight}px`;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim()) return;
    onNeedAuth();
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="w-full max-w-2xl rounded-2xl overflow-hidden transition-shadow"
      style={{
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid rgba(255,255,255,0.1)',
      }}
    >
      <div className="flex items-start gap-2 px-4 pt-4 pb-2">
        <button
          type="button"
          aria-label="Attach"
          className="mt-0.5 flex-shrink-0 w-7 h-7 flex items-center justify-center rounded-lg border border-white/10 text-gray-400 hover:text-white hover:border-white/20 transition-colors text-base"
        >
          +
        </button>
        <textarea
          ref={textareaRef}
          value={prompt}
          onChange={handleChange}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (prompt.trim()) onNeedAuth();
            }
          }}
          placeholder={placeholder}
          rows={3}
          className="flex-1 resize-none bg-transparent text-sm text-white placeholder:text-gray-500 focus:outline-none leading-relaxed"
        />
      </div>
      <div className="flex items-center gap-3 px-3 pb-3 pt-1">
        <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer select-none">
          <span
            role="switch"
            aria-checked={planMode}
            onClick={() => setPlanMode((v) => !v)}
            className="relative w-8 h-4 rounded-full transition-colors cursor-pointer"
            style={{ background: planMode ? P.accent : 'rgba(255,255,255,0.12)' }}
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
          className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-40 disabled:cursor-not-allowed transition-opacity"
          style={BTN_PRIMARY}
        >
          Build now →
        </button>
      </div>
    </form>
  );
}

// ── Login modal ───────────────────────────────────────────────────────────────

function LoginModal({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="relative w-full max-w-sm mx-4 rounded-2xl p-8"
        style={{ background: '#111', border: `1px solid ${P.border}` }}
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 w-7 h-7 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors text-xl leading-none"
          aria-label="Close"
        >
          ×
        </button>
        <div className="text-center mb-6">
          <p className="text-3xl font-bold mb-1" style={GRADIENT_TEXT}>
            NovaArc
          </p>
          <p className="text-sm text-gray-400 leading-relaxed">
            Sign in or create an account to start building with AI.
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <Link
            to="/login"
            className="flex items-center gap-3 w-full px-4 py-3 rounded-xl border border-white/10 text-sm text-white hover:bg-white/5 transition-colors"
          >
            <GoogleSVG />
            Sign in with Google
          </Link>
          <Link
            to="/login"
            className="flex items-center justify-center w-full px-4 py-3 rounded-xl text-sm font-semibold text-white transition-colors"
            style={BTN_PRIMARY}
          >
            Sign in with email
          </Link>
        </div>
        <p className="text-xs text-gray-600 text-center mt-5 leading-relaxed">
          By signing in you accept the{' '}
          <a href="/legal/terms" className="underline hover:text-gray-400">
            Terms of Service
          </a>{' '}
          and{' '}
          <a href="/legal/privacy" className="underline hover:text-gray-400">
            Privacy Policy
          </a>
          .
        </p>
      </div>
    </div>
  );
}

// ── Trusted by ────────────────────────────────────────────────────────────────

function TrustedBy() {
  const companies = ['Accenture', 'Google', 'Intel', 'Meta', 'Salesforce', 'Shopify', 'Stripe'];
  return (
    <section className="py-12 px-6">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-gray-600 text-center mb-8">
        The #1 Professional AI Build Tool Trusted By
      </p>
      <div className="flex flex-wrap justify-center gap-x-12 gap-y-4 max-w-4xl mx-auto">
        {companies.map((c) => (
          <span
            key={c}
            className="text-sm font-semibold text-gray-600 hover:text-gray-400 transition-colors tracking-wide"
          >
            {c}
          </span>
        ))}
      </div>
    </section>
  );
}

// ── Empowering section with orb ───────────────────────────────────────────────

function EmpoweringSection() {
  return (
    <section className="relative py-24 px-6 overflow-hidden">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-full"
        style={{
          background: `radial-gradient(ellipse 60% 80% at 50% 30%, ${P.glow} 0%, transparent 70%)`,
        }}
      />
      <div className="relative max-w-4xl mx-auto text-center">
        {/* Orb */}
        <div className="flex justify-center mb-10">
          <div className="relative">
            <div
              className="absolute left-1/2 -translate-x-px -top-16 h-16 w-px"
              style={{ background: `linear-gradient(to bottom, transparent, ${P.accentLight})` }}
            />
            <div
              className="w-5 h-5 rounded-full relative z-10"
              style={{
                background: P.accentLight,
                boxShadow: `0 0 20px 8px ${P.glow}, 0 0 60px 24px ${P.glowMid}`,
              }}
            />
          </div>
        </div>

        <h2 className="text-4xl sm:text-5xl font-bold leading-tight mb-6">
          Empowering product builders
          <br />
          with the <Accent>most powerful coding agents</Accent>
        </h2>
        <p className="text-lg text-gray-400 max-w-xl mx-auto">
          NovaArc does the heavy lifting for you, so you can focus on your vision instead of
          fighting errors.
        </p>
      </div>
    </section>
  );
}

// ── Model selector card ───────────────────────────────────────────────────────

function ModelSection() {
  const [active, setActive] = useState<'standard' | 'max'>('standard');
  const specs = {
    standard: { speed: 'High', intelligence: 'High', cost: 'Balanced', label: 'Recommended for general development.', badge: 'All users' },
    max: { speed: 'Max', intelligence: 'Max', cost: 'Premium', label: 'Best for complex, production-grade tasks.', badge: 'Pro only' },
  } as const;
  const spec = specs[active];

  return (
    <section className="py-6 px-6">
      <div
        className="max-w-4xl mx-auto rounded-2xl p-8 md:p-12"
        style={{ background: 'rgba(255,255,255,0.03)', border: `1px solid ${P.borderFaint}` }}
      >
        <div className="grid md:grid-cols-2 gap-10 items-center">
          <div>
            <h3 className="text-2xl font-bold text-white mb-3">
              The best model, <Accent>every time</Accent>
            </h3>
            <p className="text-gray-400 text-sm leading-relaxed">
              NovaArc automatically routes to the right model for each task, balancing quality and
              cost. No more juggling platforms or guessing which agent to use.
            </p>
          </div>

          <div className="rounded-xl overflow-hidden" style={{ border: `1px solid ${P.borderFaint}` }}>
            <div className="px-4 py-3" style={{ background: 'rgba(255,255,255,0.04)' }}>
              <p className="text-xs font-semibold text-gray-400 mb-2">NovaArc Agent</p>
              {(['standard', 'max'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setActive(m)}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm mb-1 transition-colors"
                  style={
                    active === m
                      ? { background: 'rgba(168,85,247,0.15)', border: `1px solid ${P.border}` }
                      : { background: 'transparent', border: '1px solid transparent' }
                  }
                >
                  <span className="flex items-center gap-2 font-medium text-white capitalize">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ background: active === m ? P.accent : 'rgba(255,255,255,0.2)' }}
                    />
                    {m.charAt(0).toUpperCase() + m.slice(1)}
                  </span>
                  <span
                    className="text-xs px-2 py-0.5 rounded-full"
                    style={
                      m === 'max'
                        ? { background: 'rgba(168,85,247,0.2)', color: P.accentLight }
                        : { background: 'rgba(255,255,255,0.08)', color: '#9ca3af' }
                    }
                  >
                    {specs[m].badge}
                  </span>
                </button>
              ))}
            </div>
            <div className="px-4 py-4" style={{ background: 'rgba(0,0,0,0.3)' }}>
              <p className="text-xs text-gray-500 mb-4">{spec.label}</p>
              {[
                { label: 'Speed', value: spec.speed },
                { label: 'Intelligence', value: spec.intelligence },
                { label: 'Token cost', value: spec.cost },
              ].map(({ label, value }) => (
                <div key={label} className="flex items-center justify-between py-1.5">
                  <span className="text-xs text-gray-500">{label}</span>
                  <span className="text-xs font-semibold text-white">{value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Stats diptych ─────────────────────────────────────────────────────────────

function StatsSection() {
  return (
    <section className="py-6 px-6">
      <div className="max-w-4xl mx-auto grid md:grid-cols-2 gap-4">
        {/* 98% */}
        <div
          className="rounded-2xl p-10 flex flex-col items-center justify-center text-center"
          style={{ background: 'rgba(255,255,255,0.03)', border: `1px solid ${P.borderFaint}` }}
        >
          <div className="text-8xl font-black mb-2" style={GRADIENT_TEXT}>
            98%
          </div>
          <p className="text-gray-400 text-sm font-medium mb-4">less errors</p>
          <p className="text-xs text-gray-600 leading-relaxed max-w-xs">
            NovaArc automatically tests, refactors, and iterates — reducing errors so you keep
            building instead of fixing.
          </p>
        </div>

        {/* 1000x */}
        <div
          className="rounded-2xl p-8 flex flex-col"
          style={{ background: 'rgba(255,255,255,0.03)', border: `1px solid ${P.borderFaint}` }}
        >
          <h3 className="text-xl font-bold text-white mb-3">
            Build <Accent>big</Accent> without breaking
          </h3>
          <p className="text-sm text-gray-400 leading-relaxed mb-6">
            NovaArc handles{' '}
            <strong className="text-white">projects 1,000× larger</strong> than before. Improved
            context management handles complexity and keeps your projects running smoothly.
          </p>
          <div className="flex-1 flex items-end justify-center gap-2 overflow-hidden h-16">
            {[35, 55, 40, 75, 60, 100, 80].map((h, i) => (
              <div
                key={i}
                className="flex-1 rounded-t-sm"
                style={{
                  height: `${h}%`,
                  background:
                    i === 5
                      ? `linear-gradient(to top, ${P.accentDark}, ${P.accentLight})`
                      : 'rgba(255,255,255,0.07)',
                }}
              />
            ))}
          </div>
          <div className="text-4xl font-black mt-3" style={GRADIENT_TEXT}>
            1000×
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Design system section ─────────────────────────────────────────────────────

function DesignSystemSection() {
  const colorSamples = [
    { bg: '#A855F7', label: 'Primary' },
    { bg: '#7C3AED', label: 'Dark' },
    { bg: '#E0AAFF', label: 'Light' },
    { bg: '#0A0A0A', label: 'Base' },
  ];

  return (
    <section
      className="py-20 px-6 my-6 mx-auto max-w-4xl rounded-2xl overflow-hidden"
      style={{
        background:
          'linear-gradient(135deg, rgba(12,8,20,1) 0%, rgba(28,10,48,1) 50%, rgba(12,8,20,1) 100%)',
        border: `1px solid ${P.border}`,
      }}
    >
      <div className="text-center mb-10">
        <div className="flex justify-center gap-2 mb-5">
          {colorSamples.map(({ bg }) => (
            <div
              key={bg}
              className="w-4 h-4 rounded-full border border-white/20"
              style={{ background: bg }}
            />
          ))}
        </div>
        <h2 className="text-3xl sm:text-4xl font-bold text-white mb-3">
          Build with <Accent>your</Accent> design system
        </h2>
        <p className="text-gray-400 text-sm max-w-sm mx-auto">
          Stop building from scratch. Start building on-brand.
        </p>
      </div>

      <div className="flex flex-wrap justify-center gap-4 px-4">
        {/* Component mock */}
        <div
          className="rounded-xl p-5 w-36 flex-shrink-0"
          style={{ background: 'rgba(255,255,255,0.04)', border: '1px dashed rgba(168,85,247,0.4)' }}
        >
          {[false, true, true].map((checked, i) => (
            <div key={i} className="flex items-center gap-2 mb-2">
              <div
                className="w-4 h-4 rounded flex items-center justify-center text-[9px] text-white border"
                style={
                  checked
                    ? { background: P.accent, borderColor: P.accent }
                    : { background: 'transparent', borderColor: 'rgba(255,255,255,0.2)' }
                }
              >
                {checked ? '✓' : ''}
              </div>
              <div className="h-1.5 flex-1 rounded-full bg-white/10" />
            </div>
          ))}
          <div className="flex items-center gap-2 mt-3">
            <div className="relative w-8 h-4 rounded-full bg-white/10">
              <div className="absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white/50" />
            </div>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <div className="relative w-8 h-4 rounded-full" style={{ background: P.accent }}>
              <div className="absolute top-0.5 right-0.5 w-3 h-3 rounded-full bg-white" />
            </div>
          </div>
        </div>

        {/* Color swatches */}
        <div className="grid grid-cols-2 gap-2 w-48 flex-shrink-0">
          {colorSamples.map(({ bg, label }) => (
            <div
              key={label}
              className="rounded-xl h-16 flex items-end p-2"
              style={{ background: bg, border: '1px solid rgba(255,255,255,0.08)' }}
            >
              <span className="text-[9px] font-bold text-white/70">{label}</span>
            </div>
          ))}
        </div>

        {/* Typography */}
        <div
          className="rounded-xl p-5 flex-1 min-w-[180px]"
          style={{ background: 'rgba(255,255,255,0.04)', border: '1px dashed rgba(168,85,247,0.4)' }}
        >
          {[
            { tag: 'H1', text: 'Build without Boundaries', size: 'text-xl font-bold', col: 'text-white' },
            { tag: 'H2', text: 'Build without Boundaries', size: 'text-base font-semibold', col: 'text-gray-300' },
            { tag: 'H3', text: 'Build without Boundaries', size: 'text-sm font-medium', col: 'text-gray-500' },
          ].map(({ tag, text, size, col }) => (
            <div key={tag} className="flex items-baseline gap-3 mb-3">
              <span className="text-xs text-gray-600 w-5 flex-shrink-0">{tag}</span>
              <span className={`${size} ${col} leading-tight`}>{text}</span>
            </div>
          ))}
          <div className="mt-2 flex items-center gap-2">
            <div
              className="rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
              style={BTN_PRIMARY}
            >
              Button
            </div>
            <div className="rounded-lg px-3 py-1.5 text-xs font-semibold text-gray-300 border border-white/10">
              Button
            </div>
          </div>
        </div>
      </div>

      <p className="text-center text-xs text-gray-500 mt-8">
        Use your team's components and brand guidelines to build for production
      </p>
    </section>
  );
}

// ── Infra / features grid ─────────────────────────────────────────────────────

function InfraSection() {
  const cards = [
    {
      title: 'Unlimited databases',
      desc: 'Provision instant SQLite/Postgres databases per project. Zero config, zero cold starts.',
      visual: (
        <div className="flex justify-center my-4">
          <div
            className="w-20 h-20 rounded-full flex items-center justify-center text-3xl"
            style={{
              background: `radial-gradient(circle, ${P.accentDark} 0%, rgba(12,8,20,1) 80%)`,
              boxShadow: `0 0 40px 10px ${P.glowMid}`,
            }}
          >
            ∞
          </div>
        </div>
      ),
    },
    {
      title: 'Enterprise-grade',
      desc: 'SOC 2 compliant. End-to-end encrypted. Audit logs, SSO, and custom SLAs for your org.',
      visual: (
        <div className="flex justify-center my-4">
          <div
            className="w-14 h-20 rounded-xl relative"
            style={{
              background: `linear-gradient(to bottom right, ${P.accentDark}, ${P.accentLight})`,
              boxShadow: `0 0 30px 5px ${P.glowMid}`,
            }}
          >
            <div
              className="absolute inset-0 rounded-xl"
              style={{ background: 'linear-gradient(135deg, rgba(255,255,255,0.15) 0%, transparent 60%)' }}
            />
          </div>
        </div>
      ),
    },
    {
      title: 'User management & auth',
      desc: 'Add login in one sentence. OAuth, magic links, and session management — all built in.',
      visual: (
        <div className="flex justify-center my-4">
          <div
            className="w-14 h-14 rounded-full flex items-center justify-center text-2xl"
            style={{ background: 'rgba(168,85,247,0.1)', boxShadow: `0 0 30px 8px ${P.glow}`, border: `2px solid ${P.border}` }}
          >
            🔒
          </div>
        </div>
      ),
    },
    {
      title: 'SEO from day one',
      desc: 'Auto-generated meta tags, sitemaps, and structured data — ranks from the first deploy.',
      visual: (
        <div className="flex justify-center items-center my-4">
          <div
            className="w-14 h-14 rounded-full flex items-center justify-center text-xs font-black text-white"
            style={{
              background: `conic-gradient(${P.accent} 0% 95%, rgba(255,255,255,0.08) 95%)`,
              boxShadow: `0 0 20px 4px ${P.glowMid}`,
            }}
          >
            100
          </div>
        </div>
      ),
    },
    {
      title: 'Hosting & custom domains',
      desc: 'Deploy to a global edge network in seconds. Bring your own domain instantly.',
      visual: (
        <div className="flex justify-center my-4">
          <div
            className="rounded-xl px-5 py-2 text-sm font-bold text-white"
            style={{ ...BTN_PRIMARY, boxShadow: `0 0 20px 4px ${P.glowMid}` }}
          >
            Publish →
          </div>
        </div>
      ),
    },
    {
      title: 'Real-time analytics',
      desc: 'Page views, funnels, and performance metrics — no third-party scripts, no data leaks.',
      visual: (
        <div className="flex items-end justify-center gap-1 my-4 h-14">
          {[25, 45, 35, 65, 55, 85, 70].map((h, i) => (
            <div
              key={i}
              className="flex-1 rounded-t-sm"
              style={{
                height: `${h}%`,
                background:
                  i >= 4
                    ? `linear-gradient(to top, ${P.accentDark}, ${P.accentLight})`
                    : 'rgba(255,255,255,0.07)',
              }}
            />
          ))}
        </div>
      ),
    },
  ] as const;

  return (
    <section className="py-20 px-6">
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-14">
          <h2 className="text-3xl sm:text-4xl font-bold text-white mb-4">
            Everything you need to scale
            <br />
            <Accent>Built in.</Accent>
          </h2>
          <p className="text-gray-400 max-w-lg mx-auto text-sm leading-relaxed">
            Stop stitching together platforms. NovaArc gives you enterprise-grade backend
            infrastructure including hosting, databases, auth, and more.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map(({ title, desc, visual }) => (
            <div
              key={title}
              className="rounded-2xl p-6 flex flex-col hover:scale-[1.02] transition-transform"
              style={{ background: 'rgba(255,255,255,0.03)', border: `1px solid ${P.borderFaint}` }}
            >
              {visual}
              <h3 className="text-sm font-semibold text-white mb-1.5">{title}</h3>
              <p className="text-xs text-gray-500 leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Personas section ──────────────────────────────────────────────────────────

function PersonasSection() {
  const personas = [
    {
      role: 'Product managers',
      desc: 'Go from insight to prototype in hours and test ideas with your team before the day is over.',
      mockUI: (
        <div
          className="rounded-xl overflow-hidden mt-5"
          style={{ background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <div className="px-3 py-2 border-b border-white/5">
            <p className="text-[10px] font-semibold text-gray-300">Version history</p>
            <p className="text-[9px] text-gray-600">Review changes, revert to a version.</p>
          </div>
          <div className="px-3 py-2">
            <p className="text-[9px] text-gray-600 mb-1 uppercase tracking-wider">Bookmarked (1)</p>
            <div className="rounded-lg bg-white/5 px-2 py-1.5">
              <p className="text-[10px] text-white font-medium">Landing page working</p>
              <div className="flex items-center gap-1 mt-0.5">
                <div className="w-1.5 h-1.5 rounded-full bg-green-400" />
                <p className="text-[9px] text-gray-500">Published · Jun 7</p>
              </div>
            </div>
          </div>
        </div>
      ),
    },
    {
      role: 'Entrepreneurs',
      desc: 'Launch a full business in days, not months. From landing page to product — all in one flow.',
      mockUI: (
        <div
          className="rounded-xl overflow-hidden mt-5"
          style={{ background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <div className="px-3 py-2 border-b border-white/5">
            <p className="text-[10px] font-semibold text-gray-300">Publish your project</p>
          </div>
          <div className="px-3 py-2 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px]">🌐</span>
              <p className="text-[10px] font-mono" style={{ color: P.accentLight }}>
                https://novaarc.app/my-app
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-2 h-2 rounded-full bg-green-400" />
              <p className="text-[10px] text-gray-400">Up to date · 1 min ago</p>
            </div>
            <div
              className="mt-2 w-full rounded-lg py-1.5 text-center text-[10px] font-semibold text-white"
              style={BTN_PRIMARY}
            >
              Update
            </div>
          </div>
        </div>
      ),
    },
    {
      role: 'Marketers',
      desc: 'Spin up high-performing campaign pages in hours, with SEO and hosting built in.',
      mockUI: (
        <div
          className="rounded-xl overflow-hidden mt-5"
          style={{ background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <div className="px-3 py-2 border-b border-white/5">
            <p className="text-[10px] font-semibold text-gray-300">Unique visitors</p>
          </div>
          <div className="px-3 py-3 flex items-end gap-1 h-16">
            {[20, 35, 28, 50, 42, 68, 80, 72, 90, 85].map((h, i) => (
              <div
                key={i}
                className="flex-1 rounded-t-sm"
                style={{
                  height: `${h}%`,
                  background:
                    i >= 7
                      ? `linear-gradient(to top, ${P.accentDark}, ${P.accentLight})`
                      : 'rgba(168,85,247,0.15)',
                }}
              />
            ))}
          </div>
        </div>
      ),
    },
    {
      role: 'Agencies',
      desc: 'Multiply your impact: deliver more projects, faster, without scaling headcount.',
      mockUI: (
        <div className="grid grid-cols-2 gap-1 mt-5">
          {[
            { bg: '#1a0d2e', t: 'We craft extraordinary digital experiences' },
            { bg: '#0d1a0d', t: 'AI Prompts · 500K+' },
            { bg: '#2d1a0d', t: "Learn Like You're Chatting With A Smart Friend" },
            { bg: '#0d0d1a', t: 'Modern Tech Solutions' },
          ].map(({ bg, t }, i) => (
            <div
              key={i}
              className="rounded-lg p-2 flex items-end h-14"
              style={{ background: bg, border: '1px solid rgba(255,255,255,0.06)' }}
            >
              <p className="text-[8px] text-white/70 leading-tight">{t}</p>
            </div>
          ))}
        </div>
      ),
    },
    {
      role: 'Students & builders',
      desc: 'Learn by doing. Take ideas from class or side projects and turn them into fully working apps.',
      mockUI: (
        <div
          className="rounded-xl overflow-hidden mt-5"
          style={{ background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          <div className="px-3 py-2 border-b border-white/5">
            <p className="text-[10px] font-semibold text-gray-300">Plan</p>
          </div>
          <div className="px-3 py-2 space-y-1.5">
            {[
              'Analyze current project structure',
              'Design component structure',
              'Create data types and interfaces',
              'Implement state management',
            ].map((step) => (
              <div key={step} className="flex items-center gap-1.5">
                <div
                  className="w-3 h-3 rounded-full flex items-center justify-center flex-shrink-0 text-[8px]"
                  style={{ background: 'rgba(168,85,247,0.3)', color: P.accentLight }}
                >
                  ✓
                </div>
                <p className="text-[9px] text-gray-400">{step}</p>
              </div>
            ))}
          </div>
        </div>
      ),
    },
  ] as const;

  return (
    <section className="py-20 px-6">
      <div className="max-w-5xl mx-auto">
        <div className="text-center mb-14">
          <p className="text-gray-500 text-sm mb-2">Whatever your role</p>
          <h2 className="text-3xl sm:text-4xl font-bold text-white">
            NovaArc gives you <Accent>superpowers</Accent>
          </h2>
          <p className="text-gray-400 text-sm mt-3 max-w-md mx-auto">
            From idea to live product, NovaArc adapts to the way you work — turning every vision
            into something real &amp; fast.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {personas.map(({ role, desc, mockUI }) => (
            <div
              key={role}
              className="rounded-2xl p-6 flex flex-col hover:scale-[1.01] transition-transform"
              style={{ background: 'rgba(255,255,255,0.03)', border: `1px solid ${P.borderFaint}` }}
            >
              <h3 className="font-bold text-white text-base">{role}</h3>
              <p className="text-sm text-gray-400 mt-1.5 leading-relaxed">{desc}</p>
              {mockUI}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── CTA with arc glow ─────────────────────────────────────────────────────────

function CTASection({ onNeedAuth }: { onNeedAuth: () => void }) {
  return (
    <section className="relative py-24 px-6 overflow-hidden">
      {/* Arc glow */}
      <div
        className="pointer-events-none absolute left-1/2 bottom-0 -translate-x-1/2 w-full h-80"
        style={{
          background: `radial-gradient(ellipse 80% 60% at 50% 100%, ${P.glow} 0%, transparent 70%)`,
        }}
      />
      <div
        className="pointer-events-none absolute left-1/2 bottom-0 -translate-x-1/2 w-[90%] h-32 rounded-full"
        style={{ background: P.accentLight, filter: 'blur(60px)', opacity: 0.15 }}
      />

      <div className="relative max-w-2xl mx-auto text-center">
        <h2 className="text-3xl sm:text-4xl font-bold text-white mb-2">
          Ready to build something <Accent>amazing</Accent>?
        </h2>
        <p className="text-gray-400 mb-8 text-sm">
          Try it out and start building for free
        </p>
        <Composer
          placeholder="Let's build a data visualization tool for..."
          onNeedAuth={onNeedAuth}
        />
        <p className="text-xs text-gray-700 mt-4">
          No credit card required · Free forever plan available
        </p>
      </div>
    </section>
  );
}

// ── Footer ────────────────────────────────────────────────────────────────────

function Footer() {
  const cols = [
    {
      heading: 'Resources',
      links: [
        { label: 'Pricing', href: '/pricing' },
        { label: 'Resources', href: '/resources' },
        { label: 'Support', href: '/help' },
      ],
    },
    {
      heading: 'Company',
      links: [
        { label: 'About', href: '/about' },
        { label: 'Careers', href: '/careers' },
        { label: 'Enterprise', href: '/enterprise' },
        { label: 'Privacy', href: '/legal/privacy' },
        { label: 'Terms', href: '/legal/terms' },
      ],
    },
    {
      heading: 'Social',
      links: [
        { label: 'Instagram', href: 'https://instagram.com/novaarc' },
        { label: 'LinkedIn', href: 'https://linkedin.com/company/novaarc' },
      ],
    },
  ];

  return (
    <footer className="px-6 pt-14 pb-8" style={{ borderTop: `1px solid ${P.borderFaint}` }}>
      <div className="max-w-5xl mx-auto">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 mb-10">
          {/* Brand */}
          <div className="col-span-2 md:col-span-1">
            <span className="text-base font-bold" style={GRADIENT_TEXT}>
              NovaArc
            </span>
            <p className="text-xs text-gray-600 mt-2 leading-relaxed">
              Build apps &amp; websites by chatting with AI.
            </p>
            <div className="flex items-center gap-3 mt-4">
              <a
                href="https://instagram.com/novaarc"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Instagram"
                className="text-gray-600 hover:text-white transition-colors"
              >
                <InstagramSVG size={18} />
              </a>
              <a
                href="https://linkedin.com/company/novaarc"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="LinkedIn"
                className="text-gray-600 hover:text-white transition-colors"
              >
                <LinkedInSVG size={18} />
              </a>
            </div>
          </div>

          {cols.map((col) => (
            <div key={col.heading}>
              <h4 className="text-xs font-semibold uppercase tracking-widest text-gray-600 mb-3">
                {col.heading}
              </h4>
              <ul className="space-y-2">
                {col.links.map((l) => {
                  const external = l.href.startsWith('http');
                  return (
                    <li key={l.label}>
                      {external ? (
                        <a
                          href={l.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-gray-500 hover:text-gray-300 transition-colors flex items-center gap-1"
                        >
                          {l.label} <span className="text-gray-700">↗</span>
                        </a>
                      ) : (
                        <Link
                          to={l.href}
                          className="text-xs text-gray-500 hover:text-gray-300 transition-colors"
                        >
                          {l.label}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        <div
          className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-6"
          style={{ borderTop: `1px solid ${P.borderFaint}` }}
        >
          <p className="text-xs text-gray-700">
            © {new Date().getFullYear()} NovaFekra FZC. Open source under Apache-2.0.
          </p>
          <div className="flex items-center gap-4 text-xs text-gray-700">
            <Link to="/legal/privacy" className="hover:text-gray-400 transition-colors">
              Privacy
            </Link>
            <Link to="/legal/terms" className="hover:text-gray-400 transition-colors">
              Terms
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

const NAV_LINKS = [
  { label: 'Enterprise', href: '/enterprise' },
  { label: 'Resources', href: '/resources' },
  { label: 'Careers', href: '/careers' },
  { label: 'Pricing', href: '/pricing' },
];

export function LandingPage() {
  const [showModal, setShowModal] = useState(false);
  const openModal = () => setShowModal(true);

  return (
    <div className="min-h-screen overflow-x-hidden text-white" style={{ background: '#0A0A0A' }}>
      {/* Background top glow */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-[60vh] z-0"
        style={{
          background: `radial-gradient(ellipse 70% 50% at 50% -10%, ${P.glow} 0%, transparent 70%)`,
        }}
      />

      {/* ── Sticky Nav ─────────────────────────────────────────── */}
      <header
        className="relative z-30 flex items-center justify-between px-6 py-4 max-w-7xl mx-auto"
        style={{
          position: 'sticky',
          top: 0,
          background: 'rgba(10,10,10,0.85)',
          backdropFilter: 'blur(12px)',
          borderBottom: `1px solid ${P.borderFaint}`,
        }}
      >
        <Link to="/" className="text-xl font-bold tracking-tight">
          Nova<em className="not-italic" style={GRADIENT_TEXT}>Arc</em>
        </Link>

        <nav className="hidden md:flex items-center gap-6 text-sm text-gray-400">
          {NAV_LINKS.map(({ label, href }) => (
            <Link key={label} to={href} className="hover:text-white transition-colors">
              {label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <a
            href="https://instagram.com/novaarc"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Instagram"
            className="text-gray-500 hover:text-white transition-colors"
          >
            <InstagramSVG size={18} />
          </a>
          <a
            href="https://linkedin.com/company/novaarc"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="LinkedIn"
            className="text-gray-500 hover:text-white transition-colors"
          >
            <LinkedInSVG size={18} />
          </a>
          <Link
            to="/login"
            className="text-sm text-gray-300 hover:text-white transition-colors px-3 py-1.5"
          >
            Sign in
          </Link>
          <Link
            to="/signup"
            className="text-sm font-semibold px-4 py-1.5 rounded-full text-white transition-opacity hover:opacity-90"
            style={BTN_PRIMARY}
          >
            Get started
          </Link>
        </div>
      </header>

      {/* ── Hero ───────────────────────────────────────────────── */}
      <section className="relative z-10 flex flex-col items-center text-center px-6 pt-20 pb-10">
        <div
          className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest mb-6 px-3 py-1.5 rounded-full border"
          style={{ color: P.accentLight, borderColor: P.border, background: P.glowFaint }}
        >
          <span>✦</span> The #1 AI Builder Platform
        </div>

        <h1 className="text-5xl sm:text-6xl lg:text-7xl font-bold tracking-tight leading-[1.08] mb-5 max-w-4xl">
          What will you <Accent>build</Accent> today?
        </h1>
        <p className="text-lg text-gray-400 mb-10 max-w-md leading-relaxed">
          Create stunning apps &amp; websites by chatting with AI. From idea to deployed product
          in minutes — not months.
        </p>

        <Composer onNeedAuth={openModal} />

        <div className="flex items-center gap-3 mt-5 text-xs text-gray-600 flex-wrap justify-center">
          <span>No credit card required</span>
          <span className="w-1 h-1 rounded-full bg-gray-700" />
          <span>Free forever plan</span>
          <span className="w-1 h-1 rounded-full bg-gray-700" />
          <span>Deploy in seconds</span>
        </div>
      </section>

      {/* ── All sections ────────────────────────────────────────── */}
      <div className="relative z-10">
        <TrustedBy />
        <EmpoweringSection />
        <ModelSection />
        <StatsSection />
        <DesignSystemSection />
        <InfraSection />
        <PersonasSection />
        <CTASection onNeedAuth={openModal} />
        <Footer />
      </div>

      {showModal && <LoginModal onClose={() => setShowModal(false)} />}
    </div>
  );
}
