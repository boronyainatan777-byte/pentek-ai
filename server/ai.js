/**
 * Szerveroldali AI-híd.
 *
 * Az API-kulcs kizárólag a Node folyamat környezetéből olvasható, a böngésző
 * soha nem kapja meg. A szolgáltató OpenAI-kompatibilis /chat/completions
 * végpontot kell hogy kínáljon (OpenAI, OpenRouter, helyi LLM, stb.).
 */

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const MAX_HISTORY_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 4000;
const MAX_TOTAL_CHARS = 24000;
const REQUEST_TIMEOUT_MS = 45000;

export class AiError extends Error {
  constructor(code, message, status, cause) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
    this.cause = cause;
  }
}

/** A kliensnek küldhető, magyar nyelvű hibaüzenetek. */
export const AI_ERRORS = {
  not_configured:
    'Az AI-háttér még nincs beállítva a szerveren. Állítsd be a PENTEK_AI_API_KEY környezeti változót, majd indítsd újra az alkalmazást.',
  auth_error:
    'A szerveroldali AI-kulcs érvénytelen vagy lejárt. Ellenőrizd a PENTEK_AI_API_KEY beállítást.',
  rate_limited:
    'Az AI-szolgáltató átmenetileg korlátozza a kéréseket. Várj egy kicsit, majd próbáld újra.',
  timeout:
    'Az AI-szolgáltató nem válaszolt időben. Próbáld újra rövidebb kérdéssel.',
  upstream_unavailable:
    'Nem sikerült elérni az AI-szolgáltatót. Ellenőrizd a szerver internetkapcsolatát, majd próbáld újra.',
  upstream_error:
    'Az AI-szolgáltató hibát jelzett. Próbáld újra később.',
  invalid_response:
    'Az AI-szolgáltató nem adott értelmezhető választ. Próbáld újra.',
};

/** A környezeti változókból olvasott konfiguráció (kulcs nélkül kiadva). */
export function readAiConfig(env = process.env) {
  const apiKey = (env.PENTEK_AI_API_KEY || env.OPENAI_API_KEY || '').trim();
  const baseUrl = (env.PENTEK_AI_BASE_URL || env.OPENAI_BASE_URL || DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const model = (env.PENTEK_AI_MODEL || env.OPENAI_MODEL || DEFAULT_MODEL).trim();

  return {
    apiKey,
    baseUrl,
    model,
    configured: apiKey.length > 0,
  };
}

/** A kliens felé biztonságosan kiadható állapot (soha nem tartalmaz kulcsot). */
export function publicAiStatus(config = readAiConfig()) {
  return {
    aiConfigured: config.configured,
    model: config.configured ? config.model : null,
    provider: config.configured ? safeHost(config.baseUrl) : null,
  };
}

function safeHost(baseUrl) {
  try {
    return new URL(baseUrl).host;
  } catch {
    return null;
  }
}

export function buildSystemPrompt(now = new Date()) {
  const formatted = new Intl.DateTimeFormat('hu-HU', {
    timeZone: 'Europe/Budapest',
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(now);

  return [
    'PÉNTEK vagy: magyar nyelvű személyi AI-asszisztens.',
    `A pontos helyi idő most: ${formatted} (Európa/Budapest).`,
    'Szabályok:',
    '- Mindig magyarul válaszolj, természetes, közvetlen stílusban.',
    '- Légy tömör és gyakorlatias: a lényeggel kezdd, utána részletezz, ha kell.',
    '- Ha a felhasználó hosszabb szöveget, listát vagy e-mailt kér, azt használható formában add meg.',
    '- Ha valamit nem tudsz biztosan (pl. valós idejű adat, esemény, aktuális ár), mondd meg őszintén, és ne találj ki adatot, forrást vagy linket.',
    '- Ne állítsd magadról, hogy ember vagy, és ne kérj érzékeny személyes adatot.',
    '- Ha a felhasználó orvosi, jogi vagy pénzügyi döntéshez kér segítséget, adj hasznos tájékoztatást, de jelezd, hogy szakértői ellenőrzés szükséges.',
  ].join('\n');
}

/**
 * A kliens üzeneteinek szigorú validálása.
 * @returns {{messages: Array<{role: string, content: string}>}|{error: string}}
 */
export function validateMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: 'A "messages" mező nem lehet üres, és tömbnek kell lennie.' };
  }
  if (raw.length > MAX_HISTORY_MESSAGES) {
    return { error: `Legfeljebb ${MAX_HISTORY_MESSAGES} üzenet küldhető egyszerre.` };
  }

  const messages = [];
  let total = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      return { error: 'Minden üzenet objektum kell legyen.' };
    }
    const role = item.role;
    if (role !== 'user' && role !== 'assistant') {
      return { error: 'Csak "user" és "assistant" szerep engedélyezett.' };
    }
    if (typeof item.content !== 'string') {
      return { error: 'Az üzenet tartalma szöveg kell legyen.' };
    }
    const content = item.content.trim();
    if (!content) {
      return { error: 'Az üzenet tartalma nem lehet üres.' };
    }
    if (content.length > MAX_MESSAGE_CHARS) {
      return { error: `Egy üzenet legfeljebb ${MAX_MESSAGE_CHARS} karakter lehet.` };
    }
    total += content.length;
    messages.push({ role, content });
  }

  if (total > MAX_TOTAL_CHARS) {
    return { error: `A beszélgetés összesen legfeljebb ${MAX_TOTAL_CHARS} karakter lehet.` };
  }
  if (messages[messages.length - 1].role !== 'user') {
    return { error: 'Az utolsó üzenet a felhasználótól kell hogy származzon.' };
  }

  return { messages };
}

