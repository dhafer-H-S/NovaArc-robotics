/**
 * about.tsx — About NovaArc page (route: /about)
 */
import type { MetaFunction } from '@remix-run/cloudflare';
import { Link } from '@remix-run/react';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'About | NovaArc' },
  { name: 'description', content: 'Learn about NovaArc — the AI-powered platform for building software faster.' },
];

export default function About() {
  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* Hero */}
      <section className="max-w-4xl mx-auto px-6 py-20 text-center">
        <h1 className="text-4xl sm:text-5xl font-bold mb-6 leading-tight">
          Building software should be{' '}
          <span className="text-accent">effortless</span>
        </h1>
        <p className="text-lg text-novaArc-elements-textSecondary max-w-2xl mx-auto">
          NovaArc is an AI-powered development platform that helps you turn ideas into fully functional
          software — in seconds, not days.
        </p>
      </section>

      {/* Mission */}
      <section className="max-w-3xl mx-auto px-6 pb-16">
        <div className="rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-8">
          <h2 className="text-xl font-bold mb-4">Our mission</h2>
          <p className="text-novaArc-elements-textSecondary leading-relaxed">
            We believe that the gap between an idea and working software should be as small as possible.
            NovaArc pairs state-of-the-art AI models with a full in-browser development environment,
            letting anyone — from seasoned engineers to first-time builders — ship real, production-ready
            applications without leaving their browser.
          </p>
        </div>
      </section>

      {/* Values */}
      <section className="max-w-4xl mx-auto px-6 pb-20">
        <h2 className="text-xl font-bold mb-8 text-center">What we stand for</h2>
        <div className="grid sm:grid-cols-3 gap-6">
          {[
            {
              icon: 'i-ph:lightning-bold',
              title: 'Speed',
              body: 'From idea to running app in seconds. Every second saved compounds into weeks of productivity.',
            },
            {
              icon: 'i-ph:lock-simple-bold',
              title: 'Trust',
              body: 'Your code, your data. We take security and privacy seriously at every layer of the platform.',
            },
            {
              icon: 'i-ph:users-bold',
              title: 'Collaboration',
              body: 'Built for teams. Real-time shared projects, role-based access, and workspace management.',
            },
          ].map((v) => (
            <div
              key={v.title}
              className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-6"
            >
              <div className={`${v.icon} w-7 h-7 text-accent mb-3`} />
              <h3 className="font-semibold mb-1">{v.title}</h3>
              <p className="text-sm text-novaArc-elements-textSecondary">{v.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="max-w-2xl mx-auto px-6 pb-20 text-center">
        <h2 className="text-2xl font-bold mb-4">Ready to build?</h2>
        <p className="text-novaArc-elements-textSecondary mb-8">
          Join thousands of builders who ship faster with NovaArc.
        </p>
        <div className="flex gap-4 justify-center flex-wrap">
          <Link
            to="/signup"
            className="px-6 py-3 rounded-xl bg-accent text-white font-semibold hover:bg-accent/90 transition-colors"
          >
            Get started free
          </Link>
          <Link
            to="/pricing"
            className="px-6 py-3 rounded-xl border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary font-semibold hover:bg-novaArc-elements-background-depth-2 transition-colors"
          >
            View pricing
          </Link>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-novaArc-elements-borderColor py-10">
        <div className="max-w-4xl mx-auto px-6 flex flex-wrap items-center justify-between gap-4 text-sm text-novaArc-elements-textSecondary">
          <span>© {new Date().getFullYear()} NovaArc, Inc.</span>
          <nav className="flex gap-5">
            <Link to="/legal/terms" className="hover:text-novaArc-elements-textPrimary transition-colors">Terms</Link>
            <Link to="/legal/privacy" className="hover:text-novaArc-elements-textPrimary transition-colors">Privacy</Link>
            <Link to="/pricing" className="hover:text-novaArc-elements-textPrimary transition-colors">Pricing</Link>
            <a
              href="https://linkedin.com/company/novaarc"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-novaArc-elements-textPrimary transition-colors"
            >
              LinkedIn
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
