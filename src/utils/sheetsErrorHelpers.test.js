import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGoogleSignInError,
  classifySheetsApiError,
  extractGoogleApiErrorInfo,
  hasGrantedSheetsReadScope,
  SHEETS_READONLY_SCOPE,
} from './sheetsErrorHelpers.js';

test('hasGrantedSheetsReadScope validates granted scopes strictly', () => {
  assert.equal(hasGrantedSheetsReadScope(''), false);
  assert.equal(hasGrantedSheetsReadScope('openid email profile'), false);
  assert.equal(
    hasGrantedSheetsReadScope(`openid email ${SHEETS_READONLY_SCOPE}`),
    true
  );
  assert.equal(
    hasGrantedSheetsReadScope('https://www.googleapis.com/auth/spreadsheets'),
    true
  );
  assert.equal(
    hasGrantedSheetsReadScope('https://www.googleapis.com/auth/drive.readonly'),
    true
  );
});

test('extractGoogleApiErrorInfo reads error status, message, and nested reasons', () => {
  const info = extractGoogleApiErrorInfo({
    error: {
      code: 403,
      message: 'Request had insufficient authentication scopes.',
      status: 'PERMISSION_DENIED',
      errors: [{ reason: 'insufficientPermissions' }],
      details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
    },
  });
  assert.equal(info.apiStatus, 'PERMISSION_DENIED');
  assert.equal(info.rawMessage, 'Request had insufficient authentication scopes.');
  assert.deepEqual(info.reasons, ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT']);
});

test('classifySheetsApiError detects missing Sheets checkbox consent (insufficient scopes)', () => {
  const res = classifySheetsApiError(
    403,
    {
      error: {
        code: 403,
        message: 'Request had insufficient authentication scopes.',
        status: 'PERMISSION_DENIED',
        details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
      },
    },
    'nhanvien@gmail.com'
  );
  assert.equal(res.reason, 'INSUFFICIENT_SCOPES');
  assert.equal(res.canRetryConsent, true);
  assert.equal(res.canFallbackToPublic, true);
  assert.match(res.message, /nhanvien@gmail\.com/);
  assert.match(res.message, /tích chọn ô cấp quyền/);
});

test('classifySheetsApiError detects missing scope via tokeninfo flag even on generic 403', () => {
  const res = classifySheetsApiError(
    403,
    { error: { message: 'The caller does not have permission', status: 'PERMISSION_DENIED' } },
    'viewer@gmail.com',
    false
  );
  assert.equal(res.reason, 'INSUFFICIENT_SCOPES');
  assert.equal(res.canRetryConsent, true);
});

test('classifySheetsApiError detects disabled Google Sheets API service', () => {
  const res = classifySheetsApiError(403, {
    error: {
      code: 403,
      message: 'Permission denied on the service.',
      status: 'PERMISSION_DENIED',
      details: [{ reason: 'ACCESS_DENIED' }],
    },
  });
  assert.equal(res.reason, 'SERVICE_DISABLED');
  assert.equal(res.canFallbackToPublic, true);
});

test('classifySheetsApiError detects .xlsx file stored in Drive opened via Sheets API', () => {
  const res = classifySheetsApiError(
    400,
    {
      error: {
        code: 400,
        message: 'This operation is not supported for this document',
        status: 'FAILED_PRECONDITION',
      },
    },
    'viewer@gmail.com'
  );
  assert.equal(res.reason, 'UNSUPPORTED_EXCEL_DOC');
  assert.equal(res.canFallbackToPublic, true);
  assert.match(res.message, /Excel \(\.xlsx\)/);
});

test('classifySheetsApiError includes signed-in email on 403 file permission denial', () => {
  const res = classifySheetsApiError(
    403,
    {
      error: {
        code: 403,
        message: 'The caller does not have permission',
        status: 'PERMISSION_DENIED',
      },
    },
    'baokx2k3@gmail.com'
  );
  assert.equal(res.reason, 'PERMISSION_DENIED');
  assert.equal(res.canFallbackToPublic, true);
  assert.match(res.message, /baokx2k3@gmail\.com/);
});

test('classifySheetsApiError handles 401 and 404 accurately', () => {
  const unauth = classifySheetsApiError(401, { error: { message: 'Invalid Credentials' } });
  assert.equal(unauth.reason, 'UNAUTHENTICATED');
  assert.equal(unauth.canRetryConsent, true);

  const notFound = classifySheetsApiError(404, { error: { message: 'Requested entity was not found.' } });
  assert.equal(notFound.reason, 'NOT_FOUND');
  assert.equal(notFound.canFallbackToPublic, false);
});

test('classifyGoogleSignInError separates auth/unauthorized-domain from 403 access_denied', () => {
  const domainErr = classifyGoogleSignInError(
    { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
    { hostname: 'cap-manager-v2.onrender.com', projectId: 'gen-lang-client-0719221768' }
  );
  assert.equal(domainErr.reason, 'UNAUTHORIZED_DOMAIN');
  assert.match(domainErr.message, /cap-manager-v2\.onrender\.com/);
  assert.match(domainErr.message, /gen-lang-client-0719221768/);
  assert.doesNotMatch(domainErr.message, /403 access_denied/);

  const accessDenied = classifyGoogleSignInError(
    { code: 'auth/internal-error', message: 'Error: access_denied' },
    { hostname: 'cap-manager-v2.onrender.com', projectId: 'gen-lang-client-0719221768' }
  );
  assert.equal(accessDenied.reason, 'ACCESS_DENIED');
  assert.match(accessDenied.message, /403 access_denied/);
  assert.match(accessDenied.message, /gen-lang-client-0719221768/);
});
