/** Purely decorative background elements for the teen theme (ages 15-17). */
export function TeenDecorations() {
  return (
    <div className="pointer-events-none select-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {/* Dotted grid — top left */}
      <svg className="absolute top-4 left-4 opacity-25" width="120" height="120" viewBox="0 0 120 120">
        <circle cx="8" cy="8" r="2.5" fill="#3B82F6" /><circle cx="28" cy="8" r="2.5" fill="#3B82F6" /><circle cx="48" cy="8" r="2.5" fill="#3B82F6" /><circle cx="68" cy="8" r="2.5" fill="#3B82F6" /><circle cx="88" cy="8" r="2.5" fill="#3B82F6" /><circle cx="108" cy="8" r="2.5" fill="#3B82F6" />
        <circle cx="8" cy="28" r="2.5" fill="#3B82F6" /><circle cx="28" cy="28" r="2.5" fill="#3B82F6" /><circle cx="48" cy="28" r="2.5" fill="#3B82F6" /><circle cx="68" cy="28" r="2.5" fill="#3B82F6" /><circle cx="88" cy="28" r="2.5" fill="#3B82F6" /><circle cx="108" cy="28" r="2.5" fill="#3B82F6" />
        <circle cx="8" cy="48" r="2.5" fill="#3B82F6" /><circle cx="28" cy="48" r="2.5" fill="#3B82F6" /><circle cx="48" cy="48" r="2.5" fill="#3B82F6" /><circle cx="68" cy="48" r="2.5" fill="#3B82F6" /><circle cx="88" cy="48" r="2.5" fill="#3B82F6" /><circle cx="108" cy="48" r="2.5" fill="#3B82F6" />
        <circle cx="8" cy="68" r="2.5" fill="#3B82F6" /><circle cx="28" cy="68" r="2.5" fill="#3B82F6" /><circle cx="48" cy="68" r="2.5" fill="#3B82F6" /><circle cx="68" cy="68" r="2.5" fill="#3B82F6" /><circle cx="88" cy="68" r="2.5" fill="#3B82F6" /><circle cx="108" cy="68" r="2.5" fill="#3B82F6" />
        <circle cx="8" cy="88" r="2.5" fill="#3B82F6" /><circle cx="28" cy="88" r="2.5" fill="#3B82F6" /><circle cx="48" cy="88" r="2.5" fill="#3B82F6" /><circle cx="68" cy="88" r="2.5" fill="#3B82F6" /><circle cx="88" cy="88" r="2.5" fill="#3B82F6" /><circle cx="108" cy="88" r="2.5" fill="#3B82F6" />
        <circle cx="8" cy="108" r="2.5" fill="#3B82F6" /><circle cx="28" cy="108" r="2.5" fill="#3B82F6" /><circle cx="48" cy="108" r="2.5" fill="#3B82F6" /><circle cx="68" cy="108" r="2.5" fill="#3B82F6" /><circle cx="88" cy="108" r="2.5" fill="#3B82F6" /><circle cx="108" cy="108" r="2.5" fill="#3B82F6" />
      </svg>
      {/* Paper plane — top right */}
      <svg className="absolute top-5 right-10 w-12 h-12 opacity-80" viewBox="0 0 48 48" fill="none">
        <path d="M6 24 L42 6 L30 42 L22 28 Z" fill="#3B82F6" />
        <path d="M22 28 L42 6" stroke="#1D4ED8" strokeWidth="1.2" />
      </svg>
      {/* Dashed trail */}
      <svg className="absolute -top-2 right-14 w-52 h-52 opacity-20" viewBox="0 0 200 200" fill="none">
        <path d="M185 12 Q198 55 165 100 Q132 145 90 155" stroke="#3B82F6" strokeWidth="1.5" strokeDasharray="5 4" fill="none" />
      </svg>
      {/* 4-point star sparkles */}
      <svg className="absolute top-14 right-32 w-7 h-7 opacity-60" viewBox="0 0 24 24" fill="none">
        <path d="M12 2 L13.5 9 L20 12 L13.5 15 L12 22 L10.5 15 L4 12 L10.5 9 Z" fill="#93C5FD" />
      </svg>
      <svg className="absolute top-6 left-[38%] w-5 h-5 opacity-40" viewBox="0 0 24 24" fill="none">
        <path d="M12 2 L13.5 9 L20 12 L13.5 15 L12 22 L10.5 15 L4 12 L10.5 9 Z" fill="#BFDBFE" />
      </svg>
      <svg className="absolute top-40 right-[22%] w-5 h-5 opacity-50" viewBox="0 0 24 24" fill="none">
        <path d="M12 2 L13.5 9 L20 12 L13.5 15 L12 22 L10.5 15 L4 12 L10.5 9 Z" fill="#93C5FD" />
      </svg>
      {/* Dashed orbit circle */}
      <svg className="absolute -top-6 right-16 w-36 h-36 opacity-15" viewBox="0 0 128 128" fill="none">
        <circle cx="64" cy="64" r="56" stroke="#3B82F6" strokeWidth="1.5" strokeDasharray="6 4" />
      </svg>
      {/* Pencil / arrow doodle */}
      <svg className="absolute top-10 left-[28%] w-20 h-20 opacity-20" viewBox="0 0 80 80" fill="none">
        <path d="M10 65 Q22 20 55 15" stroke="#3B82F6" strokeWidth="2.5" strokeLinecap="round" fill="none" />
        <path d="M50 9 L55 15 L50 23" stroke="#3B82F6" strokeWidth="2.5" strokeLinecap="round" fill="none" />
      </svg>
    </div>
  );
}
