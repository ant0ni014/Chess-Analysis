# Chess Game Review (Private Mobile-First Web-App)

Private Mobile-First Full-Stack Web-App im **Chess.com Game Review** Look & Feel — mit automatischem Chess.com-Sync, clientseitiger Stockfish-18-WASM-Analyse (ohne `SharedArrayBuffer`, voll iOS-Safari- & Vercel-kompatibel), interaktivem Brett, Web-Audio-Sounds und deutschen Zugerklärungen (sofortige Regel-Engine + optionale Gemini-KI-Erklärung per Klick).

---

## Features im Überblick

- **Automatischer Chess.com Sync (`/api/sync`):** Lädt serverseitig mit sauberem `User-Agent` immer die letzten 2 Monatsarchive (Standard-Schach `rules === 'chess'`), extrahiert Restzeiten (`[%clk]`), cached Spieler-Avatare 7 Tage lang (`player_cache`) und unterstützt optionales 30-Sekunden-Live-Polling + manuellen PGN-/URL-Import.
- **Stockfish 18 Lite Single-Threaded WASM (`/public/stockfish/`):** Läuft per Web Worker komplett im Browser (~7,3 MB, MultiPV=2, 3 einstellbare Presets: *Schnell* / *Standard* / *Tief*, `navigator.wakeLock` gegen Display-Abschaltung).
- **Game Review Übersicht (Screen B):** Interaktiver Evaluations-Graph (Tippen springt direkt zum Zug), Genauigkeits-Pills, ein-/ausklappbare 6/10-Klassifizierungs-Tabelle, geschätzte Spielbewertung (ELO) und Phasen-Bewertung.
- **Zug-für-Zug Game Review (Screen C):** Strikt `100dvh` ohne Scrollen, 3 visuelle Overlay-Ebenen (Feld-Highlights, Klassifizierungs-Badge, mehrfarbige SVG-Pfeile), Tap-to-Move, Drag & Drop, horizontales Wischen, ein-/ausblendbare Spielerzeilen mit geschlagenen Figuren & Restzeit, **Nochmal**-Retry-Modus, **Anzeigen**-PV-Animation, **Freie Analyse** mit Live-Stockfish und **„Warum genau?“**-KI-Drawer (`gemini-2.5-flash`).
- **Sofort startklar (Lokal-Fallback) & Cloud-ready (Supabase):** Ohne Supabase-Keys speichert die App lokal unter `.data/local-db.json`. Sobald deine Supabase-Keys eingetragen sind, schaltet sie automatisch auf PostgreSQL um.

---

## 1. Lokaler Start (sofort testbar)

```bash
npm install
cp .env.local.example .env.local
npm run dev
```

Öffne [http://localhost:3000](http://localhost:3000). Auch ohne eingetragene Supabase- oder Gemini-Keys kannst du sofort deine Chess.com-Partien synchronisieren und komplett mit Stockfish WASM analysieren.

---

## 2. Supabase einrichten (SQL-Import)

1. Erstelle ein kostenloses Projekt auf [supabase.com](https://supabase.com).
2. Öffne im Supabase Dashboard **SQL Editor → New Query**.
3. Kopiere den kompletten Inhalt von [`supabase/schema.sql`](./supabase/schema.sql) hinein und klicke auf **Run**.
4. Kopiere unter **Project Settings → API**:
   - `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`
   - `service_role` Secret Key → `SUPABASE_SERVICE_ROLE_KEY` (wird **nur serverseitig** in Next.js API-Routes genutzt; RLS ist auf allen Tabellen aktiviert).

---

## 3. Environment-Variablen (`.env.local` & Vercel)

| Variable | Pflicht | Beschreibung |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Für Cloud-DB | Deine Supabase Projekt-URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Für Cloud-DB | Server-seitiger Service Role Key (niemals `NEXT_PUBLIC_`!) |
| `GEMINI_API_KEY` | Für KI-Drawer | Google AI Studio API Key für „Warum genau?“ (`gemini-2.5-flash`) |
| `GEMINI_MODEL` | Optional | Standard: `gemini-2.5-flash` (einfach wechselbar) |
| `APP_PIN` | Optional | 4- bis 6-stellige PIN zum Schutz der öffentlichen Vercel-URL (leer lassen = kein PIN-Screen) |
| `DISABLE_PIN_IN_DEV` | Optional | `true` (Standard) überspringt die PIN lokal im Dev-Modus |
| `AUTH_COOKIE_SECRET` | Optional | Eigener Secret-Key zur HMAC-Signierung des `HttpOnly`-Cookies |

---

## 4. Assets & Sounds austauschen (ohne Code-Änderung)

- **Schachfiguren:** Ersetze einfach die 12 SVG-Dateien unter `/public/pieces/`:
  `wP.svg`, `wN.svg`, `wB.svg`, `wR.svg`, `wQ.svg`, `wK.svg`, `bP.svg`, `bN.svg`, `bB.svg`, `bR.svg`, `bQ.svg`, `bK.svg`.
- **Coach-Avatar:** Ersetze `/public/coach.svg`.
- **Sound-Effekte:** Standardmäßig werden Chess.com-ähnliche Holz-Sounds direkt über die Web Audio API erzeugt. Wenn du eigene MP3s nutzen möchtest, lege sie einfach unter `/public/sounds/` ab (`move.mp3`, `capture.mp3`, `check.mp3`, `castle.mp3`, `promote.mp3`, `game-end.mp3`) und setze `"useCustomMp3": true` in `/public/sounds/sounds.json`.

---

## 5. Deployment auf Vercel & iOS „Zum Home-Bildschirm“

1. Repository zu GitHub pushen und in [vercel.com](https://vercel.com) importieren (Framework: **Next.js**).
2. In den Vercel **Environment Variables** deine Supabase-Keys, `GEMINI_API_KEY` und (empfohlen für öffentliche URLs) `APP_PIN` setzen.
3. Deployen → URL auf dem iPhone in Safari öffnen → **Teilen → Zum Home-Bildschirm** (PWA Manifest + App-Icons sind vorkonfiguriert).
