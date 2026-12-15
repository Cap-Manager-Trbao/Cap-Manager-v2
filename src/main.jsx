import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  let skipFirstControllerChange = !navigator.serviceWorker.controller;
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (skipFirstControllerChange) {
      skipFirstControllerChange = false;
      return;
    }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      let lastCheckAt = Date.now();
      const checkForUpdates = () => {
        const now = Date.now();
        if (now - lastCheckAt < 60_000) return;
        lastCheckAt = now;
        registration.update().catch(() => {});
      };
      window.addEventListener('focus', checkForUpdates);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          checkForUpdates();
        }
      });
      window.setInterval(checkForUpdates, 10 * 60 * 1000);
    },
    onRegisterError(err) {
      console.warn('[PWA] Service Worker registration skipped/failed:', err);
    },
  });
}

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
