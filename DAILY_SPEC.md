# Crack the Code — Daily Vault Specification & Plan

Specification for turning **Crack the Code** into a daily logic game (**Daily Vault**) that is mechanically distinct from regular Freeplay while keeping Freeplay intact.

---

## 1. Core Concept & Daily Mechanics

- **Deterministic Shared Daily Vault:** Every player on the same local calendar date (`YYYY-MM-DD`) receives the exact same 4-digit Daily Vault (`Vault #N`), generated client-side via a seeded PRNG (`mulberry32` seeded from the date string).
- **`M + 4` Progressive Ease-Down:**
  - Every day opens with **`M` brutal base clues** (`5–6` clues) that are **already 100% mathematically unique and solvable** (zero blind guessing required).
  - **`N = 4` locked bonus clues** sit below the base clues in ascending order of helpfulness. Players may reveal them one by one at any time to step the puzzle down from Hard/Nightmare to near-trivial.
- **Custom 1–5 Vault Star Difficulty Curve (`v2`):**
  - Daily difficulty is **detached from Freeplay presets** (`Easy`/`Medium`/`Hard`) and **detached from the day of the week**.
  - Each day rolls a deterministic target star tier (`★☆☆☆☆`–`★★★★★`) skewed toward `★★–★★★★` (`10% 1★, 22% 2★, 34% 3★, 24% 4★, 10% 5★`) with an anti-back-to-back `★★★★★` guard, tuning 4 Daily axes (clue minimalism, positional starvation, branching depth, specialty intensity) and grading the resulting puzzle trace (`complexityScore`).
- **5 Anchor Days + 2 Fri/Sat Wildcard Daily-Only Specialties (Mon → Sun):**

| Day | Vault Title | Rule / Twist (`M` Base Clues) |
| --- | --- | --- |
| **Mon** | Classic Vault | 4-Digit Classic (unique digits, `1–5★` Daily curve) |
| **Tue** | Repeats Vault | 4-Digit Repeats (`10,000` combos, digits may repeat) |
| **Wed** | Redacted Vault | 4-Digit Redacted (`1–3` hidden `?` tiles scaled by stars) |
| **Thu** | Liar Vault | 4-Digit Liar (`1` unknown lying clue + `2` ambiguous) |
| **Fri & Sat** | **2 Rotating Wildcards** | 2 distinct weekly picks from 5 Daily-only specialties: **Rule Lock** (sum/parity/bookends/no-adjacent-consec), **Zero-Lock** (`0 placed` on every clue), **Twin Lock** (exact 1 pair), **Blackout** (heavy `?` redactions), **Blindfold** (`X right` only + strictly ascending `D1 < D2 < D3 < D4`) |
| **Sun** | Sunday Ultimate | 4-Digit Ultimate (`Repeats` + `Redacted ?` + `Ambiguous` + `1 Liar`) |

- **4 Guaranteed-Honest Progressive Bonus Clues (`N = 4`):**
  1. **Bonus 1 (`-100` pts):** Verified honest `1 placed, 1 wrong pos` (or `1 placed, 0 wrong pos`) anchor.
  2. **Bonus 2 (`-150` pts):** Verified honest `None right` anchor (eliminates 4 wrong digits at once).
  3. **Bonus 3 (`-200` pts):** Verified honest `2 placed, 0 wrong pos` direct lock.
  4. **Bonus 4 (`-250` pts):** Verified honest `3 placed, 0 wrong pos` gimme (3 of 4 digits placed in exact slots).
- **Attempt Cap, Feedback & Scoring:**
  - **5-Attempt Cap:** Wrong unlock guesses return `"Wrong"` only (preventing players from farming free Mastermind feedback instead of revealing bonus clues). The 5th miss triggers **Vault Lockdown** (`0` pts, reveals secret + actual liar + `?` tiles, resets live streak).
  - **Vault Score (`0–1,000`):**
    `score = max(50, 1000 - sum(clueCost[0..k-1]) - 100 * wrongAttempts)` when solved (`0` on Lockdown), where `clueCost = [100, 150, 200, 250]`.
  - **Ranks:**
    - `1000`: **Grandmaster** (`0` bonus clues, 1st try)
    - `850–999`: **Master**
    - `650–849`: **Expert**
    - `450–649`: **Sharp**
    - `50–449`: **Cracked**
    - `0`: **Locked Out**
  - **Solve Time:** Tracked cleanly as a display metric / tie-breaker (not a score penalty).
