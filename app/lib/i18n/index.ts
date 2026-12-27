import { useStore } from '@nanostores/react';
import { languageStore, type AppLang } from '~/lib/stores/language';
import { en } from './en';
import { ar } from './ar';

const dicts = { en, ar } as const;

export function getDict(lang: AppLang) {
  return dicts[lang];
}

/** React hook — returns the translation dictionary for the active language. */
export function useT() {
  const lang = useStore(languageStore);
  return dicts[lang];
}

/** Server-side / non-React helper — pass lang explicitly. */
export function t(lang: AppLang) {
  return dicts[lang];
}
