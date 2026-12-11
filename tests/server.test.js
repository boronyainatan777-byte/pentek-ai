import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

import { createApp } from '../server/index.js';
import { readAiConfig, publicAiStatus, validateMessages } from '../server/ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distIndex = path.resolve(__dirname, '..', 'dist', 'index.html');

const ENV_KEYS = ['PENTEK_AI_API_KEY', 'PENTEK_AI_BASE_URL', 'PENTEK_AI_MODEL', 'OPENAI_API_KEY'];
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
}

function clearAiEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

async function startApp() {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

async function stopServer(server) {
  server.close();
  await once(server, 'close');
}

async function withApp(run) {
  const { server, base } = await startApp();
  try {
    await run(base);
  } finally {
    await stopServer(server);
  }
}

async function startStubProvider(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch {
        parsed = null;
      }
      calls.push({ method: req.method, url: req.url, headers: req.headers, body: parsed });
      handler(req, res);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}`, calls };
}

function jsonResponse(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function postChat(base, payload) {
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { response, text, json };
}

after(() => {
  restoreEnv();
});

describe('nyilvános API', () => {
  it('állapotvégpont él', async () => {
    await withApp(async (base) => {
      const response = await fetch(`${base}/api/health`);
      const data = await response.json();
      assert.equal(response.status, 200);
      assert.equal(data.ok, true);
      assert.equal(data.app, 'PÉNTEK');
      assert.equal(data.status, 'healthy');
    });
  });

  it('a konfiguráció nem szivárogtat kulcsot', async () => {
    clearAiEnv();
    await withApp(async (base) => {
      const response = await fetch(`${base}/api/config`);
      const data = await response.json();
      assert.equal(response.status, 200);
      assert.equal(data.aiConfigured, false);
      assert.equal(data.model, null);
      assert.equal(data.language, 'hu-HU');
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const raw = JSON.stringify(data);
      assert.ok(!raw.toLowerCase().includes('apikey'));
      assert.ok(!raw.includes('sk-'));
    });
  });

  it('kulcs nélkül őszinte hibát ad, nem szimulált választ', async () => {
    clearAiEnv();
    await withApp(async (base) => {
      const { response, json, text } = await postChat(base, {
        messages: [{ role: 'user', content: 'Szia PÉNTEK!' }],
      });
      assert.equal(response.status, 503);
      assert.equal(json.code, 'not_configured');
      assert.match(json.message, /PENTEK_AI_API_KEY/);
      assert.ok(!text.includes('sk-'));
    });
  });

  it('elutasítja a hibás kéréstörzset', async () => {
    clearAiEnv();
    await withApp(async (base) => {
      const empty = await postChat(base, { messages: [] });
      assert.equal(empty.response.status, 400);
      assert.equal(empty.json.code, 'invalid_request');

      const badRole = await postChat(base, { messages: [{ role: 'system', content: 'x' }] });
      assert.equal(badRole.response.status, 400);

      const assistantLast = await postChat(base, {
        messages: [
          { role: 'user', content: 'Szia' },
          { role: 'assistant', content: 'Szia!' },
        ],
      });
      assert.equal(assistantLast.response.status, 400);

      const tooLong = await postChat(base, {
        messages: [{ role: 'user', content: 'a'.repeat(5000) }],
      });
      assert.equal(tooLong.response.status, 400);

      const noJson = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{nem json',
      });
      assert.equal(noJson.status, 400);
    });
  });

  it('ismeretlen API-végpont 404', async () => {
    await withApp(async (base) => {
      const response = await fetch(`${base}/api/unknown`);
      assert.equal(response.status, 404);
      const data = await response.json();
      assert.equal(data.code, 'not_found');
    });
  });

  it('korlátozza a túl gyakori kéréseket', async () => {
    clearAiEnv();
    await withApp(async (base) => {
      let lastStatus = 0;
      for (let index = 0; index < 31; index += 1) {
        const { response } = await postChat(base, { messages: [{ role: 'user', content: 'Szia' }] });
        lastStatus = response.status;
      }
      assert.equal(lastStatus, 429);
    });
  });
});

describe('AI-proxy beállított kulccsal', () => {
  let stub;

  before(async () => {
    stub = await startStubProvider((req, res) => {
      jsonResponse(res, 200, {
        model: 'stub-model-1',
        choices: [{ message: { role: 'assistant', content: 'Szia! Itt vagyok, miben segíthetek?' } }],
      });
    });
  });

  after(async () => {
    await stopServer(stub.server);
  });

  it('továbbítja a kérést a szerveroldali kulccsal, és a kulcs nem kerül a válaszba', async () => {
    process.env.PENTEK_AI_API_KEY = 'test-key-abc123';
    process.env.PENTEK_AI_BASE_URL = stub.base;
    process.env.PENTEK_AI_MODEL = 'stub-model-1';

    await withApp(async (base) => {
      const { response, json, text } = await postChat(base, {
        messages: [{ role: 'user', content: 'Szia PÉNTEK!' }],
      });

      assert.equal(response.status, 200);
      assert.equal(json.ok, true);
      assert.equal(json.reply, 'Szia! Itt vagyok, miben segíthetek?');
      assert.equal(json.model, 'stub-model-1');
      assert.ok(!text.includes('test-key-abc123'));

      const call = stub.calls.at(-1);
      assert.equal(call.url, '/chat/completions');
      assert.equal(call.headers.authorization, 'Bearer test-key-abc123');
      assert.equal(call.body.model, 'stub-model-1');
      assert.equal(call.body.messages[0].role, 'system');
      assert.match(call.body.messages[0].content, /PÉNTEK/);
      assert.equal(call.body.messages[1].content, 'Szia PÉNTEK!');
    });
  });

  it('a szolgáltatói hibát magyar, kulcs nélküli üzenetre képezi le', async () => {
    const failing = await startStubProvider((req, res) => {
      jsonResponse(res, 401, { error: { message: 'Incorrect API key provided: sk-live-secret' } });
    });

    process.env.PENTEK_AI_API_KEY = 'test-key-abc123';
    process.env.PENTEK_AI_BASE_URL = failing.base;

    try {
      await withApp(async (base) => {
        const { response, json, text } = await postChat(base, {
          messages: [{ role: 'user', content: 'Szia' }],
        });
        assert.equal(response.status, 503);
        assert.equal(json.code, 'auth_error');
        assert.match(json.message, /PENTEK_AI_API_KEY/);
        assert.ok(!text.includes('sk-live-secret'));
      });
    } finally {
      await stopServer(failing.server);
    }
  });

  it('az upstream 5xx hibát 502-re képezi le', async () => {
    const failing = await startStubProvider((req, res) => {
      jsonResponse(res, 500, { error: 'internal' });
    });

    process.env.PENTEK_AI_API_KEY = 'test-key-abc123';
    process.env.PENTEK_AI_BASE_URL = failing.base;

    try {
      await withApp(async (base) => {
        const { response, json } = await postChat(base, {
          messages: [{ role: 'user', content: 'Szia' }],
        });
        assert.equal(response.status, 502);
        assert.equal(json.code, 'upstream_error');
      });
    } finally {
      await stopServer(failing.server);
    }
  });

  it('az értelmezhetetlen upstream választ jelzi', async () => {
    const failing = await startStubProvider((req, res) => {
      jsonResponse(res, 200, { choices: [] });
    });

    process.env.PENTEK_AI_API_KEY = 'test-key-abc123';
    process.env.PENTEK_AI_BASE_URL = failing.base;

    try {
      await withApp(async (base) => {
        const { response, json } = await postChat(base, {
          messages: [{ role: 'user', content: 'Szia' }],
        });
        assert.equal(response.status, 502);
        assert.equal(json.code, 'invalid_response');
      });
    } finally {
      await stopServer(failing.server);
    }
  });
});

describe('kliens kiszolgálása', () => {
  it('a felépített PWA-t szolgálja ki a gyökérben', async (t) => {
    if (!fs.existsSync(distIndex)) {
      t.skip('A dist/index.html nem létezik – futtasd előbb: npm run build');
      return;
    }
    await withApp(async (base) => {
      const response = await fetch(`${base}/`);
      const html = await response.text();
      assert.equal(response.status, 200);
      assert.match(html, /PÉNTEK/);
      assert.match(html, /manifest\.webmanifest/);

      const manifest = await fetch(`${base}/manifest.webmanifest`);
      assert.equal(manifest.status, 200);
      const manifestJson = await manifest.json();
      assert.equal(manifestJson.short_name, 'PÉNTEK');
      assert.equal(manifestJson.display, 'standalone');

      const sw = await fetch(`${base}/sw.js`);
      assert.equal(sw.status, 200);
      assert.equal(sw.headers.get('cache-control'), 'no-cache');

      const csp = response.headers.get('content-security-policy');
      assert.match(csp, /default-src 'self'/);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    });
  });

  it('az ismeretlen útvonalat az SPA kapja', async (t) => {
    if (!fs.existsSync(distIndex)) {
      t.skip('A dist/index.html nem létezik – futtasd előbb: npm run build');
      return;
    }
    await withApp(async (base) => {
      const response = await fetch(`${base}/beszelgetes/123`);
      assert.equal(response.status, 200);
      assert.match(await response.text(), /PÉNTEK/);
    });
  });
});

describe('segédfüggvények', () => {
  it('a konfiguráció a kulcsot csak jelzi, nem adja ki', () => {
    const config = readAiConfig({ PENTEK_AI_API_KEY: 'titok-123', PENTEK_AI_BASE_URL: 'https://api.example.com/v1/' });
    assert.equal(config.configured, true);
    assert.equal(config.baseUrl, 'https://api.example.com/v1');
    const status = publicAiStatus(config);
    assert.equal(status.aiConfigured, true);
    assert.equal(status.provider, 'api.example.com');
    assert.ok(!JSON.stringify(status).includes('titok-123'));
  });

  it('üres kulcs esetén nem beállított', () => {
    const config = readAiConfig({ PENTEK_AI_API_KEY: '   ' });
    assert.equal(config.configured, false);
  });

  it('validálja az üzenetlistát', () => {
    assert.equal(validateMessages([{ role: 'user', content: 'Szia' }]).messages.length, 1);
    assert.ok(validateMessages([]).error);
    assert.ok(validateMessages([{ role: 'tool', content: 'x' }]).error);
    assert.ok(validateMessages([{ role: 'user', content: '   ' }]).error);
    assert.ok(validateMessages([{ role: 'user', content: 'x'.repeat(4001) }]).error);
    const many = Array.from({ length: 41 }, () => ({ role: 'user', content: 'x' }));
    assert.ok(validateMessages(many).error);
  });
});