- **Spoiler-Free Share Card:**
  ```text
  Crack the Code Daily #2 · Mon (Classic Vault · ★★☆☆☆)
  Score: 900/1000 (Master) · 1 try · 1:18
  Bonus clues: 🟨⬜⬜⬜ (1/4)
  Streak: 2
  ```

---

## 2. Confirmed Decisions

1. **Epoch & Archive Scope:**
   - `DAILY_EPOCH = '2026-12-06'` (`Vault #1` = `2026-12-06`, `Vault #2` = `2026-12-07`).
   - The Archive lists dates from `DAILY_EPOCH` up to yesterday (`2026-12-06` only on `2026-12-07`), growing naturally by 1 day going forward.
   - Archive completions are saved per `dateKey` and **do not** increment or break the live consecutive Daily Streak.
2. **Hints & Reveal in Daily Mode:**
   - Hide `Hint` and `Reveal code` in **Daily** mode (the 4 bonus clues replace hints and the 5-attempt cap replaces Reveal), while keeping both unchanged in **Freeplay**.
3. **Mid-Puzzle Auto-Save:**
   - Persist in-progress Daily state (revealed bonus clues count, attempts/tested guesses, current dials, elapsed seconds, and scratchpad notes) per `dateKey` in `localStorage` so refreshing never loses progress or resets score.
4. **Settings Modal & Base64 Save Data Export/Import:**
   - Dedicated Settings modal (`<dialog id="settings-modal">`) accessible from the header (excluding Light/Dark theme, which remains in the header):
     - **Sound effects** (`crack-code-muted`)
     - **Show Daily timer** (`showTimer`)
     - **Hide Daily difficulty rating** (`hideDailyRating`)
     - **Haptic feedback** (`haptics`, uses `navigator.vibrate` when supported)
     - **Reduce animations** (`reducedMotion`, sets `html[data-reduced-motion="true"]`)
     - **Auto-advance dial** (`autoAdvance` after typing `0–9`)
   - **Save Data Export / Import:** `exportSaveCode` encodes all `localStorage` state (Freeplay prefs/stats/cracked, Daily store, Settings, mute flag) into `CTC1.<base64url>.<fnv1a8>`; `importSaveCode` validates prefix, FNV-1a checksum, and payload schema before writing (never clobbering existing data on invalid input), plus a 2-click **Reset all data** button.
5. **Mobile-First Ergonomics (`<= 600px`):**
   - Stack `.vault-main` vertically (`grid-template-columns: 1fr`) below `600px` for **both** 3-digit and 4-digit padlocks so dials remain large (`44×76px` / `40×72px`, `44×28px` arrow tap zones) and clues span full width cleanly.
   - `min-height: 44px` on `.btn` and `#reveal-bonus-btn`, `40px` segmented controls on mobile, `34×34px` / `32×34px` clue digits, `16px` mobile textarea font-size (preventing iOS zoom), and `env(safe-area-inset-bottom)` page padding.

---

## 3. Architecture: 100% Client-Side vs. Optional Thin Server

| Dimension | 100% Client-Side (GitHub Pages) | Optional Thin Server (e.g., Cloudflare Worker + KV/D1) |
| --- | --- | --- |
| **Shared Daily Puzzle** | Identical for everyone on `YYYY-MM-DD` via deterministic `mulberry32` PRNG | Same, or server-curated JSON |
| **Hosting & Ops** | `$0`, static files, already deploys on GitHub Pages | Needs worker/DB deployment, CORS, rate-limiting |
| **Anti-Cheat / Tampering** | Local-only (`localStorage`, DevTools inspectable) | Server-authoritative guess validation & streak ledger |
| **Social / Crowd Features** | Local personal stats + copyable share card | Global score percentiles (*"Top 8% today"*), crowd stats, friends leaderboards |
| **Offline / Latency** | Instant, works offline once loaded | Network round-trip per guess |

