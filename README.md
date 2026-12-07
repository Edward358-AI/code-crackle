# Crack the Code

An interactive padlock code-cracking logic game built with vanilla HTML, CSS, and ES Modules. Deduce the unique secret code from the clues—or test combinations directly on the dials—to pop open the vault.

## Features

- **4 Game Modes × 3-Digit & 4-Digit Padlocks:**
  - **Classic:** Unique digits (`720` for 3-digit; `5,040` for 4-digit).
  - **Repeats:** Repeated digits allowed (`1,000` for 3-digit; `10,000` for 4-digit).
  - **Redacted:** Unique digits with `1` (3-digit) or `1–2` (4-digit) clue tiles masked as `?` until round end.
  - **Ultimate:** Pins difficulty to **Nightmare** and combines repeated digits, redacted `?` tiles, ambiguous `X right` clues, `1` unknown lying clue, and 1-shot sudden death.
- **4 Calibrated Difficulty Levels:**
  - **Easy (`2` hints):** Includes a `None right` anchor, `placed` and `wrong pos` clues, and direct step-by-step logic.
  - **Medium (`1` hint):** Omits `None right` clues and requires cross-clue deduction.
  - **Hard (`0` hints):** Limits clues to at most 1 `placed` digit and hides digit-match breakdown on wrong attempts.
  - **Nightmare (`1` shot, `0` hints):** Crimson accent stakes, `1` unknown lying clue, `2` ambiguous `X right` clues, 2-click **Unlock** confirmation (`Confirm final guess?`), and **Vault Lockdown** on a wrong guess (exposing the secret, actual liar, and redacted `?` tiles).
- **Theme Switcher (`Light | Dark | Auto`):** Switch between Light, Dark, and system-matched themes from the header without losing your chosen mode or Nightmare accent.
- **Guaranteed Unique Puzzles:** Every generated puzzle has a mathematically verified unique solution with non-redundant clues.
- **Tactile Padlock Dials:** Spin the tumblers by clicking arrows, dragging vertically, scrolling with a mouse wheel, or using keyboard controls (`ArrowUp`/`ArrowDown`, `ArrowLeft`/`ArrowRight`, `0`–`9`, `Backspace`, `Enter`).
- **Smart Scratchpad & Input Guards:** Tap visible clue digits or the collapsible **Scratchpad** drawer's `0–9` strip to cycle `neutral → out → in`, track per-position candidates in the `D1–D4 × 0–9` slot grid, and flag suspected lying clues with **Liar?**. Duplicate-digit guard is automatically disabled in `Repeats` and `Ultimate` modes while keeping the already-tested guard active.
- **Per-Mode Stats & Audio:** Toggle Web Audio mechanical click/unlock sound effects and track total cracked count, preferred theme/size/mode/difficulty, and per-mode cracked, no-hint, best attempts, and streak stats via `localStorage`.

## Running Locally

Because the app uses ES Modules (`<script type="module">`), serve the directory over a local HTTP server:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

## Running Tests

Requires Node.js 18+:

```bash
npm test
```

## Deploying to GitHub Pages

1. Open your repository **Settings** → **Pages**.
2. Under **Build and deployment**, select **Deploy from a branch**.
3. Choose the `main` branch and `/ (root)` folder, then click **Save**.
