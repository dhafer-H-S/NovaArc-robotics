/**
 * MarketingNav.tsx — Sticky top navigation for public marketing pages.
 *
 * Used by: /enterprise, /pricing, /careers (and future marketing routes).
 * No auth dependency — always public.
 */
import { Link, useLocation } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

interface MarketingNavProps {
  /** If true the bar starts transparent (dark gradient pages). */
  transparent?: boolean;
}

const NAV_LINKS = [
  { label: 'Marketplace', href: '/marketplace' },
  { label: 'Docs', href: '/docs' },
  { label: 'Blog', href: '/blog' },
  { label: 'Enterprise', href: '/enterprise' },
  { label: 'Pricing', href: '/pricing' },
];

const SOCIAL_LINKS = [
  {
    label: 'Instagram',
    href: 'https://instagram.com/novaarc',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/>
      </svg>
    ),
  },
  {
    label: 'LinkedIn',
    href: 'https://linkedin.com/company/novaarc',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
      </svg>
    ),
  },
];

export function MarketingNav({ transparent = false }: MarketingNavProps) {
  const { pathname } = useLocation();

  return (
    <header
      className={classNames(
        'fixed top-0 left-0 right-0 z-50 h-16',
        transparent
          ? 'bg-transparent'
          : 'bg-novaArc-elements-background-depth-1 border-b border-novaArc-elements-borderColor',
      )}
    >
      <div className="max-w-7xl mx-auto h-full flex items-center justify-between px-6">
        {/* Logo */}
        <Link
          to="/"
          className="flex items-center gap-2 font-bold text-lg text-novaArc-elements-textPrimary"
          aria-label="NovaArc home"
        >
          <span className="flex items-center justify-center w-6 h-6 rounded-[5px] bg-accent-600" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M7.398 9.091h-3.58L10.364 2 8.602 6.909h3.58L5.636 14l1.762-4.909Z" fill="white" />
            </svg>
          </span>
          NovaArc
        </Link>

        {/* Centre nav */}
        <nav className="hidden md:flex items-center gap-6" aria-label="Main navigation">
          {NAV_LINKS.map((link) => {
            const isActive = pathname === link.href;
            return (
              <Link
                key={link.label}
                to={link.href}
                className={classNames(
                  'text-sm font-medium transition-colors',
                  isActive
                    ? 'text-novaArc-elements-textPrimary'
                    : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary',
                )}
                aria-current={isActive ? 'page' : undefined}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Social + CTA group */}
        <div className="flex items-center gap-3">
          {SOCIAL_LINKS.map(({ label, href, icon }) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={label}
              className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
            >
              {icon}
            </a>
          ))}
          <Link
            to="/login"
            className="text-sm font-medium text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors ml-1"
          >
            Log in
          </Link>
          <Link
            to="/signup"
            className="text-sm font-medium px-4 py-2 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text hover:bg-novaArc-elements-button-primary-backgroundHover transition-colors"
          >
            Sign up free
          </Link>
        </div>
      </div>
    </header>
  );
}