**Recommendation:** Build **100% client-side first** (matching Wordle's original static architecture and keeping GitHub Pages deployment effortless). Keep Daily generation/scoring isolated in pure modules (`src/daily.js`, `src/state.js`) so an optional lightweight serverless stats endpoint (like Cloudflare Workers + D1 for *"today's global average score & percentile"*) can be plugged in cleanly later if desired.

---

## 4. Proposed Changes

### 4.1 Seeded Generator (`src/puzzle.js`) & Daily Engine (`src/daily.js`)
- **`src/puzzle.js` [MODIFY]:** Add optional `{ rng = Math.random, forceAmbiguous = false }` options to `generatePuzzle(length, difficulty, mode, options)` so all random sampling, shuffling, liar selection, and redactions can be driven deterministically; support `forceAmbiguous` on non-liar Hard puzzles (Tue & Fri).
- **`src/daily.js` [NEW]:** Export `DAILY_EPOCH = '2026-12-06'`, `MAX_DAILY_ATTEMPTS = 5`, `BONUS_CLUE_COSTS = [100, 150, 200, 250]`, `WEEKLY_SCHEDULE`, `formatLocalDateKey`, `getVaultNumber`, `getArchiveDateKeys`, `hashSeed`, `mulberry32`, `generateDailyPuzzle(dateKey)`, `computeDailyScore`, and `formatShareText`.

### 4.2 Daily Persistence, Settings & Export/Import (`src/state.js`)
- **`src/state.js` [MODIFY]:** Add `DAILY_STORAGE_KEY = 'crack-code-daily'`, `SETTINGS_STORAGE_KEY = 'crack-code-settings'`, `MUTE_STORAGE_KEY = 'crack-code-muted'`, `SAVE_CODE_PREFIX = 'CTC1'`, `DEFAULT_SETTINGS`, `loadSettings`/`saveSettings`, `loadDailyStore`/`saveDailyStore`, `recordDailyCompletion`, `evaluateDailyUnlockStep`, `exportSaveCode`, `importSaveCode`, and `resetAllData`.

### 4.3 Daily vs. Freeplay UI, Settings Modal & Mobile Layout (`index.html`, `styles.css`, `src/app.js`, `README.md`, `SPEC.md`)
- **`index.html` & `styles.css` [MODIFY]:**
  - Add `Daily` | `Freeplay` segmented view switcher (landing directly on today's Daily Vault) and header `Settings` button (`#settings-btn`).
  - Add Daily header bar (`Daily #2 · Mon · Classic Vault`, Archive button, elapsed timer), Bonus Clues reveal ladder (`Reveal bonus clue (+1/4 · -100 pts)`), 5-attempt status bar (`Attempts 0 / 5`, `Daily Streak`), Daily Completion/Share card (`Score`, `Rank`, `Copy result`, midnight countdown, `Play Freeplay`), compact Archive drawer (`DAILY_EPOCH` through yesterday), and `<dialog id="settings-modal">` with 5 settings toggles, Export/Import save code textarea, and 2-click Reset.
  - Maintain `/unslop` styling (`4px` spacing grid, Light & Dark ramps, `IBM Plex Sans` / `IBM Plex Mono`, zero glows) and stack `.vault-main` cleanly below `600px` for mobile ergonomics (`375px` zero overflow).
- **`src/app.js` [MODIFY]:** Coordinate `view: 'daily' | 'freeplay'`, per-`dateKey` auto-save/restore, timer + midnight countdown ticks, bonus clue reveals, clipboard share copy, Archive switching, Settings toggles + haptics, and Base64 Save Data Export/Import/Reset.
- **`SPEC.md` & `README.md` [MODIFY]:** Document Daily Vault rules, weekly schedule, scoring formula, Settings & Save Export/Import, and mobile layout.

### 4.4 Tests (`tests/daily.test.js`, `package.json`)
- **`tests/daily.test.js` [NEW] & `package.json` [MODIFY]:** Test seeded determinism, all 7 weekly day types (`M + 0` uniqueness and `M + 1..M + 4` honest bonus clues), scoring/ranks, share text spoiler-safety, consecutive-day streak logic vs. archive non-streak rule, and 5-miss Lockdown.

---

## 5. Verification Plan

1. **Automated Tests:** Run `npm test` across `tests/puzzle.test.js`, `tests/state.test.js`, and `tests/daily.test.js` (`0` failures), plus a 30-day deterministic Daily generation benchmark (`< 40 ms` avg, `100%` pass).
2. **Live Browser QA (`http://localhost:8000`):** Verify landing on today's Daily Vault (`Daily #2`), `12/6` Archive entry (`Daily #1`), revealing bonus clues `1..4`, 5-attempt cap / Lockdown & Solve flows, Completion card + `Copy result`, reload state restoration, Freeplay switching, Light/Dark themes, and `375×812` mobile zero overflow.
