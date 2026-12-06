'use client';
import { useEffect } from 'react';

export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    if (process.env.NODE_ENV !== 'production') {
      // In development, always remove SW + caches to prevent stale app bundles.
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        registrations.forEach((registration) => {
          registration.unregister();
        });
      });

      if ('caches' in window) {
        caches.keys().then((keys) => {
          // Kecuali subtitle unduhan offline (src/lib/offline), yang bukan cache bundle.
          keys.filter((key) => key !== 'nobarfilm-offline').forEach((key) => caches.delete(key));
        });
      }

      return;
    }

    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        console.log('✅ Service Worker registered:', registration.scope);
      })
      .catch((error) => {
        console.error('❌ Service Worker registration failed:', error);
      });
  }, []);

  return null;
}
