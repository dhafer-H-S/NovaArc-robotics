/** Purely decorative background elements for the under-15 kids theme. */
export function KidsDecorations() {
  return (
    <div className="pointer-events-none select-none" aria-hidden="true">
      {/* Smiley sun — top right */}
      <svg className="absolute top-4 right-6 w-24 h-24 opacity-90" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
        <line x1="50" y1="8" x2="50" y2="2" stroke="#FCD34D" strokeWidth="3" strokeLinecap="round" />
        <line x1="50" y1="8" x2="50" y2="2" transform="rotate(45 50 50)" stroke="#FCD34D" strokeWidth="3" strokeLinecap="round" />
        <line x1="50" y1="8" x2="50" y2="2" transform="rotate(90 50 50)" stroke="#FCD34D" strokeWidth="3" strokeLinecap="round" />
        <line x1="50" y1="8" x2="50" y2="2" transform="rotate(135 50 50)" stroke="#FCD34D" strokeWidth="3" strokeLinecap="round" />
        <line x1="50" y1="8" x2="50" y2="2" transform="rotate(180 50 50)" stroke="#FCD34D" strokeWidth="3" strokeLinecap="round" />
        <line x1="50" y1="8" x2="50" y2="2" transform="rotate(225 50 50)" stroke="#FCD34D" strokeWidth="3" strokeLinecap="round" />
        <line x1="50" y1="8" x2="50" y2="2" transform="rotate(270 50 50)" stroke="#FCD34D" strokeWidth="3" strokeLinecap="round" />
        <line x1="50" y1="8" x2="50" y2="2" transform="rotate(315 50 50)" stroke="#FCD34D" strokeWidth="3" strokeLinecap="round" />
        <circle cx="50" cy="50" r="26" fill="#FDE047" />
        {/* Eyes */}
        <circle cx="42" cy="45" r="3.5" fill="#92400E" />
        <circle cx="58" cy="45" r="3.5" fill="#92400E" />
        {/* Smile */}
        <path d="M40 57 Q50 66 60 57" stroke="#92400E" strokeWidth="2.5" strokeLinecap="round" fill="none" />
        <circle cx="36" cy="54" r="4" fill="#FCA5A5" opacity="0.6" />
        <circle cx="64" cy="54" r="4" fill="#FCA5A5" opacity="0.6" />
      </svg>

      {/* Stars */}
      <span className="absolute top-10 left-16 text-2xl">⭐</span>
      <span className="absolute top-32 right-40 text-xl">✨</span>
      <span className="absolute top-20 left-[33%] text-lg">⭐</span>
      <span className="absolute bottom-32 right-16 text-xl">⭐</span>
      <span className="absolute bottom-20 left-[25%] text-lg">✨</span>
      <span className="absolute top-[50%] right-10 text-sm">⭐</span>

      {/* Sparkle dots */}
      <svg className="absolute top-28 left-10 w-4 h-4" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="4" fill="#C084FC" />
      </svg>
      <svg className="absolute top-52 right-52 w-3 h-3" viewBox="0 0 12 12" fill="none">
        <circle cx="6" cy="6" r="3" fill="#93C5FD" />
      </svg>
      <svg className="absolute bottom-48 left-[33%] w-3 h-3" viewBox="0 0 12 12" fill="none">
        <circle cx="6" cy="6" r="3" fill="#C084FC" />
      </svg>

      {/* Cloud blobs — bottom corners */}
      <svg className="absolute bottom-0 left-0 w-56 h-32 opacity-50" viewBox="0 0 220 120" fill="none">
        <ellipse cx="70" cy="100" rx="70" ry="40" fill="#FDE68A" />
        <ellipse cx="50" cy="85" rx="50" ry="35" fill="#FEF08A" />
        <ellipse cx="100" cy="90" rx="55" ry="32" fill="#FDE68A" />
        <ellipse cx="30" cy="70" rx="35" ry="28" fill="#FEF9C3" />
      </svg>
      <svg className="absolute bottom-0 right-0 w-56 h-32 opacity-50" viewBox="0 0 220 120" fill="none">
        <ellipse cx="150" cy="100" rx="70" ry="40" fill="#FDE68A" />
        <ellipse cx="170" cy="85" rx="50" ry="35" fill="#FEF08A" />
        <ellipse cx="120" cy="90" rx="55" ry="32" fill="#FDE68A" />
        <ellipse cx="190" cy="70" rx="35" ry="28" fill="#FEF9C3" />
      </svg>
    </div>
  );
}
