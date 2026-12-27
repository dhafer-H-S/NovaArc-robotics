/**
 * legal.cookies.tsx — Cookie Policy page (route: /legal/cookies)
 */
import type { MetaFunction } from '@remix-run/cloudflare';
import { Link } from '@remix-run/react';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Cookie Policy | NovaArc' },
  { name: 'description', content: 'Learn how NovaArc uses cookies and similar technologies.' },
];

const LAST_UPDATED = 'May 1, 2025';

export default function CookiePolicy() {
  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      <main className="max-w-3xl mx-auto px-6 py-16">
        <header className="mb-10">
          <p className="text-sm text-novaArc-elements-textSecondary mb-2">
            <Link to="/legal" className="hover:text-accent">Legal</Link>
            {' '}/ Cookie Policy
          </p>
          <h1 className="text-3xl font-bold mb-2">Cookie Policy</h1>
          <p className="text-sm text-novaArc-elements-textSecondary">Last updated: {LAST_UPDATED}</p>
        </header>

        <div className="prose prose-invert max-w-none space-y-8 text-sm text-novaArc-elements-textSecondary leading-relaxed">
          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">1. What Are Cookies</h2>
            <p>
              Cookies are small text files placed on your device when you visit a website. They allow the site to
              remember your preferences, keep you logged in, and understand how you use the service.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">2. How We Use Cookies</h2>
            <p>NovaArc uses cookies for the following purposes:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>
                <strong className="text-novaArc-elements-textPrimary">Authentication</strong> — We use a session
                cookie to keep you signed in securely across page loads. This cookie is essential for the service to
                function.
              </li>
              <li>
                <strong className="text-novaArc-elements-textPrimary">Preferences</strong> — We store your UI
                preferences (such as theme selection) in local storage so they persist between sessions.
              </li>
              <li>
                <strong className="text-novaArc-elements-textPrimary">Analytics</strong> — We may collect anonymous
                usage data (pages visited, feature usage) to improve the product. This data does not identify you
                personally.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">3. Types of Cookies We Use</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse mt-2">
                <thead>
                  <tr className="border-b border-novaArc-elements-borderColor">
                    <th className="text-left py-2 pr-4 text-novaArc-elements-textPrimary font-semibold">Cookie</th>
                    <th className="text-left py-2 pr-4 text-novaArc-elements-textPrimary font-semibold">Type</th>
                    <th className="text-left py-2 text-novaArc-elements-textPrimary font-semibold">Purpose</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-novaArc-elements-borderColor">
                  <tr>
                    <td className="py-2 pr-4 font-mono">na_session</td>
                    <td className="py-2 pr-4">Essential</td>
                    <td className="py-2">Maintains your authenticated session</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-4 font-mono">na_prefs</td>
                    <td className="py-2 pr-4">Functional</td>
                    <td className="py-2">Stores theme and UI preferences</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-4 font-mono">_cf_*</td>
                    <td className="py-2 pr-4">Infrastructure</td>
                    <td className="py-2">Cloudflare security and performance</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">4. Third-Party Cookies</h2>
            <p>
              We do not serve third-party advertising cookies. If we integrate third-party services (such as analytics
              providers), their cookie policies will apply and we will update this page accordingly.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">5. Managing Cookies</h2>
            <p>
              You can control or delete cookies through your browser settings. Note that disabling essential cookies
              (such as the session cookie) will prevent you from signing in to NovaArc.
            </p>
            <p className="mt-2">
              Most browsers allow you to: view cookies stored on your device, delete all or specific cookies, block
              cookies from specific or all sites, and set preferences for specific websites.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">6. Changes to This Policy</h2>
            <p>
              We may update this Cookie Policy from time to time. We will post the revised version on this page with
              an updated "Last updated" date.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">7. Contact</h2>
            <p>
              If you have questions about our use of cookies, please contact us at{' '}
              <a href="mailto:privacy@novaarc.app" className="text-accent hover:underline">
                privacy@novaarc.app
              </a>
              .
            </p>
          </section>
        </div>

        <div className="mt-10 pt-6 border-t border-novaArc-elements-borderColor flex gap-4 text-sm">
          <Link to="/legal" className="text-novaArc-elements-textSecondary hover:text-accent">
            ← Back to Legal
          </Link>
          <Link to="/legal/privacy" className="text-novaArc-elements-textSecondary hover:text-accent">
            Privacy Policy →
          </Link>
        </div>
      </main>
    </div>
  );
}
