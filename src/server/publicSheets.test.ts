import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicGoogleSheetExportUrl,
  fetchPublicGoogleSpreadsheet,
  isAllowedGoogleExportRedirectUrl,
  isValidGoogleSheetGid,
  isValidGoogleSpreadsheetId,
} from './publicSheets';

describe('publicSheets', () => {
  it('validates spreadsheetId and gid strictly', () => {
    assert.equal(isValidGoogleSpreadsheetId('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'), true);
    assert.equal(isValidGoogleSpreadsheetId('short'), false);
    assert.equal(isValidGoogleSpreadsheetId('1abc/../../etc/passwd12345'), false);

    assert.equal(isValidGoogleSheetGid('0'), true);
    assert.equal(isValidGoogleSheetGid('192837465'), true);
    assert.equal(isValidGoogleSheetGid(''), true);
    assert.equal(isValidGoogleSheetGid('123;drop'), false);
  });

  it('allows only safe Google Docs/Drive/UserContent https URLs and detects login redirects', () => {
    assert.deepEqual(
      isAllowedGoogleExportRedirectUrl('https://docs.google.com/spreadsheets/d/abc/export?format=xlsx'),
      { allowed: true, isLoginRedirect: false, hostname: 'docs.google.com' }
    );
    assert.deepEqual(
      isAllowedGoogleExportRedirectUrl('https://doc-0k-1s-sheets.googleusercontent.com/export/xyz'),
      { allowed: true, isLoginRedirect: false, hostname: 'doc-0k-1s-sheets.googleusercontent.com' }
    );
    assert.deepEqual(
      isAllowedGoogleExportRedirectUrl('https://accounts.google.com/ServiceLogin?continue=123'),
      { allowed: false, isLoginRedirect: true, hostname: 'accounts.google.com' }
    );
    assert.equal(isAllowedGoogleExportRedirectUrl('http://127.0.0.1:3000/secret').allowed, false);
    assert.equal(isAllowedGoogleExportRedirectUrl('https://169.254.169.254/latest').allowed, false);
    assert.equal(isAllowedGoogleExportRedirectUrl('https://evil.example.com/file').allowed, false);
  });

  it('builds safe export URLs and parses XLSX or login-redirect responses', async () => {
    const id = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';
    assert.equal(
      buildPublicGoogleSheetExportUrl(id, 'xlsx'),
      `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`
    );
    assert.equal(
      buildPublicGoogleSheetExportUrl(id, 'csv', '456'),
      `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=456`
    );

    // Simulates valid PK zip/xlsx response after safe googleusercontent redirect
    const fakeZip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const xlsxFetch = async (url: string | URL | Request) => {
      if (String(url).includes('docs.google.com')) {
        return new Response(null, {
          status: 307,
          headers: {
            location: 'https://doc-01-23-sheets.googleusercontent.com/pub/file.xlsx',
          },
        });
      }
      return new Response(fakeZip, {
        status: 200,
        headers: {
          'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
      });
    };

    const okRes = await fetchPublicGoogleSpreadsheet(id, '0', xlsxFetch as typeof fetch);
    assert.equal(okRes.ok, true);
    if (okRes.ok && okRes.format === 'xlsx') {
      assert.equal(okRes.base64, fakeZip.toString('base64'));
    }

    // Simulates private sheet redirecting to accounts.google.com
    const privateFetch = async () =>
      new Response(null, {
        status: 302,
        headers: {
          location: 'https://accounts.google.com/v3/signin/identifier',
        },
      });

    const privRes = await fetchPublicGoogleSpreadsheet(id, '0', privateFetch as typeof fetch);
    assert.equal(privRes.ok, false);
    if (!privRes.ok) {
      assert.equal(privRes.needsAccess, true);
      assert.match(privRes.error, /Riêng tư/);
    }
  });
});
