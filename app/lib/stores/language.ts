import { atom } from 'nanostores';

export type AppLang = 'en' | 'ar';

export const kLang = 'nova_arc_lang';

function readLangCookie(): AppLang {
  if (typeof document === 'undefined') return 'en';

  const match = document.cookie.match(/(?:^|;\s*)na_lang=([^;]+)/);
  const val = match?.[1];

  return val === 'ar' ? 'ar' : 'en';
}

export const languageStore = atom<AppLang>(readLangCookie());
