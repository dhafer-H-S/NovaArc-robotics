import { RemixBrowser } from '@remix-run/react';
import { startTransition } from 'react';
import { hydrateRoot } from 'react-dom/client';

/**
 * Unregister any service workers that are NOT WebContainer tunnel workers.
 * Old service workers registered before COOP/COEP headers were added can
 * prevent the page from becoming cross-origin isolated on subsequent loads.
 * WebContainer registers its own workers under webcontainer-api.io domains;
 * any worker scoped to the app origin (localhost / production host) is stale.
 */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      const scope = registration.scope ?? '';

      if (!scope.includes('webcontainer-api.io')) {
        registration.unregister();
      }
    }
  });
}

startTransition(() => {
  hydrateRoot(document.getElementById('root')!, <RemixBrowser />);
});
