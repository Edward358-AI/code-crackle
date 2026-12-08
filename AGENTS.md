# AGENTS.md

Engineering guide for agents working on **Code Crackle** (`code-crackle`).

## 1. Overview & Stack
- **Architecture:** 100% client-side interactive padlock logic game built with vanilla HTML, CSS, and ES Modules (`index.html`, `styles.css`, `src/*.js`) + nightly pre-published Daily manifest (`public/data/dailies.json`), zero runtime dependencies, deployed on **Vercel** (`vercel.json`).
- **Tooling:** Vite 8 dev/build (`vite.config.js`), Node 18+ built-in test runner (`node --test`), GitHub Actions nightly publisher (`.github/workflows/publish-daily.yml` + `scripts/publish-daily.mjs`).
- **Attribution:** Keep the header credit to `clearwater022` (`clearwater022/crack-the-code-game`) intact in `index.html`.

## 2. Commands
- `npm run dev` — start Vite dev server on port `8000`.
- `npm run dev:host` — expose Vite dev server (`--host`) for LAN/Tailscale `.ts.net`/`.local` testing.
- `npm run publish:daily` — generate/backfill `public/data/dailies.json` through today's Pacific date (supports `--tomorrow`, `--date YYYY-MM-DD`, `--force`).
- `npm test` — run `tests/puzzle.test.js`, `tests/state.test.js`, `tests/daily.test.js`, and `tests/sync.test.js`.
- `npm run db:init` — initialize `db/schema.sql` (`user_saves` table) in Neon Postgres using `DATABASE_URL`.
- `npm run build` — build production bundle into gitignored `dist/` (copies `public/data/dailies.json` → `dist/data/dailies.json`).
- `node --check src/app.js` — fast syntax check for the browser entry module.

## 3. Module Map
- `src/puzzle.js`: Core puzzle generator and solver (`MODES`, `DIFFICULTIES`, `evaluateGuess`, `getRedactedIndices`, `clueMatchesCode` supporting 0/1/2 `?` slots, `findSolutions` with optional `candidatePool`, `hasUniqueSolution`, `gradePuzzle`, seeded `rng` support).
- `src/daily.js`: Daily Vault v2 engine (`DAILY_SEED_VERSION = 2`, `DAILY_EPOCH = '2026-12-06'`, `DAILY_TIME_ZONE = 'America/Los_Angeles'`, `formatPacificDateKey`, `getSecondsUntilPacificMidnight`, `MAX_DAILY_ATTEMPTS = 5`, `BONUS_CLUE_COSTS = [100, 150, 200, 250]`), independent weighted 1–5 Star Security rating curve (strictly no back-to-back `5★`), 5 anchor days + 2 weekly rotating Fri/Sat Daily-only specialties (`Rule Lock`, `Zero-Lock Vault`, `Twin Lock`, `Blackout Vault`, `Blindfold Vault`), `matchesVaultRule`, `findDailySolutions`, scoring/ranks, and spoiler-free `formatShareText`.
- `src/state.js`: Pure `localStorage` persistence (`MUTE_STORAGE_KEY`, `DAILY_STORAGE_KEY`, `SETTINGS_STORAGE_KEY`, `PREFS_STORAGE_KEY`, `STATS_STORAGE_KEY`, `THEME_STORAGE_KEY`, `CRACKED_STORAGE_KEY`, `SYNC_META_STORAGE_KEY`), `v1 → v2` migration + `sanitizeDailyEntry`, `DEFAULT_SETTINGS`, Freeplay/Daily unlock state machines, `buildSnapshot`/`applySnapshot`/`sanitizeSnapshot`/`mergeSnapshots`, `CTC1.<base64url>.<fnv1a8>` export/import, and `resetAllData`.
- `src/sync.js`: Optional Google Identity Services sign-in + background cloud sync manager against `/api/*` (debounced push, `409` merge/retry, `visibilitychange`/`online` hooks).
- `api/` & `db/schema.sql`: Vercel Node.js Functions (`/api/auth/session`, `/api/auth/google`, `/api/auth/logout`, `/api/state`) + Neon Postgres (`@neondatabase/serverless`, `jose`). Env vars: `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `SESSION_SECRET`. Run `vercel dev` locally to test API routes.
- `src/sound.js`: Web Audio API synthesized dial click, error thud, and latch unlock audio (reads `MUTE_STORAGE_KEY` from `src/state.js`).
- `src/app.js`: DOM controller (loads `./data/dailies.json` with offline fallback, lands on latest published Daily Vault, manages Specialty Strip, `#archive-modal`, `#stats-modal`, `#rules-modal`, `#settings-modal`, Freeplay snapshot switching, dials, Smart Scratchpad, header theme switcher, 1s timer + US Pacific midnight polling).

## 4. Critical Invariants & Pitfalls
- **Guaranteed Uniqueness:** Every generated Daily (`findDailySolutions(puzzle)`) and Freeplay puzzle must resolve to `[puzzle.secret]` from its starting clues + stated rule alone (before bonus clues). Do not swap in an unconstrained fallback that ignores a specialty's `rule`.
- **Determinism & Store Versioning:** Never change Daily PRNG seeds, weekly wildcards, or star rolls without incrementing `DAILY_SEED_VERSION`. Always keep `version: DAILY_SEED_VERSION` in `recordDailyCompletion` and `normalizeDailyStore` so completed runs don't erase later `in_progress` Archive entries on reload.
- **Plain JSON Data:** Keep `puzzle.dailyRule` and `dailyStore` strictly JSON-serializable (`{ id, kind, param, summary }`); evaluate constraints solely through pure `matchesVaultRule(code, rule)`.
- **Fast Archive Rendering:** Keep `renderArchiveList()` `O(N)` string lookups using `getScheduleForDate` and stored entries — never generate unplayed archive puzzles inside the list loop.
- **Blindfold Symmetry:** `Blindfold Vault` clues expose `X right` totals only (`ambiguous: true`), which are permutation-invariant; keep `D1 < D2 < D3 < D4` strictly ascending so solutions stay unique.
- **Daily Boundaries:** Hide `Hint` and `Reveal code` in Daily view, show `"Wrong"`-only miss feedback, keep elapsed solve time display-only (never deduct points for time), and never let Archive runs increment or break the live consecutive streak.

## 5. UI & Styling Conventions
- **Visual Direction:** Machined, exact, quiet workbench (`IBM Plex Sans` + `IBM Plex Mono`, 4px spacing scale, Light/Dark neutral surfaces, `data-stakes="nightmare"` crimson accents with zero glows).
- **Header vs. Settings:** Keep the `Light | Dark | Auto` theme switcher (`#theme-btn`) in the header; reserve `<dialog id="settings-modal">` for behavioral toggles, `CTC1` export/import, and 2-click reset.
- **Mobile (`<= 600px`):** Stack `.vault-main` (`minmax(0, 1fr)`) vertically for both 3-digit and 4-digit locks, use a `2×2` grid for `.utility-actions`, maintain `>= 44px` primary touch targets, `16px` mobile textarea font-size, `overflow-x: clip`, and `env(safe-area-inset-bottom)`.

## 6. Verification & Git Workflow
- Always run `node --check src/app.js`, `npm test`, and `npm run build` before committing or pushing.
- Any change to `src/daily.js` or solver rules in `src/puzzle.js` must also verify multi-week / 365-day uniqueness, rule conformance, zero back-to-back `5★` vaults, and `< 50 ms` average generation latency.
- **Commit, Don't Push:** Commit verified changes locally once work is done, and wait for explicit user approval before running `git push`.
