import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { fetchConfig, sendChat } from './lib/api.js';
import {
  clearConversations,
  createConversation,
  loadConversations,
  newId,
  saveConversations,
  titleFromText,
} from './lib/history.js';
import {
  createRecognizer,
  hasHungarianVoice,
  isRecognitionSupported,
  isSynthesisSupported,
  recognitionErrorMessage,
  speak,
  stopSpeaking,
} from './lib/speech.js';

const SPEAK_SETTING_KEY = 'pentek.settings.v1';
const SUGGESTIONS = [
  'Fogalmazz meg egy udvarias e-mailt a főnökömnek.',
  'Magyarázd el egyszerűen, mi az infláció.',
  'Készíts heti bevásárlólistát két főre.',
  'Adj három gyors vacsoraötletet.',
];

function loadSpeakSetting() {
  try {
    const raw = localStorage.getItem(SPEAK_SETTING_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    return parsed?.speakReplies !== false;
  } catch {
    return true;
  }
}

function formatDate(timestamp) {
  try {
    return new Intl.DateTimeFormat('hu-HU', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16M4 12h16M4 17h11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function SpeakerIcon({ muted = false }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M4 9.5h3.2L12 5.8v12.4L7.2 14.5H4z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {muted ? (
        <path d="M16 9.5l4.5 5M20.5 9.5L16 14.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      ) : (
        <path
          d="M15.5 9a4.2 4.2 0 010 6M18 6.5a7.6 7.6 0 010 11"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="9" y="3.5" width="6" height="10.5" rx="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3M9 21h6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 12l16-7-6.2 15-2.4-6.1z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M4.5 7h15M9.5 7V4.8h5V7M6.8 7l.9 12.2h8.6L17.2 7M10.5 10.5v5.5M13.5 10.5v5.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 4.5l8 14.5H4z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M12 10v4M12 16.6v.2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function TypingBubble() {
  return (
    <div className="message message--assistant">
      <div className="avatar" aria-hidden="true">P</div>
      <div className="bubble bubble--typing" aria-label="PÉNTEK gondolkodik">
        <span className="dot" />
        <span className="dot" />
        <span className="dot" />
      </div>
    </div>
  );
}

export default function App() {
  const initialConversations = useMemo(() => {
    const stored = loadConversations();
    return stored.length ? stored : [createConversation()];
  }, []);

  const [conversations, setConversations] = useState(initialConversations);
  const [activeId, setActiveId] = useState(() => initialConversations[0].id);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [notice, setNotice] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [config, setConfig] = useState(null);
  const [configFailed, setConfigFailed] = useState(false);
  const [speakEnabled, setSpeakEnabled] = useState(loadSpeakSetting);
  const [voiceInfo, setVoiceInfo] = useState(() => ({
    supported: isSynthesisSupported(),
    hasHungarian: false,
  }));
  const [installPrompt, setInstallPrompt] = useState(null);
  const [storageWarning, setStorageWarning] = useState(false);

  const conversationsRef = useRef(conversations);
  const activeIdRef = useRef(activeId);
  const sendingRef = useRef(false);
  const speakRef = useRef(speakEnabled);
  const recognizerRef = useRef(null);
  const sendRef = useRef(null);
  const textareaRef = useRef(null);
  const endRef = useRef(null);

  const recognitionSupported = useMemo(() => isRecognitionSupported(), []);
  const activeConversation = conversations.find((item) => item.id === activeId) ?? conversations[0];
  const messages = activeConversation?.messages ?? [];

  useEffect(() => {
    conversationsRef.current = conversations;
    const result = saveConversations(conversations);
    setStorageWarning(!result.ok);
  }, [conversations]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    speakRef.current = speakEnabled;
    try {
      localStorage.setItem(SPEAK_SETTING_KEY, JSON.stringify({ speakReplies: speakEnabled }));
    } catch {
      /* A beállítás mentése nem kritikus. */
    }
    if (!speakEnabled) stopSpeaking();
  }, [speakEnabled]);

  useEffect(() => {
    let alive = true;
    fetchConfig()
      .then((data) => {
        if (alive) {
          setConfig(data);
          setConfigFailed(false);
        }
      })
      .catch(() => {
        if (alive) {
          setConfig({ aiConfigured: false, aiUnavailable: true });
          setConfigFailed(true);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!isSynthesisSupported()) return undefined;
    const update = () => setVoiceInfo({ supported: true, hasHungarian: hasHungarianVoice() });
    update();
    const synth = window.speechSynthesis;
    synth.addEventListener?.('voiceschanged', update);
    return () => synth.removeEventListener?.('voiceschanged', update);
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 7000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const handler = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const installed = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', handler);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages.length, sending, activeId]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [input]);

  const send = useCallback(async (rawText) => {
    const text = String(rawText ?? '').trim();
    if (!text || sendingRef.current) return;

    const conversationId = activeIdRef.current;
    const conversation = conversationsRef.current.find((item) => item.id === conversationId);
    if (!conversation) return;

    const userMessage = { id: newId(), role: 'user', content: text, at: Date.now() };
    const context = [...conversation.messages.filter((message) => !message.error), userMessage]
      .slice(-24)
      .map(({ role, content }) => ({ role, content }));

    sendingRef.current = true;
    setSending(true);
    setNotice(null);
    stopSpeaking();

    setConversations((previous) =>
      previous.map((item) =>
        item.id === conversationId
          ? {
              ...item,
              title: item.messages.some((message) => !message.error) ? item.title : titleFromText(text),
              updatedAt: Date.now(),
              messages: [...item.messages, userMessage],
            }
          : item,
      ),
    );

    try {
      const data = await sendChat(context);
      const replyMessage = {
        id: newId(),
        role: 'assistant',
        content: data.reply,
        at: Date.now(),
        model: data.model,
      };
      setConversations((previous) =>
        previous.map((item) =>
          item.id === conversationId
            ? { ...item, updatedAt: Date.now(), messages: [...item.messages, replyMessage] }
            : item,
        ),
      );
      if (speakRef.current) speak(data.reply);
    } catch (error) {
      const errorMessage = {
        id: newId(),
        role: 'assistant',
        content: error.message || 'Váratlan hiba történt. Próbáld újra.',
        at: Date.now(),
        error: true,
        code: error.code || 'request_failed',
      };
      setConversations((previous) =>
        previous.map((item) =>
          item.id === conversationId
            ? { ...item, updatedAt: Date.now(), messages: [...item.messages, errorMessage] }
            : item,
        ),
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, []);

  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const handleSubmit = (event) => {
    event?.preventDefault?.();
    const text = input.trim();
    if (!text) return;
    setInput('');
    sendRef.current?.(text);
  };

  const handleSuggestion = (text) => {
    sendRef.current?.(text);
  };

  const toggleListening = () => {
    if (listening) {
      recognizerRef.current?.stop();
      setListening(false);
      return;
    }
    if (!recognitionSupported) {
      setNotice(
        'Ez a böngésző nem támogatja a hangfelismerést. Gépeld be a kérdést, vagy használj Chrome-ot / Edge-et.',
      );
      return;
    }

    stopSpeaking();
    const recognizer = createRecognizer({
      onTranscript: ({ text, isFinal }) => {
        setInput(text);
        if (isFinal) {
          setInput('');
          sendRef.current?.(text);
        }
      },
      onError: (code) => {
        const message = recognitionErrorMessage(code);
        if (message) setNotice(message);
        setListening(false);
      },
      onEnd: () => {
        setListening(false);
        recognizerRef.current = null;
      },
    });

    if (!recognizer) {
      setNotice('A hangfelismerés nem indítható ebben a böngészőben.');
      return;
    }

    recognizerRef.current = recognizer;
    try {
      recognizer.start();
      setListening(true);
      setNotice(null);
    } catch {
      setNotice('A mikrofon indítása nem sikerült. Ellenőrizd a böngésző engedélyeit.');
      recognizerRef.current = null;
    }
  };

  const startNewConversation = () => {
    stopSpeaking();
    const conversation = createConversation();
    setConversations((previous) => [conversation, ...previous]);
    setActiveId(conversation.id);
    setDrawerOpen(false);
    setInput('');
    setNotice(null);
  };

  const selectConversation = (id) => {
    stopSpeaking();
    setActiveId(id);
    setDrawerOpen(false);
  };

  const deleteConversation = (id) => {
    setConversations((previous) => {
      const remaining = previous.filter((item) => item.id !== id);
      if (remaining.length === 0) {
        const fresh = createConversation();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (id === activeIdRef.current) setActiveId(remaining[0].id);
      return remaining;
    });
  };

  const deleteAllConversations = () => {
    const confirmed = window.confirm('Biztosan törlöd az összes mentett beszélgetést?');
    if (!confirmed) return;
    clearConversations();
    const fresh = createConversation();
    setConversations([fresh]);
    setActiveId(fresh.id);
    setDrawerOpen(false);
  };

  const replayMessage = (text) => {
    if (!isSynthesisSupported()) {
      setNotice('Ez a böngésző nem tud hangot lejátszani.');
      return;
    }
    speak(text);
  };

  const requestInstall = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    try {
      await installPrompt.userChoice;
    } catch {
      /* A felhasználó elutasíthatja a telepítést. */
    }
    setInstallPrompt(null);
  };

  const aiConfigured = config?.aiConfigured === true;
  const sortedConversations = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="app">
      <header className="topbar">
        <button type="button" className="icon-btn" onClick={() => setDrawerOpen(true)} aria-label="Beszélgetések megnyitása">
          <MenuIcon />
        </button>

        <div className="brand">
          <div className="brand-mark" aria-hidden="true">P</div>
          <div className="brand-text">
            <h1>PÉNTEK</h1>
            <p>magyar személyi asszisztens</p>
          </div>
        </div>

        <div className="topbar-actions">
          <span
            className={`status-dot ${aiConfigured ? 'status-dot--ok' : 'status-dot--warn'}`}
            title={aiConfigured ? 'Az AI-háttér beállítva' : 'Az AI-háttér nincs beállítva'}
            aria-label={aiConfigured ? 'Az AI-háttér beállítva' : 'Az AI-háttér nincs beállítva'}
          />
          <button
            type="button"
            className={`icon-btn ${speakEnabled ? 'is-active' : ''}`}
            onClick={() => setSpeakEnabled((value) => !value)}
            aria-pressed={speakEnabled}
            aria-label={speakEnabled ? 'Hangos válaszok kikapcsolása' : 'Hangos válaszok bekapcsolása'}
            title={speakEnabled ? 'Hangos válaszok: be' : 'Hangos válaszok: ki'}
          >
            <SpeakerIcon muted={!speakEnabled} />
          </button>
          <button type="button" className="icon-btn" onClick={startNewConversation} aria-label="Új beszélgetés">
            <PlusIcon />
          </button>
        </div>
      </header>

      {config && !aiConfigured ? (
        <div className="banner" role="status">
          <WarningIcon />
          <div>
            <strong>Az AI-háttér még nincs beállítva.</strong>
            <span>
              {configFailed
                ? ' A szerver állapota nem ellenőrizhető, ezért a válaszok most nem működnek.'
                : ' A beszélgetéshez a szerveren be kell állítani a PENTEK_AI_API_KEY környezeti változót.'}
            </span>
          </div>
        </div>
      ) : null}

      {storageWarning ? (
        <div className="banner banner--soft" role="status">
          <WarningIcon />
          <div>
            <strong>A böngésző tárolója megtelt.</strong>
            <span> A legrégebbi beszélgetések nem mentődnek el.</span>
          </div>
        </div>
      ) : null}

      <main className="chat" aria-live="polite">
        {messages.length === 0 ? (
          <section className="welcome">
            <div className="welcome-mark" aria-hidden="true">P</div>
            <h2>Szia, PÉNTEK vagyok.</h2>
            <p>
              Magyar nyelvű személyi asszisztensed. Írhatsz vagy beszélhetsz hozzám, a válaszokat pedig
              fel is olvashatom.
            </p>
            <div className="suggestions">
              {SUGGESTIONS.map((suggestion) => (
                <button key={suggestion} type="button" className="chip" onClick={() => handleSuggestion(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
            <p className="welcome-note">
              Az előzmények ezen az eszközön, a böngésződben tárolódnak.
            </p>
          </section>
        ) : (
          <div className="messages">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`message ${message.role === 'user' ? 'message--user' : 'message--assistant'}`}
              >
                {message.role === 'assistant' ? (
                  <div className={`avatar ${message.error ? 'avatar--error' : ''}`} aria-hidden="true">
                    {message.error ? <WarningIcon /> : 'P'}
                  </div>
                ) : null}

                <div className="bubble-group">
                  <div
                    className={`bubble ${message.role === 'user' ? 'bubble--user' : 'bubble--assistant'} ${
                      message.error ? 'bubble--error' : ''
                    }`}
                  >
                    <p className="bubble-text">{message.content}</p>
                    {message.error && message.code === 'not_configured' ? (
                      <p className="bubble-hint">
                        Beállítás: szerveroldali <code>PENTEK_AI_API_KEY</code> környezeti változó.
                      </p>
                    ) : null}
                  </div>

                  {message.role === 'assistant' && !message.error ? (
                    <div className="bubble-tools">
                      <button
                        type="button"
                        className="tool-btn"
                        onClick={() => replayMessage(message.content)}
                        aria-label="Válasz felolvasása"
                        title="Válasz felolvasása"
                      >
                        <SpeakerIcon />
                      </button>
                      <span className="bubble-time">{formatDate(message.at)}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
            {sending ? <TypingBubble /> : null}
            <div ref={endRef} />
          </div>
        )}
      </main>

      {notice ? (
        <div className="toast" role="alert">
          {notice}
        </div>
      ) : null}

      <form className="composer" onSubmit={handleSubmit}>
        <div className="composer-inner">
          <textarea
            ref={textareaRef}
            className="composer-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={listening ? 'Hallgatom…' : 'Írj üzenetet PÉNTEK-nek…'}
            rows={1}
            maxLength={4000}
            aria-label="Üzenet"
            disabled={sending}
          />
          <button
            type="button"
            className={`mic-btn ${listening ? 'is-listening' : ''}`}
            onClick={toggleListening}
            aria-pressed={listening}
            aria-label={listening ? 'Hallgatás leállítása' : 'Beszéd bemenet indítása'}
            title={recognitionSupported ? 'Hangfelismerés' : 'A böngésző nem támogatja a hangfelismerést'}
          >
            <MicIcon />
          </button>
          <button
            type="submit"
            className="send-btn"
            disabled={!input.trim() || sending}
            aria-label="Üzenet elküldése"
          >
            <SendIcon />
          </button>
        </div>
        <p className="composer-hint">
          {speakEnabled && voiceInfo.supported && !voiceInfo.hasHungarian
            ? 'Az eszközön nincs magyar hang – a felolvasás a rendszer hangján szól. '
            : ''}
          A válaszokat AI állítja elő, ellenőrizd a fontos információkat.
        </p>
      </form>

      <div className={`drawer ${drawerOpen ? 'is-open' : ''}`} aria-hidden={!drawerOpen}>
        <button
          type="button"
          className="drawer-backdrop"
          onClick={() => setDrawerOpen(false)}
          aria-label="Menü bezárása"
          tabIndex={drawerOpen ? 0 : -1}
        />
        <aside className="drawer-panel" role="dialog" aria-label="Beszélgetések" aria-modal={drawerOpen}>
          <div className="drawer-head">
            <h2>Beszélgetések</h2>
            <button type="button" className="icon-btn" onClick={() => setDrawerOpen(false)} aria-label="Bezárás">
              <CloseIcon />
            </button>
          </div>

          <button type="button" className="new-chat-btn" onClick={startNewConversation}>
            <PlusIcon />
            Új beszélgetés
          </button>

          <div className="conversation-list">
            {sortedConversations.map((conversation) => (
              <div
                key={conversation.id}
                className={`conversation-item ${conversation.id === activeConversation?.id ? 'is-active' : ''}`}
              >
                <button type="button" className="conversation-open" onClick={() => selectConversation(conversation.id)}>
                  <span className="conversation-title">{conversation.title}</span>
                  <span className="conversation-meta">
                    {formatDate(conversation.updatedAt)} · {conversation.messages.filter((m) => !m.error).length} üzenet
                  </span>
                </button>
                <button
                  type="button"
                  className="conversation-delete"
                  onClick={() => deleteConversation(conversation.id)}
                  aria-label={`„${conversation.title}” törlése`}
                  title="Beszélgetés törlése"
                >
                  <TrashIcon />
                </button>
              </div>
            ))}
          </div>

          <div className="drawer-foot">
            {installPrompt ? (
              <button type="button" className="drawer-action" onClick={requestInstall}>
                Telepítés a kezdőképernyőre
              </button>
            ) : null}
            <button type="button" className="drawer-action drawer-action--danger" onClick={deleteAllConversations}>
              Összes előzmény törlése
            </button>
            <p className="drawer-note">
              Az előzmények a böngésző tárolójában maradnak ezen az eszközön. Az AI-válaszokhoz internet
              szükséges.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
