import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Purge legacy dev-tainted runtime cache so browsers never mix two Vite React dep hashes.
if (typeof window !== 'undefined' && 'caches' in window) {
  caches.delete('app-static-assets').catch(() => undefined);
  if (import.meta.env.DEV) {
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((n) => n === 'app-static-assets' || n === 'app-static-assets-v2')
            .map((n) => caches.delete(n))
        )
      )
      .catch(() => undefined);
  }
}

// Register service worker immediately so the studio opens and edits fully offline.
registerSW({
  immediate: true,
  onOfflineReady() {
    try {
      window.localStorage.setItem('kinetix_offline_ready', '1');
      window.dispatchEvent(new CustomEvent('kinetix-offline-ready'));
    } catch {
      // ignore storage errors
    }
  },
  onRegisteredSW(_swUrl, registration) {
    if (registration) {
      // Periodically check for updates when online without breaking offline sessions.
      window.addEventListener('online', () => {
        registration.update().catch(() => undefined);
      });
    }
  },
});

// Request persistent storage so mobile browsers do not auto-evict saved IndexedDB videos.
if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
  navigator.storage.persist().catch(() => undefined);
}

createRoot(document.getElementById('root')!).render(<App />);
