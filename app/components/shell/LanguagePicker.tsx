import { useStore } from '@nanostores/react';
import { languageStore } from '~/lib/stores/language';
import { useT } from '~/lib/i18n';

export function LanguagePicker() {
  const lang = useStore(languageStore);
  const d = useT();

  async function handleToggle() {
    const next = lang === 'en' ? 'ar' : 'en';

    await fetch('/api/language', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang: next }),
    });

    window.location.reload();
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      title={d.lang.switchTo}
      aria-label={d.lang.switchTo}
      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors w-full"
    >
      {/* show the flag of the language you're switching TO */}
      <span aria-hidden="true">{lang === 'en' ? '\uD83C\uDDE6\uD83C\uDDEA' : '\uD83C\uDDFA\uD83C\uDDF8'}</span>
      {/* target language name */}
      <span>{d.lang.otherFull}</span>
    </button>
  );
}
