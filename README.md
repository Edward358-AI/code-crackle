# Crack the Code

An interactive padlock code-cracking logic game built with vanilla HTML, CSS, and ES Modules. Deduce the unique secret code from the clues—or test combinations directly on the dials—to pop open the vault.

## Features

- **Daily Vault (`M + 4` Progressive Ease-Down):** Shared 4-digit daily puzzle resetting at **00:00 US Pacific Time (`America/Los_Angeles`)** and pre-published nightly to `public/data/dailies.json` via GitHub Actions on an independent **1–5 Star Security rating curve** with 5 anchor days (`Mon Classic` · `Tue Repeats` · `Wed Redacted` · `Thu Liar` · `Sun Sunday Ultimate`) plus **2 rotating Fri & Sat Daily-only specialties** (`Rule Lock`, `Zero-Lock Vault`, `Twin Lock`, `Blackout Vault`, `Blindfold Vault`), a visible Specialty Strip, 4 optional bonus clue reveals (`-100` / `-150` / `-200` / `-250` pts), a 5-attempt cap, Vault Score (`0–1,000`) & Rank, spoiler-free share cards, consecutive streaks, and a past-vaults Archive starting from `2026-12-06`.
- **Settings & Save Data Export/Import:** Configure sound effects, Daily timer visibility, hiding the Daily star rating until round end, mobile haptics, reduced animations, and dial auto-advance in the Settings modal, or export/import a checksummed `CTC1...` Base64 save code to transfer `localStorage` progress across devices.
- **4 Freeplay Modes × 3-Digit & 4-Digit Padlocks:**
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

Install dependencies once, then run the Vite dev server with hot reload:

```bash
npm install
npm run dev
```

To expose the dev server to your network (for Tailscale devices, etc.):

```bash
npm run dev:host
```

Then open the printed `Local` or `Network` URL (e.g., `http://<your-tailscale-ip-or-ts-net-host>:8000`) in your browser. Alternatively, you can still serve the static files directly with `python3 -m http.server 8000`.

## Running Tests

Requires Node.js 18+:

```bash
npm test
```

## Deploying to Vercel & Nightly Daily Publishing

This app deploys automatically as a static Vite site on **Vercel** (`vercel.json` sets `Cache-Control: public, max-age=0, must-revalidate` on `/data/dailies.json`).

- **Nightly Publisher Workflow ([publish-daily.yml](file:///c:/Users/edwrdja/Documents/code-crackle/.github/workflows/publish-daily.yml)):** Runs automatically at `00:00` and `00:20` US Pacific (`cron: '0 7,8 * * *'` and `'20 7,8 * * *'`), executes `node scripts/publish-daily.mjs`, runs `npm test`, and commits `public/data/dailies.json` to `main`, triggering a fresh Vercel deploy.
- **Optional Private Salt:** Add a `DAILY_SEED_SALT` GitHub repository secret so future puzzles cannot be precomputed from client code before midnight Pacific.
- **Manual Publish:** Trigger **Publish Daily Vault** from the GitHub Actions tab (with optional `date` or `tomorrow` input) or run `npm run publish:daily` locally.
