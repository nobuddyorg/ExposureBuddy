'use client';

import { useEffect } from 'react';

/** Asks the browser of an installed app never to evict its storage: without its service worker a share from the gallery would go to the host. */
function keepStorage(): void {
  // Only when installed, since Firefox asks the visitor; a refusal changes nothing the app could act on.
  if (window.matchMedia('(display-mode: standalone)').matches)
    navigator.storage?.persist?.().catch(() => {});
}

/** Registers `public/sw.js` once, under the base path and versioned by the build id; returns nothing. */
export function useServiceWorker(): void {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    // Read as literal `process.env.NEXT_PUBLIC_X` expressions, the only form Next's static export inlines.
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
    const build = process.env.NEXT_PUBLIC_BUILD_ID ?? '';
    // A new script URL per build installs a new worker, whose activation deletes the old build's cache.
    navigator.serviceWorker
      .register(`${basePath}/sw.js?build=${build}`, {
        scope: `${basePath}/`,
      })
      .catch((error: unknown) => {
        console.error('Service worker registration failed:', error);
      });
    keepStorage();
  }, []);
}
