/**
 * /projects/import/figma — Coming soon page
 */
import { Link } from '@remix-run/react';

export default function FigmaImportPage() {
  return (
    <div className="min-h-full flex items-center justify-center px-6 py-12">
      <div className="max-w-md w-full text-center">
        {/* Icon */}
        <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor mb-6 relative">
          <div className="i-ph:figma-logo-bold w-10 h-10 text-accent" />
          <span className="absolute -top-2 -right-2 text-[10px] font-bold uppercase tracking-wider bg-accent text-white rounded-full px-2 py-0.5">
            Soon
          </span>
        </div>

        {/* Title */}
        <h1 className="text-2xl font-bold text-novaArc-elements-textPrimary mb-2">
          Import from Figma
        </h1>
        <p className="text-sm text-novaArc-elements-textSecondary mb-8 leading-relaxed">
          We're building Figma import — paste a design URL and get production-ready code instantly.
          This feature is coming soon.
        </p>

        {/* Progress decoration */}
        <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-6 mb-8">
          <div className="flex items-center gap-3 mb-3">
            <div className="i-ph:hammer-bold w-4 h-4 text-accent" />
            <span className="text-sm font-medium text-novaArc-elements-textPrimary">Under construction</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-novaArc-elements-background-depth-3 overflow-hidden">
            <div className="h-full w-2/3 rounded-full bg-gradient-to-r from-accent/60 to-accent animate-pulse" />
          </div>
          <p className="text-xs text-novaArc-elements-textSecondary mt-3">
            Design-to-code import · Figma token sync · Auto component mapping
          </p>
        </div>

        {/* Actions */}
        <Link
          to="/projects"
          className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
          Back to projects
        </Link>
      </div>
    </div>
  );
}

