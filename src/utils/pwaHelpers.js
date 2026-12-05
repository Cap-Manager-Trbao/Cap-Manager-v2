/**
 * Pure helper utilities for PWA installation & device detection.
 */

export function isIOSUserAgent(userAgent = '', maxTouchPoints = 0) {
  const ua = String(userAgent || '').toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return true;
  // iPadOS 13+ desktop mode reports Macintosh with touch points
  if (/macintosh/.test(ua) && Number(maxTouchPoints) > 1) return true;
  return false;
}

export function isAndroidUserAgent(userAgent = '') {
  return /android/i.test(String(userAgent || ''));
}

export function isMobileUserAgent(userAgent = '', maxTouchPoints = 0) {
  return (
    isIOSUserAgent(userAgent, maxTouchPoints) ||
    isAndroidUserAgent(userAgent) ||
    /mobile|webos|blackberry|iemobile|opera mini/i.test(String(userAgent || ''))
  );
}

export function isInAppWebViewUserAgent(userAgent = '') {
  const ua = String(userAgent || '').toLowerCase();
  return /zalo|fbav|fban|line|instagram|micromessenger|wv\)/.test(ua);
}

export function isStandaloneMode({ matchMediaStandalone = false, navigatorStandalone = false } = {}) {
  return Boolean(matchMediaStandalone || navigatorStandalone);
}

/**
 * Resolves the best in-app installation flow for the current browser environment.
 * Returns:
 *  - 'installed': already running as standalone PWA
 *  - 'prompt': native beforeinstallprompt available
 *  - 'ios_guide': iPhone/iPad Safari manual Add to Home Screen guide
 *  - 'browser_guide': mobile browser fallback guide (e.g., Firefox / in-app WebView / prompt pending)
 *  - 'hidden': desktop without install prompt
 */
export function resolvePwaInstallAction({
  isInstalled = false,
  hasDeferredPrompt = false,
  isIOS = false,
  isMobile = false,
} = {}) {
  if (isInstalled) return 'installed';
  if (hasDeferredPrompt) return 'prompt';
  if (isIOS) return 'ios_guide';
  if (isMobile) return 'browser_guide';
  return 'hidden';
}

/**
 * Only Group 1's authenticated Leader (viewing Group 1) should see the
 * "Cài App về điện thoại" install UI; regular viewers and other groups stay hidden.
 */
export function canShowPwaInstallFeature({ authSession = null, activeGroupId = '' } = {}) {
  return Boolean(
    authSession &&
      authSession.groupId === 'group-1' &&
      (!activeGroupId || activeGroupId === 'group-1')
  );
}

