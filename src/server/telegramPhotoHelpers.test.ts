import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMultipartFormDataBuffer,
  classifyTelegramPhotoFailure,
  decodeTelegramPhotoMetaHeader,
  parseTelegramImageBuffer,
  parseTelegramImagePayload,
} from './telegramPhotoHelpers.ts';

test('parseTelegramImagePayload accepts PNG and JPEG data URLs, raw base64, and binary Buffers', () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const pngRes = parseTelegramImagePayload(`data:image/png;base64,${pngBytes.toString('base64')}`);
  assert.equal(pngRes.ok, true);
  if (pngRes.ok) {
    assert.equal(pngRes.mimeType, 'image/png');
    assert.equal(pngRes.filename, 'bang-chia-cap.png');
    assert.equal(pngRes.buffer.length, pngBytes.length);
  }

  const pngBufRes = parseTelegramImagePayload(pngBytes);
  assert.equal(pngBufRes.ok, true);
  if (pngBufRes.ok) {
    assert.equal(pngBufRes.mimeType, 'image/png');
    assert.equal(pngBufRes.buffer, pngBytes);
  }

  const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const jpgRes = parseTelegramImagePayload(`data:image/jpeg;base64,${jpgBytes.toString('base64')}`);
  assert.equal(jpgRes.ok, true);
  if (jpgRes.ok) {
    assert.equal(jpgRes.mimeType, 'image/jpeg');
    assert.equal(jpgRes.filename, 'bang-chia-cap.jpg');
  }

  const jpgBufRes = parseTelegramImageBuffer(jpgBytes);
  assert.equal(jpgBufRes.ok, true);
  if (jpgBufRes.ok) {
    assert.equal(jpgBufRes.mimeType, 'image/jpeg');
    assert.equal(jpgBufRes.filename, 'bang-chia-cap.jpg');
  }
});

test('parseTelegramImagePayload rejects invalid base64, corrupted headers, and oversized images', () => {
  assert.equal(parseTelegramImagePayload('').ok, false);
  assert.equal(parseTelegramImageBuffer(Buffer.alloc(0)).ok, false);
  assert.equal(parseTelegramImagePayload('not!valid!base64').ok, false);
  assert.equal(
    parseTelegramImagePayload(Buffer.from('plain text payload').toString('base64')).ok,
    false
  );
  const hugePng = Buffer.alloc(5 * 1024 * 1024 + 32, 0);
  hugePng[0] = 0x89;
  hugePng[1] = 0x50;
  hugePng[2] = 0x4e;
  hugePng[3] = 0x47;
  assert.equal(parseTelegramImagePayload(hugePng.toString('base64')).ok, false);
  assert.equal(parseTelegramImageBuffer(hugePng).ok, false);
});

test('decodeTelegramPhotoMetaHeader parses UTF-8 base64 JSON metadata and rejects malformed inputs', () => {
  const payload = {
    groupId: 'group-1',
    caption: 'Bảng chia cap Nhóm 1 🔥',
    distributionDate: '2026-12-16',
    matrixHash: 'abc123',
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  const decoded = decodeTelegramPhotoMetaHeader(encoded);
  assert.deepEqual(decoded, payload);
  assert.equal(decodeTelegramPhotoMetaHeader(''), null);
  assert.equal(decodeTelegramPhotoMetaHeader('!!!invalid!!!'), null);
  assert.equal(
    decodeTelegramPhotoMetaHeader(Buffer.from('[1,2,3]', 'utf8').toString('base64')),
    null
  );
});

test('classifyTelegramPhotoFailure identifies Send Media restrictions, sendDocument triggers, and 429 backoff', () => {
  const mediaForbidden = classifyTelegramPhotoFailure(
    400,
    'Bad Request: not enough rights to send photos to the chat'
  );
  assert.equal(mediaForbidden.fatalPermissionOrRecipient, true);
  assert.equal(mediaForbidden.shouldFallbackToDocument, false);
  assert.ok(mediaForbidden.friendlyError.includes('Send Media'));

  const dimErr = classifyTelegramPhotoFailure(400, 'Bad Request: PHOTO_INVALID_DIMENSIONS');
  assert.equal(dimErr.fatalPermissionOrRecipient, false);
  assert.equal(dimErr.shouldFallbackToDocument, true);

  const imgProcErr = classifyTelegramPhotoFailure(400, 'Bad Request: IMAGE_PROCESS_FAILED');
  assert.equal(imgProcErr.shouldFallbackToDocument, true);

  const floodErr = classifyTelegramPhotoFailure(429, 'Too Many Requests: retry after 2', 2);
  assert.equal(floodErr.retryAfterMs, 2000);
  assert.equal(floodErr.fatalPermissionOrRecipient, false);

  const clampedFlood = classifyTelegramPhotoFailure(429, 'Too Many Requests: retry after 30', 30);
  assert.equal(clampedFlood.retryAfterMs, 8000);
});

test('buildMultipartFormDataBuffer formats boundary, UTF-8 fields, and binary image bytes accurately', () => {
  const pngPayload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff]);
  const { body, contentType } = buildMultipartFormDataBuffer(
    [
      { name: 'chat_id', value: '-10012345' },
      { name: 'caption', value: 'Bảng chia cap Nhóm 1' },
      { name: 'parse_mode', value: 'HTML' },
    ],
    {
      name: 'photo',
      filename: 'bang-chia-cap.png',
      contentType: 'image/png',
      data: pngPayload,
    },
    '----TestBoundary123'
  );

  assert.equal(contentType, 'multipart/form-data; boundary=----TestBoundary123');
  const textView = body.toString('utf8');
  assert.ok(textView.includes('name="chat_id"\r\n\r\n-10012345\r\n'));
  assert.ok(textView.includes('name="caption"\r\n\r\nBảng chia cap Nhóm 1\r\n'));
  assert.ok(textView.includes('name="photo"; filename="bang-chia-cap.png"\r\nContent-Type: image/png\r\n\r\n'));
  assert.ok(body.includes(pngPayload));
  assert.ok(textView.endsWith('\r\n------TestBoundary123--\r\n'));
});
