import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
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

if (typeof window !== 'undefined') {
  window.__CAP_APP_MOUNTED__ = true;
}

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