function extractReply(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string' && content.trim()) {
    return content.trim();
  }
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('')
      .trim();
    if (joined) return joined;
  }
  return '';
}

/**
 * Válasz kérése az AI-szolgáltatótól.
 * @param {{messages: Array<{role: string, content: string}>, config?: object, fetchImpl?: Function, timeoutMs?: number}} options
 * @returns {Promise<{reply: string, model: string}>}
 */
export async function requestCompletion({
  messages,
  config = readAiConfig(),
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  if (!config.configured) {
    throw new AiError('not_configured', AI_ERRORS.not_configured, 503);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'system', content: buildSystemPrompt() }, ...messages],
        temperature: 0.6,
        max_tokens: 900,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      // Az upstream hiba törzsét csak szerveroldalon naplózzuk, a kliens nem kaphatja meg.
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 500);
      } catch {
        detail = '';
      }

      if (response.status === 401 || response.status === 403) {
        throw new AiError('auth_error', AI_ERRORS.auth_error, 503, detail);
      }
      if (response.status === 429) {
        throw new AiError('rate_limited', AI_ERRORS.rate_limited, 429, detail);
      }
      if (response.status === 408 || response.status === 504) {
        throw new AiError('timeout', AI_ERRORS.timeout, 504, detail);
      }
      throw new AiError('upstream_error', AI_ERRORS.upstream_error, 502, detail);
    }

    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new AiError('invalid_response', AI_ERRORS.invalid_response, 502, error);
    }

    const reply = extractReply(data);
    if (!reply) {
      throw new AiError('invalid_response', AI_ERRORS.invalid_response, 502);
    }

    return { reply, model: data?.model || config.model };
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (error?.name === 'AbortError') {
      throw new AiError('timeout', AI_ERRORS.timeout, 504, error);
    }
    throw new AiError('upstream_unavailable', AI_ERRORS.upstream_unavailable, 502, error);
  } finally {
    clearTimeout(timer);
  }
}

export const limits = {
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_CHARS,
  MAX_TOTAL_CHARS,
  REQUEST_TIMEOUT_MS,
};
