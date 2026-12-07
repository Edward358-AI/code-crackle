# Crack the Code — Expansions, Nightmare & Ultimate Spec

Tracked project specification for **Mode Expansions** (`Classic | Repeats | Redacted | Ultimate`), **Nightmare Difficulty**, **One-Shot Sudden Death**, **Crimson-Obsidian Theme**, and the **Smart Scratchpad Drawer**.

---

## 1. Game Modes & Difficulty Matrix

- `MODES = ['classic', 'repeats', 'redacted', 'ultimate']`
- `DIFFICULTIES = ['easy', 'medium', 'hard', 'nightmare']`
- **Classic (`classic`):** Unique digits (`720` for 3-digit; `5,040` for 4-digit). Supports `Easy | Medium | Hard | Nightmare`.
- **Repeats (`repeats`):** Repeated digits allowed (`1,000` for 3-digit; `10,000` for 4-digit). Supports `Easy | Medium | Hard | Nightmare`.
- **Redacted (`redacted`):** Unique digits with `1` (3-digit) or `1–2` (4-digit) clue tiles masked as `?` (hiding a real `0–9` digit distinct from visible digits in that clue). Supports `Easy | Medium | Hard | Nightmare`.
- **Ultimate (`ultimate`):** Always pins effective difficulty to `'nightmare'` and combines all 5 expansions:
  1. Repeated digits allowed (`1,000` / `10,000`)
  2. Redacted `?` real digits (`1` in 3-digit, `1–2` in 4-digit)
  3. Ambiguous `"X right"` total-match clues (`2` clues hiding `placed`/`wrong pos` split)
  4. `1` unknown lying clue
  5. One-Shot Sudden Death (`1` attempt, `0` hints, 2-click Unlock confirmation)

---

## 2. Puzzle Engine Export Contract (`src/puzzle.js`)

All new functions and defaults must remain backward compatible with existing `classic` tests and callers:

- **Constants & Helpers:**
  - `MODES = ['classic', 'repeats', 'redacted', 'ultimate']`
  - `DIFFICULTIES = ['easy', 'medium', 'hard', 'nightmare']`
  - `MAX_HINTS_PER_CODE = 2`
  - `MAX_HINTS_BY_DIFFICULTY = { easy: 2, medium: 1, hard: 0, nightmare: 0 }`
  - `getMaxHints(difficulty = 'medium', mode = 'classic')`: returns `0` when `mode === 'ultimate'`, else `MAX_HINTS_BY_DIFFICULTY[difficulty] ?? MAX_HINTS_PER_CODE`.
  - `allowsRepeatedDigits(mode = 'classic')`: `mode === 'repeats' || mode === 'ultimate'`.
  - `isOneShotMode(difficulty = 'medium', mode = 'classic')`: `difficulty === 'nightmare' || mode === 'ultimate'`.
  - `hasLiarClue(difficulty = 'medium', mode = 'classic')`: `isOneShotMode(difficulty, mode)`.
