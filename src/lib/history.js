const CONVERSATIONS_KEY = 'pentek.conversations.v1';
const MAX_CONVERSATIONS = 60;

export function newId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createConversation() {
  const now = Date.now();
  return {
    id: newId(),
    title: 'Új beszélgetés',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export function titleFromText(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Új beszélgetés';
  return clean.length > 48 ? `${clean.slice(0, 48).trimEnd()}…` : clean;
}

function isValidMessage(message) {
  return (
    message &&
    typeof message === 'object' &&
    (message.role === 'user' || message.role === 'assistant') &&
    typeof message.content === 'string' &&
    typeof message.id === 'string'
  );
}

function isValidConversation(conversation) {
  return (
    conversation &&
    typeof conversation === 'object' &&
    typeof conversation.id === 'string' &&
    Array.isArray(conversation.messages) &&
    conversation.messages.every(isValidMessage)
  );
}

/** Előzmények betöltése a böngésző tárolójából (hibás adatot eldobunk). */
export function loadConversations() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidConversation)
      .map((conversation) => ({
        ...conversation,
        title: typeof conversation.title === 'string' && conversation.title ? conversation.title : 'Beszélgetés',
        createdAt: Number(conversation.createdAt) || Date.now(),
        updatedAt: Number(conversation.updatedAt) || Date.now(),
      }))
      .slice(0, MAX_CONVERSATIONS);
  } catch {
    return [];
  }
}

/** Előzmények mentése; ha a tároló megtelt, a legrégebbi beszélgetéseket eldobjuk. */
export function saveConversations(conversations) {
  if (typeof localStorage === 'undefined') return { ok: false, reason: 'unsupported' };
  const sorted = [...conversations]
    .filter(isValidConversation)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CONVERSATIONS);

  for (let count = sorted.length; count > 0; count -= 1) {
    try {
      localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(sorted.slice(0, count)));
      return { ok: true, saved: count };
    } catch {
      // Tároló megtelt: próbáljuk kevesebb beszélgetéssel.
    }
  }
  return { ok: false, reason: 'quota' };
}

export function clearConversations() {
  try {
    localStorage.removeItem(CONVERSATIONS_KEY);
    return true;
  } catch {
    return false;
  }
}
