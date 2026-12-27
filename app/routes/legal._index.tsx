/**
 * legal._index.tsx — Legal hub page (route: /legal)
 */
import type { MetaFunction } from '@remix-run/cloudflare';
import { Link } from '@remix-run/react';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Legal | NovaArc' },
  { name: 'description', content: 'Legal documents and policies for NovaArc.' },
];

const LEGAL_LINKS = [
  {
    href: '/legal/terms',
    title: 'Terms of Service',
    description: 'The terms and conditions governing your use of NovaArc.',
    icon: 'i-ph:file-text',
  },
  {
    href: '/legal/privacy',
    title: 'Privacy Policy',
    description: 'How we collect, use, and protect your personal data.',
    icon: 'i-ph:shield-check',
  },
  {
    href: '/legal/cookies',
    title: 'Cookie Policy',
    description: 'Information about how we use cookies and similar technologies.',
    icon: 'i-ph:cookie',
  },
];

export default function LegalIndex() {
  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      <main className="max-w-3xl mx-auto px-6 py-16">
        <header className="mb-10">
          <h1 className="text-3xl font-bold mb-2">Legal</h1>
          <p className="text-novaArc-elements-textSecondary">
            Review our policies and legal documents below.
          </p>
        </header>

        <div className="space-y-4">
          {LEGAL_LINKS.map((link) => (
            <Link
              key={link.href}
              to={link.href}
              className="flex items-center gap-4 p-5 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 hover:border-accent/40 transition-colors group"
            >
              <div className={`${link.icon} w-6 h-6 text-accent flex-shrink-0`} />
              <div>
                <p className="font-medium text-novaArc-elements-textPrimary group-hover:text-accent transition-colors">
                  {link.title}
                </p>
                <p className="text-sm text-novaArc-elements-textSecondary mt-0.5">
                  {link.description}
                </p>
              </div>
              <div className="i-ph:arrow-right ml-auto w-4 h-4 text-novaArc-elements-textSecondary group-hover:text-accent transition-colors" />
            </Link>
          ))}
        </div>

        <p className="mt-10 text-sm text-novaArc-elements-textSecondary">
          Questions? Contact us at{' '}
          <a href="mailto:legal@novaarc.app" className="text-accent hover:underline">
            legal@novaarc.app
          </a>
          .
        </p>
      </main>
    </div>
  );
}
