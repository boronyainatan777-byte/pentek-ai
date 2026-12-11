# PÉNTEK – magyar személyi AI-asszisztens (PWA)

Mobilra optimalizált, sötétkék témájú progresszív webalkalmazás magyar nyelvű beszélgetéshez,
hangfelismeréssel, hangos válaszokkal és mentett beszélgetési előzményekkel.

## Mi működik

| Funkció | Állapot |
| --- | --- |
| Sötétkék, mobilra optimalizált felület (telepíthető PWA) | ✅ kész |
| Magyar nyelvű beszélgetés szerveroldali AI-proxyn keresztül | ✅ kész (API-kulcs szükséges) |
| Hangfelismerés (Web Speech API, `hu-HU`) | ✅ kész, Chrome/Edge/Safari; Firefox nem támogatja |
| Hangos válasz (SpeechSynthesis, magyar hang) | ✅ kész, a böngésző magyar hangja függ az eszköztől |
| Mentett beszélgetési előzmények (eszközön, localStorage) | ✅ kész |
| Beszélgetés törlése, átnevezése, keresése | ✅ kész |
| API-kulcs védelme (csak szerveroldalon) | ✅ kész |
| Hibakezelés, kéréskorlát, beviteli validáció | ✅ kész |

**Amit be kell állítani:** a szerveroldali AI-kulcs (`PENTEK_AI_API_KEY`). Kulcs nélkül az
alkalmazás elindul és minden más funkció működik, de a chat helyett őszinte magyar hibaüzenetet
ad – nem generál szimulált választ.

## Architektúra

```
index.html            – belépési pont, PWA metaadatok
src/App.jsx           – a teljes felület (chat, hang, előzmények, telepítés)
src/lib/api.js        – kliens → /api hívások
src/lib/history.js    – beszélgetések tárolása localStorage-ban
src/lib/speech.js     – Web Speech API (felismerés) + SpeechSynthesis (hangos válasz)
src/styles.css        – sötétkék, mobilra optimalizált stílusok
server/index.js       – Express: statikus kliens, /api/health, /api/config, /api/chat
server/ai.js          – AI-híd (OpenAI-kompatibilis), validáció, hibafordítás
public/manifest.webmanifest, public/sw.js, public/icons/* – PWA
tests/server.test.js  – API-, biztonsági és statikus kiszolgálás tesztek
```

A böngésző **soha** nem kapja meg az API-kulcsot: a kliens csak a saját `/api/chat`
végpontját hívja, a kulcsot a Node folyamat környezeti változója tartalmazza.

## Beállítás

Környezeti változók (Settings → Environment variables, vagy helyben `.env` nélkül `export`):

| Változó | Kötelező | Leírás |
| --- | --- | --- |
| `PENTEK_AI_API_KEY` | igen | A szolgáltató API-kulcsa. (`OPENAI_API_KEY` is elfogadott tartalékként.) |
| `PENTEK_AI_BASE_URL` | nem | OpenAI-kompatibilis végpont, alapérték: `https://api.openai.com/v1` |
| `PENTEK_AI_MODEL` | nem | Modell neve, alapérték: `gpt-4o-mini` |

Bármely OpenAI-kompatibilis szolgáltató használható (OpenAI, OpenRouter, helyi LLM).
OpenRouter esetén például: `PENTEK_AI_BASE_URL=https://openrouter.ai/api/v1`.

## Helyi futtatás

```bash
npm install
npm run build      # kliens felépítése a dist/ mappába
PENTEK_AI_API_KEY=... npm start   # http://localhost:3000
```

Fejlesztés közben: `npm run dev` (Vite, `/api` proxival a 3000-es portra).

## Tesztek

```bash
npm run build && npm test
```

A tesztek lefedik: állapot- és konfigurációs végpont, kulcs nélküli őszinte hiba,
bemenet-validáció, kéréskorlát, a kulcs továbbítása a szolgáltatónak (stub szerverrel),
hibafordítás (401 → 503, 5xx → 502), kulcs-szivárgás hiánya a válaszokban,
valamint a felépített PWA és a biztonsági fejlécek kiszolgálása.

## Közzététel

A repóban lévő `Dockerfile` egy Alpine-alapú Node image-et épít: telepíti a függőségeket,
lefuttatja a `vite build`-et, majd a `node server/index.js`-t indítja a `PORT` környezeti
változón. A közzétételhez csak a `PENTEK_AI_API_KEY` beállítása szükséges.

## Ismert korlátok

- A hangfelismerés böngészőfüggő: Chrome, Edge és Safari támogatja; Firefox nem.
  A felület ezt jelzi és ilyenkor a gépelés marad.
- A hangos válasz a készüléken telepített magyar hangtól függ; ha nincs, a böngésző
  alapértelmezett hangján szólal meg, ezt a felület jelzi.
- Az előzmények az adott eszköz böngészőtárhelyén tárolódnak (nem szinkronizálódnak
  eszközök között, és nincs szerveroldali felhasználói fiók).
- A beszélgetés csak beállított szerveroldali kulccsal működik; kulcs nélkül nem ad
  hamis választ.
