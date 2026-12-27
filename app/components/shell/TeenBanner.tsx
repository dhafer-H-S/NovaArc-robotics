import { useT } from '~/lib/i18n';

/** Motivational banner shown on the home page for teen users (ages 15-17). */
export function TeenBanner() {
  const d = useT();

  const ctaLines = d.home.teenBannerCTA.split('\n');

  return (
    <div className="mt-6 rounded-2xl overflow-hidden" style={{ background: 'linear-gradient(135deg, #EFF6FF 0%, #DBEAFE 100%)' }}>
      <div className="flex items-center gap-4 px-6 py-5">
        {/* Backpack + lightbulb illustration */}
        <div className="flex-shrink-0 w-20 h-20 relative">
          <svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full">
            {/* Backpack body */}
            <rect x="16" y="22" width="38" height="44" rx="8" fill="#3B82F6" />
            <rect x="20" y="18" width="30" height="10" rx="5" fill="#2563EB" />
            {/* Strap */}
            <rect x="27" y="22" width="16" height="4" rx="2" fill="#1D4ED8" />
            {/* Front pocket */}
            <rect x="22" y="38" width="26" height="18" rx="5" fill="#2563EB" />
            {/* Zip line */}
            <path d="M24 47 Q35 43 46 47" stroke="#60A5FA" strokeWidth="1.5" strokeLinecap="round" fill="none" />
            {/* Lightning bolt on pocket */}
            <path d="M34 42 L31 48 L35 48 L32 54 L37 46 L33 46 Z" fill="#FDE047" />
            {/* Lightbulb above */}
            <circle cx="58" cy="18" r="9" fill="#FDE047" opacity="0.9" />
            <path d="M54 22 Q56 26 58 26 Q60 26 62 22" stroke="#F59E0B" strokeWidth="1.2" fill="none" />
            <rect x="56" y="26" width="4" height="3" rx="1" fill="#F59E0B" />
            {/* Lightbulb rays */}
            <line x1="58" y1="7" x2="58" y2="4" stroke="#FDE047" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="65" y1="10" x2="67" y2="8" stroke="#FDE047" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="51" y1="10" x2="49" y2="8" stroke="#FDE047" strokeWidth="1.5" strokeLinecap="round" />
            {/* Pencil */}
            <rect x="50" y="54" width="5" height="18" rx="1.5" transform="rotate(-25 50 54)" fill="#FCD34D" />
            <polygon points="54,70 56,68 58,74" fill="#F87171" transform="rotate(-25 50 54)" />
          </svg>
        </div>

        {/* Text + buttons */}
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-bold text-[#1E3A5F] mb-1 leading-snug">{d.home.teenBannerTitle}</h2>
          <p className="text-xs text-[#3B6EA5] mb-3 leading-relaxed">{d.home.teenBannerDesc}</p>
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] transition-colors">
              {d.home.teenBannerBtn1}
            </button>
            <button type="button" className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-[#3B82F6] text-[#3B82F6] hover:bg-[#EFF6FF] transition-colors">
              {d.home.teenBannerBtn2}
            </button>
          </div>
        </div>

        {/* BUILD YOUR FUTURE text */}
        <div className="flex-shrink-0 hidden sm:flex flex-col items-end relative">
          <div className="text-right leading-tight">
            {ctaLines.map((line, i) => (
              <div key={i} className="text-xl font-black tracking-tight text-[#1E3A5F]" style={{ WebkitTextStroke: i === 0 ? '0' : '0' }}>
                {line}
              </div>
            ))}
          </div>
          <span className="text-lg mt-0.5">👑</span>
          {/* Sparkles */}
          <svg className="absolute -top-2 -right-2 w-5 h-5 opacity-50" viewBox="0 0 24 24" fill="none">
            <path d="M12 2 L13.5 9 L20 12 L13.5 15 L12 22 L10.5 15 L4 12 L10.5 9 Z" fill="#93C5FD" />
          </svg>
          <svg className="absolute bottom-0 left-0 w-4 h-4 opacity-40" viewBox="0 0 24 24" fill="none">
            <path d="M12 2 L13.5 9 L20 12 L13.5 15 L12 22 L10.5 15 L4 12 L10.5 9 Z" fill="#BFDBFE" />
          </svg>
        </div>
      </div>
    </div>
  );
}
