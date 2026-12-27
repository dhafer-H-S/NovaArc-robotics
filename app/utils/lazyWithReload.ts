import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_KEY = 'novaarc:chunk-reload';

/**
 * `React.lazy` that survives stale code-split chunks after a redeploy.
 *
 * Vite hashes every chunk filename per build, so a browser tab loaded from an
 * older deployment will 404 when it lazy-loads a chunk whose hash changed
 * ("Failed to fetch dynamically imported module"). When that happens we force a
 * single full reload so the browser fetches fresh HTML + the new chunk names. A
 * sessionStorage guard prevents reload loops if the failure is genuine.
 */
export function lazyWithReload<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const mod = await factory();
      if (typeof window !== 'undefined') window.sessionStorage.removeItem(RELOAD_KEY);
      return mod;
    } catch (err) {
      if (typeof window !== 'undefined' && !window.sessionStorage.getItem(RELOAD_KEY)) {
        window.sessionStorage.setItem(RELOAD_KEY, '1');
        window.location.reload();
        // Never resolve — keep the Suspense fallback until the reload takes over.
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }
  });
}
