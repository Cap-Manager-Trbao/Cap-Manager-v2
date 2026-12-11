import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canShowPwaInstallFeature,
  isAndroidUserAgent,
  isIOSUserAgent,
  isInAppWebViewUserAgent,
  isMobileUserAgent,
  isStandaloneMode,
  resolvePwaInstallAction,
} from './pwaHelpers.js';

describe('pwaHelpers', () => {
  it('detects iOS, iPadOS desktop UA, Android, and WebView user agents accurately', () => {
    assert.equal(isIOSUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)'), true);
    assert.equal(isIOSUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), true);
    assert.equal(isIOSUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), false);
    assert.equal(isAndroidUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), true);
    assert.equal(isMobileUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), true);
    assert.equal(isMobileUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), false);
    assert.equal(isInAppWebViewUserAgent('Mozilla/5.0 Zalo/24.0'), true);
    assert.equal(isInAppWebViewUserAgent('Mozilla/5.0 Chrome/125.0.0.0 Mobile Safari/537.36'), false);
  });

  it('resolves standalone mode and install action cleanly across platforms', () => {
    assert.equal(isStandaloneMode({ matchMediaStandalone: true }), true);
    assert.equal(isStandaloneMode({ navigatorStandalone: true }), true);
    assert.equal(isStandaloneMode({ matchMediaStandalone: false, navigatorStandalone: false }), false);

    assert.equal(
      resolvePwaInstallAction({ isInstalled: true, hasDeferredPrompt: true, isIOS: true, isMobile: true }),
      'installed'
    );
    assert.equal(
      resolvePwaInstallAction({ isInstalled: false, hasDeferredPrompt: true, isIOS: false, isMobile: true }),
      'prompt'
    );
    assert.equal(
      resolvePwaInstallAction({ isInstalled: false, hasDeferredPrompt: false, isIOS: true, isMobile: true }),
      'ios_guide'
    );
    assert.equal(
      resolvePwaInstallAction({ isInstalled: false, hasDeferredPrompt: false, isIOS: false, isMobile: true }),
      'browser_guide'
    );
    assert.equal(
      resolvePwaInstallAction({ isInstalled: false, hasDeferredPrompt: false, isIOS: false, isMobile: false }),
      'hidden'
    );
  });

  it('allows PWA install UI for authenticated Leaders of any group when viewing their group', () => {
    assert.equal(
      canShowPwaInstallFeature({ authSession: { groupId: 'group-1', username: 'leader1' }, activeGroupId: 'group-1' }),
      true
    );
    assert.equal(
      canShowPwaInstallFeature({ authSession: null, activeGroupId: 'group-1' }),
      false
    );
    assert.equal(
      canShowPwaInstallFeature({ authSession: { groupId: 'group-2', username: 'leader2' }, activeGroupId: 'group-2' }),
      true
    );
    assert.equal(
      canShowPwaInstallFeature({ authSession: { groupId: 'group-1', username: 'leader1' }, activeGroupId: 'group-2' }),
      false
    );
  });
});

