/**
 * legal.terms.tsx — Terms of Service page (route: /legal/terms)
 */
import type { MetaFunction } from '@remix-run/cloudflare';
import { Link } from '@remix-run/react';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Terms of Service | NovaArc' },
  { name: 'description', content: 'Read the terms and conditions governing your use of NovaArc.' },
];

const LAST_UPDATED = 'May 1, 2025';

export default function TermsOfService() {
  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      <main className="max-w-3xl mx-auto px-6 py-16">
        <header className="mb-10">
          <h1 className="text-3xl font-bold mb-2">Terms of Service</h1>
          <p className="text-sm text-novaArc-elements-textSecondary">Last updated: {LAST_UPDATED}</p>
        </header>

        <div className="prose prose-invert max-w-none space-y-8 text-sm text-novaArc-elements-textSecondary leading-relaxed">
          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">1. Acceptance of Terms</h2>
            <p>
              By accessing or using the NovaArc platform and services ("Service"), you agree to be bound by these
              Terms of Service ("Terms"). If you do not agree, do not use the Service. NovaArc, Inc. ("NovaArc,"
              "we," or "us") reserves the right to modify these Terms at any time.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">2. Eligibility</h2>
            <p>
              You must be at least 13 years old (or the age of digital consent in your jurisdiction) to use the
              Service. By using the Service, you represent that you meet this requirement.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">3. Account Registration</h2>
            <p>
              You are responsible for maintaining the confidentiality of your account credentials and for all
              activities that occur under your account. Notify us immediately at{' '}
              <a href="mailto:security@novaarc.app" className="text-accent hover:underline">security@novaarc.app</a>{' '}
              if you suspect unauthorized access.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">4. Acceptable Use</h2>
            <p>You agree not to:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>Use the Service for any unlawful purpose or in violation of any regulations.</li>
              <li>Generate, distribute, or store malware, exploits, or other harmful code.</li>
              <li>Attempt to gain unauthorized access to the Service or other users' accounts.</li>
              <li>Reverse engineer, decompile, or disassemble any portion of the Service.</li>
              <li>Use the Service to send unsolicited communications (spam).</li>
              <li>Resell or sublicense the Service without our express written consent.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">5. Intellectual Property</h2>
            <p>
              The Service and its original content, features, and functionality are owned by NovaArc and are protected
              by international copyright, trademark, and other intellectual property laws. You retain ownership of
              content you create using the Service, subject to the license grant below.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">6. License Grant</h2>
            <p>
              You grant NovaArc a non-exclusive, worldwide, royalty-free license to use, reproduce, and process
              content you submit to the Service solely to provide and improve the Service. This license does not
              transfer ownership of your content.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">7. Token Usage &amp; Billing</h2>
            <p>
              Paid plans are billed in advance on a monthly or annual basis. Token allocations reset at the start of
              each billing period. Unused tokens do not carry over. All fees are non-refundable except where required
              by law or at our sole discretion.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">8. Disclaimers</h2>
            <p>
              The Service is provided "as is" without warranties of any kind, express or implied. NovaArc does not
              warrant that the Service will be uninterrupted, error-free, or that AI-generated output will be accurate
              or suitable for any particular purpose.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">9. Limitation of Liability</h2>
            <p>
              To the maximum extent permitted by law, NovaArc shall not be liable for any indirect, incidental,
              special, consequential, or punitive damages arising out of or related to your use of the Service.
              Our total liability shall not exceed the amounts paid by you to NovaArc in the twelve months preceding
              the claim.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">10. Termination</h2>
            <p>
              We may suspend or terminate your access to the Service at any time, with or without cause, with or
              without notice. Upon termination, your right to use the Service ceases immediately.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">11. Governing Law</h2>
            <p>
              These Terms are governed by and construed in accordance with the laws of the State of Delaware, without
              regard to its conflict of law provisions.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-novaArc-elements-textPrimary mb-2">12. Contact</h2>
            <p>
              Questions about these Terms? Contact us at{' '}
              <a href="mailto:legal@novaarc.app" className="text-accent hover:underline">legal@novaarc.app</a>.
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
