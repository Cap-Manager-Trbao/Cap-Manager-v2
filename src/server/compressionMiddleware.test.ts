import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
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
});
