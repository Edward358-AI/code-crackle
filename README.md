# Crack the Code

An interactive padlock code-cracking logic game built with vanilla HTML, CSS, and ES Modules. Deduce the unique secret code from the clues—or test combinations directly on the dials—to pop open the vault.

## Features

- **3-Digit & 4-Digit Modes:** Switch between classic 3-digit (720 combinations) and harder 4-digit (5,040 combinations) padlocks.
- **Difficulty Levels:** Choose **Easy** (direct placed clues + a `None right` anchor), **Medium** (balanced positional deduction with occasional `None right` clues and no near-complete placed clues), or **Hard** (no `None right` clues, at most 1 placed digit per clue, and no digit-match feedback on wrong attempts).
- **Guaranteed Unique Puzzles:** Every generated puzzle has a mathematically verified unique solution with non-redundant clues.
- **Tactile Padlock Dials:** Spin the tumblers by clicking the arrows, dragging vertically, scrolling with a mouse wheel, or using keyboard controls (`ArrowUp`/`ArrowDown`, `ArrowLeft`/`ArrowRight`, `0`–`9`, `Enter`).
- **Interactive Scratchpad:** Tap any digit tile in the clues list to cross out ruled-out numbers across all clues.
- **Combination Testing Log:** Wrong attempts record the exact clue-style feedback (`placed`, `wrong pos`, or `None right`) so you can test hypotheses.
- **Hint & Sound Controls:** Reveal up to 2 digits per code when stuck, toggle Web Audio mechanical click/unlock sound effects, and track your total **Cracked** streak across sessions via `localStorage`.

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