- **Core Evaluation & Solver:**
  - `getAllCodes(length, allowRepeats = false)`: memoized; `720` / `5,040` (`allowRepeats = false`) or `1,000` / `10,000` (`allowRepeats = true`).
  - `evaluateGuess(secret, guess)`: exact Mastermind scoring using reusable `Int8Array(10)` frequency buffers (no per-call allocations).
  - `clueMatchesCode(code, clue, allowRepeats = false)`:
    - Handles normal clues, `clue.ambiguous` (`placed + wrongPos === clue.total`), and `clue.redactedIndex !== null` (returns `true` iff `∃ x ∈ 0..9`—distinct from other clue digits when `!allowRepeats`, any `0..9` when `allowRepeats`—whose evaluation matches the clue's shown feedback).
  - `findSolutions(clues, length, options = {})`: accepts `{ allowRepeats = false, liarCount = 0 }`. Returns all codes in `getAllCodes(length, allowRepeats)` matching exactly `clues.length - liarCount` clues.
  - `formatClueFeedback(clue)`:
    - If `clue.ambiguous`: `${clue.total} right` (or `'None right'` if `clue.total === 0`).
    - Else: `'None right'` if `0/0`, otherwise `${clue.placed} placed, ${clue.wrongPos} wrong pos`.
  - `formatTrueClueFeedback(clue)`: formats `{ placed: clue.truePlaced, wrongPos: clue.trueWrongPos }` (showing the true feedback of a lying clue at round end, respecting `clue.ambiguous` if ambiguous).
  - `formatAttemptFeedback(result, difficulty = 'medium', mode = 'classic')`: returns `'Wrong'` for `'hard'`, `'nightmare'`, or `'ultimate'`; else `formatClueFeedback(result)`.
  - `gradePuzzle(clues, length)`: preserves existing Tier 1/2/3 deterministic propagation + 1-step hypothesis probe grader for classic unique-digit non-liar puzzles.
- **Generator (`generatePuzzle(length = 3, difficulty = 'medium', mode = 'classic')`):**
  - Validates `length` (`3|4`), `difficulty` (`DIFFICULTIES`), `mode` (`MODES`). Forces `effectiveDifficulty = mode === 'ultimate' ? 'nightmare' : difficulty`.
  - **Return object:**
    `{ length, mode, difficulty: effectiveDifficulty, allowRepeats, hasLiar, oneShot, secret, liarIndex, grade, clues }`
  - **Clue object shape:**
    `{ digits, placed, wrongPos, total, ambiguous, redactedIndex, isLiar, truePlaced, trueWrongPos }`
    - `digits` stores the actual integer digits (`0..9`), including the real hidden digit at `redactedIndex` (masked as `?` in UI until round end).
    - Non-liar clues have `isLiar: false`, `truePlaced: placed`, `trueWrongPos: wrongPos`.
    - Lying clue has `isLiar: true`, `truePlaced` / `trueWrongPos` matching `secret`, and false `placed` / `wrongPos` (`placed <= 1`, not `None right`, not all right).
  - **Invariants:**
    - `classic` `easy`/`medium`/`hard`: preserves existing calibrated Tier 1 / Tier 2 / Hard invariants and `grade`.
    - `repeats` `easy`/`medium`/`hard`: uniform `10^length` secret, unique solution, non-redundant clues (`easy` has `None right` + `placed >= 1` + `wrongPos >= 1`; `medium` has no `None right`, `placed >= 1`, `wrongPos >= 1`, `placed < length - 1`; `hard` has no `None right`, `placed <= 1`).
    - `redacted` `easy`/`medium`/`hard`: same difficulty clue rules + `1` redacted `?` clue (`3-digit`) or `1–2` (`4-digit`), verified unique across all valid `?` values and non-redundant.
    - `nightmare` (`classic`/`repeats`/`redacted`) & `ultimate`:
      - `1` unknown lying clue (`liarIndex` in `clues`), `2` ambiguous `"X right"` clues, `placed <= 1` per clue, no `None right`.
      - `redacted` Nightmare & `ultimate` include `1` (`3-digit`) or `1–2` (`4-digit`) redacted `?` clues.
      - Verified `findSolutions(clues, length, { allowRepeats, liarCount: 0 }).length === 0` and `findSolutions(clues, length, { allowRepeats, liarCount: 1 })` equals `[secret]`; honest clues pruned for non-redundancy.
      - Target generation latency `< 50 ms` average across all modes.

---

## 3. UI, Smart Scratchpad, Stakes & Theme (`index.html`, `styles.css`, `src/app.js`, `README.md`)

- **Controls:**
  - Always-selectable **Mode** segmented toggle: `Classic | Repeats | Redacted | Ultimate`.
  - **Padlock size:** `3-Digit | 4-Digit`.
  - **Difficulty:** `Easy | Medium | Hard | Nightmare`. When `Ultimate` is active, `Nightmare` appears active and `Easy`, `Medium`, `Hard` are disabled.
  - Keep existing in-place dial & clue DOM update architecture (`buildDials`/`syncDials`, `buildClues`/`syncClues`).
  - Disable the `"Use unique digits"` submission block whenever `puzzle.allowRepeats` is true (`repeats` / `ultimate`); keep `"Already tested"` guard everywhere.
- **Theme Switcher & Nightmare Stakes:**
  - Header Theme button (`#theme-btn`) cycles `light` -> `dark` -> `system` (`Auto`), persisted under `crack-code-theme` (`crack-code-theme` read before first paint via inline `<head>` script) and resolved on `document.documentElement.dataset.theme`.
  - When `isOneShotMode(difficulty, mode)` is true (`nightmare` or `ultimate`), apply `data-stakes="nightmare"` on `.vault-card` for crimson accent/status cues within the user's chosen Light or Dark surface ramp (machined `IBM Plex Sans` + `IBM Plex Mono` typography, 4px spacing grid, zero colored glows).
- **One-Shot Sudden Death & 2-Click Confirmation:**
  - In `oneShot` modes (`nightmare` / `ultimate`):
    - Status bar / badge clearly indicates `1 shot`.
    - Clicking `Unlock` arms `Confirm final guess?` (`state.confirmUnlock = true`); any dial spin/type, clue/scratchpad click, or mode/difficulty change clears `confirmUnlock`.
    - Second click evaluates: correct -> `Unlocked`; wrong -> **Vault Lockdown** (`state.lockedOut = true`, `padlockEl.dataset.state = 'locked-out'`, `.padlock.is-locked-out`, status `Lockdown`, resets current mode's streak, exposes secret + liar + `?` tiles, disables dials/Unlock/Reveal until `New code`).
- **Smart Scratchpad Drawer:**
  - **3-State Digit Marking (`state.digitMarks` Map `0..9 -> 'out' | 'in'`):** Tapping any visible clue digit cycles `neutral -> out (dim strikethrough) -> in (emerald highlight) -> neutral`, synced across all clue tiles and the drawer's `0–9` strip. Redacted `?` tiles are non-interactive while hidden.
  - **Per-Row Suspect Liar Toggle (`state.suspectedLiars`):** Shown on clue rows when `puzzle.hasLiar` is true; toggles `.is-suspected-liar` (flags/dims working suspected liar row).
  - **Collapsible `#scratchpad-drawer`:** Toggled via `Scratchpad` button in `.utility-actions`, containing:
    1. Global `0–9` digit strip (3-state, synced with clue tiles).
    2. Compact **Slot Grid** (`D1..D3` or `D1..D4` × `0–9`), each cell independently cycling `neutral -> out -> in -> neutral` (`state.slotMarks`).
    3. `Clear notes` button (also auto-cleared on `New code`).
- **Post-Game Reveal (on `unlocked`, `lockedOut`, or `revealed`):**
  - Expose actual lying clue row with `.is-actual-liar` and true feedback (`Liar · True: <true feedback>`).
  - Unmask all `?` tiles to their actual digits with `.is-unmasked`.
- **Persistence:**
  - `crack-code-prefs`: `{ size, mode, difficulty }` (backward-compatible read of `{ size, difficulty }`).
  - `crack-code-stats`: keyed by `${size}-${mode}-${difficulty}` (falling back to legacy `${size}-${difficulty}` when `mode === 'classic'`).
  - `crack-code-cracked`: preserved global cracked count.
