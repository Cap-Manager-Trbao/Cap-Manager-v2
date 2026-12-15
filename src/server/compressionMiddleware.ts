import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:text\/(?!event-stream)|application\/(?:json|javascript|ecmascript|xml|xhtml\+xml|wasm|manifest\+json)|image\/svg\+xml)/i;

export function isCompressibleContentType(contentType: unknown): boolean {
  const raw = Array.isArray(contentType) ? contentType[0] : contentType;
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const mime = raw.split(';')[0].trim();
  return COMPRESSIBLE_CONTENT_TYPE_RE.test(mime);
}

export function clientAcceptsGzip(acceptEncodingHeader: unknown): boolean {
  const raw = Array.isArray(acceptEncodingHeader)
    ? acceptEncodingHeader.join(',')
    : String(acceptEncodingHeader || '');
  return /\bgzip\b/i.test(raw);
}

function appendVaryAcceptEncoding(res: Response): void {
  const existing = res.getHeader('Vary');
  if (!existing) {
    res.setHeader('Vary', 'Accept-Encoding');
    return;
  }
  const str = Array.isArray(existing) ? existing.join(', ') : String(existing);
  if (!/\baccept-encoding\b/i.test(str)) {
    res.setHeader('Vary', `${str}, Accept-Encoding`);
  }
}

function toBuffer(chunk: unknown, encoding?: BufferEncoding): Buffer | null {
  if (chunk === undefined || chunk === null) return null;
  if (Buffer.isBuffer(chunk)) return chunk;
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (typeof chunk === 'string') {
    return Buffer.from(chunk, encoding || 'utf8');
  }
  return null;
}

export function createResponseGzipMiddleware(minBytes = 1024) {
  return function responseGzipMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    if (req.method === 'HEAD' || !clientAcceptsGzip(req.headers['accept-encoding'])) {
      next();
      return;
    }

    const origWrite = res.write.bind(res) as (...args: any[]) => boolean;
    const origEnd = res.end.bind(res) as (...args: any[]) => Response;

    let decided = false;
    let gzipStream: zlib.Gzip | null = null;
    let ended = false;
    let endCallback: (() => void) | undefined;
    let needsResDrain = false;
    let pausedForSocketDrain = false;

    const canCompressCurrentResponse = (knownLength: number | null): boolean => {
      if (res.headersSent) return false;
      if (res.statusCode === 204 || res.statusCode === 206 || res.statusCode === 304) return false;
      if (res.getHeader('Content-Encoding')) return false;
      if (res.getHeader('Content-Range')) return false;
      const cc = String(res.getHeader('Cache-Control') || '');
      if (/\bno-transform\b/i.test(cc)) return false;
      if (!isCompressibleContentType(res.getHeader('Content-Type'))) return false;
      if (knownLength !== null && knownLength < minBytes) return false;
      return true;
    };

    const initGzipStream = (): zlib.Gzip => {
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', 'gzip');
      appendVaryAcceptEncoding(res);
      const gz = zlib.createGzip({ level: 6 });

      const onSocketDrain = () => {
        if (pausedForSocketDrain) {
          pausedForSocketDrain = false;
          if (!gz.destroyed) gz.resume();
        }
      };
      const onClose = () => {
        res.off('drain', onSocketDrain);
        if (!gz.destroyed) gz.destroy();
      };

      res.on('drain', onSocketDrain);
      res.once('close', onClose);

      gz.on('drain', () => {
        if (needsResDrain && !res.writableEnded) {
          needsResDrain = false;
          res.emit('drain');
        }
      });

      gz.on('data', (outChunk: Buffer) => {
        if (!res.writableEnded) {
          const ok = origWrite(outChunk);
          if (!ok) {
            pausedForSocketDrain = true;
            gz.pause();
          }
        }
      });

      gz.on('end', () => {
        res.off('drain', onSocketDrain);
        res.off('close', onClose);
        if (!res.writableEnded) {
          origEnd(endCallback);
        } else if (endCallback) {
          endCallback();
        }
      });

      gz.on('error', () => {
        res.off('drain', onSocketDrain);
        res.off('close', onClose);
        if (!res.writableEnded) {
          origEnd(endCallback);
        }
      });

      gzipStream = gz;
      return gz;
    };

    res.write = function patchedWrite(
      chunk: any,
      encoding?: BufferEncoding | ((error: Error | null | undefined) => void),
      cb?: (error: Error | null | undefined) => void
    ): boolean {
      const enc = typeof encoding === 'string' ? encoding : undefined;
      const callback = typeof encoding === 'function' ? encoding : cb;
      const buf = toBuffer(chunk, enc);

      if (!decided) {
        if (buf && buf.length === 0 && !res.getHeader('Content-Length')) {
          return origWrite(chunk, encoding as any, cb);
        }
        decided = true;
        const headerLenRaw = Number(res.getHeader('Content-Length'));
        const knownLen =
          Number.isFinite(headerLenRaw) && headerLenRaw > 0
            ? headerLenRaw
            : buf
            ? buf.length
            : 0;
        if (buf && canCompressCurrentResponse(knownLen)) {
          const gz = initGzipStream();
          const ok = gz.write(buf, callback);
          if (!ok) needsResDrain = true;
          return ok;
        }
        return origWrite(chunk, encoding as any, cb);
      }

      if (gzipStream) {
        const ok = buf
          ? gzipStream.write(buf, callback)
          : enc
          ? gzipStream.write(chunk, enc, callback)
          : gzipStream.write(chunk, callback);
        if (!ok) needsResDrain = true;
        return ok;
      }
      return origWrite(chunk, encoding as any, cb);
    } as typeof res.write;

    res.end = function patchedEnd(
      chunk?: any,
      encoding?: BufferEncoding | (() => void),
      cb?: () => void
    ): Response {
      if (ended) return res;
      ended = true;

      const hasChunk = typeof chunk !== 'function' && chunk !== undefined && chunk !== null;
      const enc = typeof encoding === 'string' ? encoding : undefined;
      const callback =
        typeof chunk === 'function'
          ? chunk
          : typeof encoding === 'function'
          ? encoding
          : cb;

      if (!decided) {
        decided = true;
        const buf = hasChunk ? toBuffer(chunk, enc) : null;
        if (!buf || !canCompressCurrentResponse(buf.length)) {
          if (hasChunk) {
            return origEnd(chunk, encoding as any, cb);
          }
          return origEnd(callback);
        }

        res.removeHeader('Content-Length');
        res.setHeader('Content-Encoding', 'gzip');
        appendVaryAcceptEncoding(res);

        zlib.gzip(buf, { level: 6 }, (err, compressed) => {
          if (res.writableEnded) {
            if (callback) callback();
            return;
          }
          if (err || !compressed) {
            if (!res.headersSent) {
              res.removeHeader('Content-Encoding');
            }
            origEnd(buf, callback);
            return;
          }
          origEnd(compressed, callback);
        });
        return res;
      }

      if (gzipStream) {
        endCallback = callback;
        if (hasChunk) {
          const buf = toBuffer(chunk, enc);
          if (buf) {
            gzipStream.end(buf);
          } else if (enc) {
            gzipStream.end(chunk, enc);
          } else {
            gzipStream.end(chunk);
          }
        } else {
          gzipStream.end();
        }
        return res;
      }

      if (hasChunk) {
        return origEnd(chunk, encoding as any, cb);
      }
      return origEnd(callback);
    } as typeof res.end;

    next();
  };
}
