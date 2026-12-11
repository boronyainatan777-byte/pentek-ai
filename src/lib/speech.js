/**
 * Böngészős hangfelismerés (Web Speech API) és hangos válasz (SpeechSynthesis).
 * A funkciók támogatottságát mindig ellenőrizzük, és őszintén jelezzük,
 * ha az adott böngésző nem tudja őket.
 */

export function isRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function isSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * @param {{lang?: string, onTranscript?: Function, onError?: Function, onEnd?: Function}} options
 */
export function createRecognizer({ lang = 'hu-HU', onTranscript, onError, onEnd } = {}) {
  if (!isRecognitionSupported()) return null;

  const Recognizer = window.SpeechRecognition || window.webkitSpeechRecognition;
  const recognizer = new Recognizer();
  recognizer.lang = lang;
  recognizer.continuous = false;
  recognizer.interimResults = true;
  recognizer.maxAlternatives = 1;

  let finalText = '';

  recognizer.onresult = (event) => {
    let interim = '';
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result[0]?.transcript ?? '';
      if (result.isFinal) {
        finalText += transcript;
      } else {
        interim += transcript;
      }
    }
    const combined = `${finalText}${interim}`.replace(/\s+/g, ' ').trim();
    const isFinal = Boolean(finalText.trim()) && !interim.trim();
    onTranscript?.({ text: combined, isFinal });
  };

  recognizer.onerror = (event) => onError?.(event.error);
  recognizer.onend = () => onEnd?.();

  return recognizer;
}

export function recognitionErrorMessage(code) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'A mikrofon használatát engedélyezned kell a böngészőben.';
    case 'no-speech':
      return 'Nem hallottam beszédet. Próbáld újra közelebb a mikrofonhoz.';
    case 'audio-capture':
      return 'Nem található mikrofon ezen az eszközön.';
    case 'network':
      return 'A hangfelismeréshez internetkapcsolat szükséges.';
    case 'aborted':
      return '';
    default:
      return 'A hangfelismerés nem sikerült. Próbáld újra, vagy gépeld be a kérdést.';
  }
}

export function getHungarianVoice() {
  if (!isSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices?.() ?? [];
  return (
    voices.find((voice) => voice.lang?.toLowerCase() === 'hu-hu') ||
    voices.find((voice) => voice.lang?.toLowerCase().startsWith('hu')) ||
    null
  );
}

export function hasHungarianVoice() {
  return Boolean(getHungarianVoice());
}

/** A markdown-jelöléseket eltávolítja, hogy a felolvasás természetes legyen. */
export function toSpeakableText(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' kódblokk ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function speak(text, { onEnd } = {}) {
  if (!isSynthesisSupported()) return false;
  const speakable = toSpeakableText(text);
  if (!speakable) return false;

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(speakable.slice(0, 4000));
  utterance.lang = 'hu-HU';
  utterance.rate = 1.02;
  utterance.pitch = 1;

  const voice = getHungarianVoice();
  if (voice) utterance.voice = voice;
  if (onEnd) utterance.onend = onEnd;

  window.speechSynthesis.speak(utterance);
  return true;
}

export function stopSpeaking() {
  if (!isSynthesisSupported()) return;
  window.speechSynthesis.cancel();
}

export function isSpeaking() {
  return isSynthesisSupported() ? window.speechSynthesis.speaking : false;
}
