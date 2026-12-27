/**
 * legal.privacy.tsx — Privacy Policy page (route: /legal/privacy)
 */
import type { MetaFunction } from '@remix-run/cloudflare';
import { Link } from '@remix-run/react';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Privacy Policy | NovaArc' },
  { name: 'description', content: 'How NovaArc collects, uses, and protects your data.' },
];

const LAST_UPDATED = 'May 1, 2025';

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      <main className="max-w-3xl mx-auto px-6 py-16">
        <header className="mb-10">
          <h1 className="text-3xl font-bold mb-2">Privacy Policy</h1>
          <p className="text-sm text-novaArc-elements-textSecondary">Last updated: {LAST_UPDATED}</p>
        </header>

        <div className="prose prose-invert max-w-none space-y-8 text-sm text-novaArc-elements-textSecondary leading-relaxed">
          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">1. Introduction</h2>
            <p>
              NovaArc, Inc. ("NovaArc," "we," "our," or "us") is committed to protecting your privacy. This Privacy
              Policy explains how we collect, use, disclose, and safeguard your information when you use our platform
              and services (collectively, the "Service").
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">2. Information We Collect</h2>
            <ul className="list-disc pl-5 space-y-1">
              <li><strong className="text-novaArc-elements-textPrimary">Account information</strong> — name, email address, and password (hashed) when you register.</li>
              <li><strong className="text-novaArc-elements-textPrimary">Usage data</strong> — pages visited, features used, tokens consumed, and session metadata.</li>
              <li><strong className="text-novaArc-elements-textPrimary">Project content</strong> — prompts, generated code, and files stored in your projects.</li>
              <li><strong className="text-novaArc-elements-textPrimary">Payment information</strong> — processed by our payment provider; we do not store raw card data.</li>
              <li><strong className="text-novaArc-elements-textPrimary">Device &amp; log data</strong> — IP address, browser type, operating system, and error logs.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">3. How We Use Your Information</h2>
            <p>We use the information we collect to:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>Provide, operate, and maintain the Service.</li>
              <li>Process transactions and send related notices.</li>
              <li>Respond to comments, questions, and support requests.</li>
              <li>Send administrative messages and product updates (you may opt out).</li>
              <li>Monitor and analyze usage trends to improve the Service.</li>
              <li>Detect, prevent, and address technical issues and fraud.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">4. Information Sharing</h2>
            <p>
              We do not sell your personal information. We may share your data with:
            </p>
            <ul className="list-disc pl-5 space-y-1">
              <li><strong className="text-novaArc-elements-textPrimary">Service providers</strong> — cloud infrastructure, analytics, and payment processors acting on our behalf.</li>
              <li><strong className="text-novaArc-elements-textPrimary">Legal requirements</strong> — if required by law or in response to valid legal process.</li>
              <li><strong className="text-novaArc-elements-textPrimary">Business transfers</strong> — in connection with a merger, acquisition, or sale of assets.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">5. Data Retention</h2>
            <p>
              We retain your personal information for as long as your account is active or as needed to provide the
              Service. You may request deletion of your account and associated data at any time by contacting us.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">6. Security</h2>
            <p>
              We implement industry-standard technical and organizational measures to protect your information.
              However, no method of transmission over the internet is 100% secure, and we cannot guarantee absolute
              security.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">7. Your Rights</h2>
            <p>
              Depending on your jurisdiction, you may have the right to access, correct, or delete your personal data,
              object to or restrict certain processing, and request data portability. To exercise these rights, contact
              us at <a href="mailto:privacy@novaarc.app" className="text-accent hover:underline">privacy@novaarc.app</a>.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">8. Cookies</h2>
            <p>
              We use essential cookies to maintain your session and preferences. We do not use tracking cookies for
              advertising. You can disable cookies in your browser settings, though some parts of the Service may not
              function correctly.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">9. Changes to This Policy</h2>
            <p>
              We may update this Privacy Policy from time to time. We will notify you of material changes by posting
              the new policy on this page and updating the "Last updated" date. Your continued use of the Service
              after changes become effective constitutes your acceptance of the revised policy.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">10. Contact Us</h2>
            <p>
              If you have questions or concerns about this Privacy Policy, please contact us at:{' '}
              <a href="mailto:privacy@novaarc.app" className="text-accent hover:underline">privacy@novaarc.app</a>
            </p>
          </section>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-novaArc-elements-borderColor py-10 mt-8">
        <div className="max-w-3xl mx-auto px-6 flex flex-wrap items-center justify-between gap-4 text-sm text-novaArc-elements-textSecondary">
          <span>© {new Date().getFullYear()} NovaArc, Inc.</span>
          <nav className="flex gap-5">
            <Link to="/legal/terms" className="hover:text-novaArc-elements-textPrimary transition-colors">Terms</Link>
            <Link to="/legal/privacy" className="hover:text-novaArc-elements-textPrimary transition-colors">Privacy</Link>
            <a href="mailto:support@novaarc.app" className="hover:text-novaArc-elements-textPrimary transition-colors">Support</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
