import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  AiError,
  AI_ERRORS,
  publicAiStatus,
  readAiConfig,
  requestCompletion,
  validateMessages,
} from './ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;

/** Egyszerű, memóriabeli kéréskorlát az AI-végpont túlterhelése ellen. */
function createChatRateLimit() {
  const rateBuckets = new Map();

  return function chatRateLimit(req, res, next) {
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const bucket = (rateBuckets.get(key) || []).filter((at) => now - at < RATE_WINDOW_MS);

    if (bucket.length >= RATE_MAX_REQUESTS) {
      const retryAfter = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - bucket[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        ok: false,
        code: 'rate_limited',
        message: `Túl sok kérés rövid idő alatt. Próbáld újra ${retryAfter} másodperc múlva.`,
      });
    }

    bucket.push(now);
    rateBuckets.set(key, bucket);

    if (rateBuckets.size > 5000) {
      for (const [ip, times] of rateBuckets) {
        if (times.every((at) => now - at >= RATE_WINDOW_MS)) rateBuckets.delete(ip);
      }
    }

    return next();
  };
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "manifest-src 'self'",
      "worker-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  next();
}

export function createApp() {
  const app = express();
  const chatRateLimit = createChatRateLimit();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, app: 'PÉNTEK', status: 'healthy', time: new Date().toISOString() });
  });

  app.get('/api/config', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      app: 'PÉNTEK',
      language: 'hu-HU',
      ...publicAiStatus(readAiConfig()),
      speech: {
        recognition: 'browser',
        synthesis: 'browser',
      },
    });
  });

  app.post('/api/chat', chatRateLimit, async (req, res) => {
    const validation = validateMessages(req.body?.messages);
    if (validation.error) {
      return res.status(400).json({ ok: false, code: 'invalid_request', message: validation.error });
    }

    const config = readAiConfig();

    try {
      const result = await requestCompletion({ messages: validation.messages, config });
      return res.json({ ok: true, reply: result.reply, model: result.model });
    } catch (error) {
      const aiError =
        error instanceof AiError
          ? error
          : new AiError('server_error', 'Váratlan szerverhiba történt. Próbáld újra.', 500);

      if (aiError.cause) {
        // Diagnosztika csak a szerver naplójában; a kulcs soha nem kerül ki.
        console.error(`[PÉNTEK] AI hiba (${aiError.code}):`, String(aiError.cause).slice(0, 500));
      }

      return res.status(aiError.status).json({
        ok: false,
        code: aiError.code,
        message: aiError.message || AI_ERRORS.upstream_error,
      });
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ ok: false, code: 'not_found', message: 'Ismeretlen API-végpont.' });
  });

  app.use(
    express.static(distDir, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (/\/assets\//.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );

  // SPA-visszaesés: minden nem API GET kérés az index.html-t kapja.
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();

    const indexPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexPath)) {
      return res
        .status(503)
        .type('text/plain; charset=utf-8')
        .send('A PÉNTEK kliens még nincs felépítve. Futtasd: npm install && npm run build');
    }

    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(indexPath);
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, '0.0.0.0', () => {
    const status = publicAiStatus(readAiConfig());
    console.log(`PÉNTEK szerver fut: http://0.0.0.0:${port}`);
    console.log(
      status.aiConfigured
        ? `AI-háttér beállítva (${status.provider}, modell: ${status.model}).`
        : 'FIGYELEM: nincs AI-kulcs beállítva (PENTEK_AI_API_KEY), a beszélgetés nem fog működni.',
    );
  });
}
