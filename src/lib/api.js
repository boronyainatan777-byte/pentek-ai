const REQUEST_TIMEOUT_MS = 60_000;

async function parseJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function fetchConfig() {
  const response = await fetch('/api/config', { headers: { Accept: 'application/json' } });
  const data = await parseJson(response);
  if (!response.ok || !data?.ok) {
    throw new Error(data?.message || 'A szerver konfigurációja nem érhető el.');
  }
  return data;
}

export async function sendChat(messages) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ messages }),
      signal: controller.signal,
    });

    const data = await parseJson(response);

    if (!response.ok || !data?.ok) {
      const error = new Error(
        data?.message || 'A szerver nem adott értelmezhető választ. Próbáld újra.',
      );
      error.code = data?.code || (response.status === 429 ? 'rate_limited' : 'request_failed');
      error.status = response.status;
      throw error;
    }

    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error('A válasz túl sokáig tartott. Próbáld újra.');
      timeoutError.code = 'timeout';
      throw timeoutError;
    }
    if (!error.code) {
      const networkError = new Error(
        'Nem sikerült elérni a PÉNTEK szervert. Ellenőrizd az internetkapcsolatot, majd próbáld újra.',
      );
      networkError.code = 'network_error';
      throw networkError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
