import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import {
  clientAcceptsGzip,
  createResponseGzipMiddleware,
  isCompressibleContentType,
} from './compressionMiddleware.ts';

async function requestLocal(
  port: number,
  urlPath: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('compressionMiddleware', () => {
  it('identifies compressible content types and Accept-Encoding header', () => {
    assert.equal(isCompressibleContentType('application/json; charset=utf-8'), true);
    assert.equal(isCompressibleContentType('application/javascript'), true);
    assert.equal(isCompressibleContentType('text/css'), true);
    assert.equal(isCompressibleContentType('image/svg+xml'), true);
    assert.equal(isCompressibleContentType('image/png'), false);
    assert.equal(isCompressibleContentType('text/event-stream'), false);

    assert.equal(clientAcceptsGzip('gzip, deflate, br'), true);
    assert.equal(clientAcceptsGzip('deflate'), false);
  });

  it('compresses large JSON and streamed JS while skipping small payloads and PNG images', async () => {
    const app = express();
    app.use(createResponseGzipMiddleware(1024));

    const largeItems = Array.from({ length: 120 }, (_, i) => ({
      id: `item-${i}`,
      name: `Campaign offer ${i} for CAP distribution`,
    }));

    app.get('/small', (_req, res) => {
      res.json({ ok: true });
    });
    app.get('/large', (_req, res) => {
      res.json({ items: largeItems });
    });
    app.get('/stream-js', (_req, res) => {
      const chunkA = `// header\n${'const x = 1;\n'.repeat(120)}`;
      const chunkB = `${'export const y = 2;\n'.repeat(80)}`;
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Content-Length', String(Buffer.byteLength(chunkA + chunkB)));
      res.write(chunkA);
      res.end(chunkB);
    });
    app.get('/png', (_req, res) => {
      res.setHeader('Content-Type', 'image/png');
      res.send(Buffer.alloc(2048, 0x89));
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const port = address.port;

    try {
      const small = await requestLocal(port, '/small', { 'accept-encoding': 'gzip' });
      assert.equal(small.status, 200);
      assert.equal(small.headers['content-encoding'], undefined);
      assert.deepEqual(JSON.parse(small.body.toString('utf8')), { ok: true });

      const large = await requestLocal(port, '/large', { 'accept-encoding': 'gzip, deflate' });
      assert.equal(large.status, 200);
      assert.equal(large.headers['content-encoding'], 'gzip');
      assert.match(String(large.headers.vary || ''), /Accept-Encoding/i);
      const unzipped = zlib.gunzipSync(large.body).toString('utf8');
      assert.deepEqual(JSON.parse(unzipped), { items: largeItems });

      const noAccept = await requestLocal(port, '/large', { 'accept-encoding': 'identity' });
      assert.equal(noAccept.headers['content-encoding'], undefined);
      assert.deepEqual(JSON.parse(noAccept.body.toString('utf8')), { items: largeItems });

      const streamJs = await requestLocal(port, '/stream-js', { 'accept-encoding': 'gzip' });
      assert.equal(streamJs.status, 200);
      assert.equal(streamJs.headers['content-encoding'], 'gzip');
      const unzippedJs = zlib.gunzipSync(streamJs.body).toString('utf8');
      assert.match(unzippedJs, /export const y = 2;/);

      const png = await requestLocal(port, '/png', { 'accept-encoding': 'gzip' });
      assert.equal(png.headers['content-encoding'], undefined);
      assert.equal(png.body.length, 2048);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('streams large express.static bundles (>256KB) and sendFile HTML without backpressure deadlock', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-gzip-static-'));
    const assetsDir = path.join(tmpDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const largeBundle = Array.from(
      { length: 9000 },
      (_, idx) => `export const item_${idx} = "cap_distribution_payload_${idx}_${Math.imul(idx + 1, 2654435761) >>> 0}";`
    ).join('\n');
    const htmlDoc = `<!doctype html><html><body>${'<div>CAP Manager</div>'.repeat(120)}</body></html>`;

    fs.writeFileSync(path.join(assetsDir, 'bundle.js'), largeBundle, 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'index.html'), htmlDoc, 'utf8');

    const app = express();
    app.use(createResponseGzipMiddleware(1024));
    app.use('/assets', express.static(assetsDir, { maxAge: '30d', immutable: true }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(tmpDir, 'index.html'));
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const port = address.port;

    try {
      const jsResp = await requestLocal(port, '/assets/bundle.js', { 'accept-encoding': 'gzip' });
      assert.equal(jsResp.status, 200);
      assert.equal(jsResp.headers['content-encoding'], 'gzip');
      assert.equal(zlib.gunzipSync(jsResp.body).toString('utf8'), largeBundle);

      const htmlResp = await requestLocal(port, '/', { 'accept-encoding': 'gzip' });
      assert.equal(htmlResp.status, 200);
      assert.equal(htmlResp.headers['content-encoding'], 'gzip');
      assert.equal(zlib.gunzipSync(htmlResp.body).toString('utf8'), htmlDoc);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
