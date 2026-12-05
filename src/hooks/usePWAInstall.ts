import { useEffect, useState } from 'react';
import {
  isAndroidUserAgent,
  isIOSUserAgent,
  isInAppWebViewUserAgent,
  isMobileUserAgent,
  isStandaloneMode,
  resolvePwaInstallAction,
} from '../utils/pwaHelpers.js';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let sharedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedInstalled = false;
let globalListenersAttached = false;
const promptSubscribers = new Set<(prompt: BeforeInstallPromptEvent | null, installed: boolean) => void>();

function notifyPromptSubscribers() {
  for (const listener of promptSubscribers) {
    listener(sharedDeferredPrompt, sharedInstalled);
  }
}

function ensureGlobalPwaListeners() {
  if (globalListenersAttached || typeof window === 'undefined') return;
  globalListenersAttached = true;

  sharedInstalled = isStandaloneMode({
    matchMediaStandalone: window.matchMedia?.('(display-mode: standalone)').matches,
    navigatorStandalone:
      (window.navigator as unknown as { standalone?: boolean }).standalone === true,
  });

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    sharedDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyPromptSubscribers();
  });

  window.addEventListener('appinstalled', () => {
    sharedInstalled = true;
    sharedDeferredPrompt = null;
    notifyPromptSubscribers();
  });
}

ensureGlobalPwaListeners();

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => sharedDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState(() => sharedInstalled);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isInAppWebView, setIsInAppWebView] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    ensureGlobalPwaListeners();

    setDeferredPrompt(sharedDeferredPrompt);
    setIsInstalled(sharedInstalled);

    const ua = window.navigator.userAgent || '';
    const maxTouch = window.navigator.maxTouchPoints || 0;
    setIsIOS(isIOSUserAgent(ua, maxTouch));
    setIsAndroid(isAndroidUserAgent(ua));
    setIsMobile(isMobileUserAgent(ua, maxTouch));
    setIsInAppWebView(isInAppWebViewUserAgent(ua));

    const subscriber = (prompt: BeforeInstallPromptEvent | null, installed: boolean) => {
      setDeferredPrompt(prompt);
      setIsInstalled(installed);
    };
    promptSubscribers.add(subscriber);

    return () => {
      promptSubscribers.delete(subscriber);
    };
  }, []);

  const install = async () => {
    const activePrompt = deferredPrompt || sharedDeferredPrompt;
    if (!activePrompt) return false;
    await activePrompt.prompt();
    const { outcome } = await activePrompt.userChoice;
    if (outcome === 'accepted') {
      sharedInstalled = true;
      sharedDeferredPrompt = null;
      notifyPromptSubscribers();
      return true;
    }
    return false;
  };

  const installAction = resolvePwaInstallAction({
    isInstalled,
    hasDeferredPrompt: Boolean(deferredPrompt),
    isIOS,
    isMobile,
  });

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
    isMobile,
    isInAppWebView,
    installAction,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
