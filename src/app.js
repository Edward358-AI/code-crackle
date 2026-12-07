import {
  formatAttemptFeedback,
  formatClueFeedback,
  formatTrueClueFeedback,
  generatePuzzle,
  getHint,
  getMaxHints,
  isOneShotMode,
} from './puzzle.js';
import {
  evaluateUnlockStep,
  getEffectiveDifficulty,
  getModeStats,
  loadCrackedCount,
  loadPrefs,
  loadStats,
  loadTheme,
  recordModeWin,
  resetModeStreak,
  resolveTheme,
  saveCrackedCount,
  savePrefs,
  saveStats,
  saveTheme,
  THEMES,
} from './state.js';
import {
  isMuted,
  playError,
  playTick,
  playUnlock,
  setMuted,
} from './sound.js';

const storage = typeof localStorage !== 'undefined' ? localStorage : null;
const initialPrefs = loadPrefs(storage);

const state = {
  size: initialPrefs.size,
  mode: initialPrefs.mode,
  difficulty: initialPrefs.difficulty,
  theme: loadTheme(storage),
  puzzle: null,
  digits: new Array(initialPrefs.size).fill(0),
  attempts: 0,
  cracked: loadCrackedCount(storage),
  stats: loadStats(storage),
  unlocked: false,
  revealed: false,
  lockedOut: false,
  confirmUnlock: false,
  confirmReveal: false,
  hintsUsed: 0,
  digitMarks: new Map(),
  slotMarks: new Map(),
  suspectedLiars: new Set(),
  testedAttempts: [],
  revealedIndices: new Set(),
  duplicateIndices: new Set(),
  errorTimeoutId: null,
};

let dialSlots = [];
let clueRows = [];
let scratchpadDigitButtons = [];
let scratchpadSlotButtons = [];

// DOM references
const vaultCardEl = document.getElementById('vault-card');
const vaultMainEl = document.getElementById('vault-main');
const padlockEl = document.getElementById('padlock');
const padlockShackleEl = document.getElementById('padlock-shackle');
const shackleOutlineEl = document.getElementById('shackle-outline');
const shackleMetalEl = document.getElementById('shackle-metal');
const shackleHighlightEl = document.getElementById('shackle-highlight');
const shackleNotchEl = document.getElementById('shackle-notch');
const dialsContainerEl = document.getElementById('padlock-dials');
const cluesListEl = document.getElementById('clues-list');
const cluesHintNoteEl = document.getElementById('clues-hint-note');
const attemptsLogEl = document.getElementById('attempts-log');
const attemptsLogListEl = document.getElementById('attempts-log-list');
const lockStatusTextEl = document.getElementById('lock-status-text');
const stakesBadgeEl = document.getElementById('stakes-badge');
const attemptsCountEl = document.getElementById('attempts-count');
const crackedCountEl = document.getElementById('cracked-count');
const modeStatsLabelEl = document.getElementById('mode-stats-label');
const modeStatsMetricsEl = document.getElementById('mode-stats-metrics');
const modeButtons = [
  document.getElementById('mode-classic-btn'),
  document.getElementById('mode-repeats-btn'),
  document.getElementById('mode-redacted-btn'),
  document.getElementById('mode-ultimate-btn'),
];
const size3Btn = document.getElementById('size-3-btn');
const size4Btn = document.getElementById('size-4-btn');
const difficultyButtons = [
  document.getElementById('diff-easy-btn'),
  document.getElementById('diff-medium-btn'),
  document.getElementById('diff-hard-btn'),
  document.getElementById('diff-nightmare-btn'),
];
const unlockBtn = document.getElementById('unlock-btn');
const newCodeBtn = document.getElementById('new-code-btn');
const scratchpadBtn = document.getElementById('scratchpad-btn');
const scratchpadDrawerEl = document.getElementById('scratchpad-drawer');
const scratchpadDigitsEl = document.getElementById('scratchpad-digits');
const scratchpadSlotsEl = document.getElementById('scratchpad-slots');
const clearNotesBtn = document.getElementById('clear-notes-btn');
const hintBtn = document.getElementById('hint-btn');
const revealBtn = document.getElementById('reveal-btn');
const soundBtn = document.getElementById('sound-btn');
const rulesToggleBtn = document.getElementById('rules-toggle-btn');
const howToPlayEl = document.getElementById('how-to-play');
const hintBannerEl = document.getElementById('hint-banner');
const themeBtn = document.getElementById('theme-btn');
const themeIconEl = document.getElementById('theme-icon');
const themeLabelEl = document.getElementById('theme-label');

const themeMediaQuery =
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

const THEME_LABELS = {
  light: 'Light',
  dark: 'Dark',
  system: 'Auto',
};

const THEME_ICON_MARKUP = {
  light:
    '<circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />',
  dark: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />',
  system: '<rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" />',
};

function applyTheme(pref = state.theme) {
  const prefersDark = Boolean(themeMediaQuery?.matches);
  document.documentElement.dataset.theme = resolveTheme(pref, prefersDark);
  const label = THEME_LABELS[pref] ?? 'Auto';
  themeLabelEl.textContent = label;
  themeIconEl.innerHTML = THEME_ICON_MARKUP[pref] ?? THEME_ICON_MARKUP.system;
  themeBtn.setAttribute('aria-label', `Theme: ${label}`);
}

function isRoundOver() {
  return state.unlocked || state.revealed || state.lockedOut;
}

function isDialLocked(index) {
  return isRoundOver() || state.revealedIndices.has(index);
}

function clearPendingConfirmations() {
  if (!state.confirmReveal && !state.confirmUnlock) return;
  state.confirmReveal = false;
  state.confirmUnlock = false;
  renderControls();
}

function createChevronSvg(direction) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 10');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '8');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute(
    'd',
    direction === 'up' ? 'M2 8 L8 2 L14 8' : 'M2 2 L8 8 L14 2'
  );
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');

  svg.appendChild(path);
  return svg;
}

function stepDigit(index, delta) {
  if (isDialLocked(index)) return;
  const next = (state.digits[index] + delta + 10) % 10;
  setDigit(index, next);
}

function setDigit(index, value) {
  if (isDialLocked(index)) return;
  clearPendingConfirmations();
  if (state.digits[index] === value) return;
  state.digits[index] = value;
  state.duplicateIndices.clear();
  playTick();
  syncDials(index);
}

function buildDials(size) {
  dialsContainerEl.dataset.digits = String(size);
  dialsContainerEl.innerHTML = '';
  dialSlots = [];

  for (let i = 0; i < size; i++) {
    const slot = document.createElement('div');
    slot.className = 'dial-slot';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'dial-arrow';
    upBtn.setAttribute('aria-label', `Increase digit ${i + 1}`);
    upBtn.appendChild(createChevronSvg('up'));
    upBtn.addEventListener('click', () => stepDigit(i, 1));

    const drum = document.createElement('div');
    drum.className = 'dial-drum';
    drum.tabIndex = 0;
    drum.setAttribute('role', 'spinbutton');
    drum.setAttribute('aria-label', `Digit ${i + 1}`);
    drum.setAttribute('aria-valuemin', '0');
    drum.setAttribute('aria-valuemax', '9');

    const currSpan = document.createElement('span');
    currSpan.className = 'dial-current';
    drum.append(currSpan);

    drum.addEventListener('animationend', () => {
      drum.classList.remove('is-rolling');
    });

    // Wheel scrolling
    drum.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (isDialLocked(i)) return;
        if (Math.abs(e.deltaY) < 2) return;
        stepDigit(i, e.deltaY < 0 ? 1 : -1);
      },
      { passive: false }
    );

    // Continuous pointer vertical drag
    let dragStartY = null;
    drum.addEventListener('pointerdown', (e) => {
      drum.focus();
      if (isDialLocked(i)) return;
      dragStartY = e.clientY;
      drum.setPointerCapture(e.pointerId);
    });

    drum.addEventListener('pointermove', (e) => {
      if (dragStartY === null || isDialLocked(i)) return;
      while (Math.abs(e.clientY - dragStartY) >= 18) {
        const dy = e.clientY - dragStartY;
        const direction = dy < 0 ? 1 : -1;
        dragStartY += dy < 0 ? -18 : 18;
        stepDigit(i, direction);
      }
    });

    const clearDrag = () => {
      dragStartY = null;
    };
    drum.addEventListener('pointerup', clearDrag);
    drum.addEventListener('pointercancel', clearDrag);

    // Keyboard navigation & direct digit entry
    drum.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        stepDigit(i, 1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        stepDigit(i, -1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        dialSlots[(i - 1 + state.size) % state.size]?.drum.focus();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        dialSlots[(i + 1) % state.size]?.drum.focus();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        dialSlots[Math.max(0, i - 1)]?.drum.focus();
      } else if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        if (isDialLocked(i)) return;
        clearPendingConfirmations();
        const digit = Number(e.key);
        if (state.digits[i] !== digit) {
          state.digits[i] = digit;
          state.duplicateIndices.clear();
          playTick();
          syncDials(i);
        } else if (state.duplicateIndices.size > 0) {
          state.duplicateIndices.clear();
          syncDials();
        }
        let nextIdx = i + 1;
        while (nextIdx < state.size && isDialLocked(nextIdx)) {
          nextIdx++;
        }
        if (nextIdx < state.size) {
          dialSlots[nextIdx]?.drum.focus();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleUnlock();
      }
    });

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'dial-arrow';
    downBtn.setAttribute('aria-label', `Decrease digit ${i + 1}`);
    downBtn.appendChild(createChevronSvg('down'));
    downBtn.addEventListener('click', () => stepDigit(i, -1));

    slot.append(upBtn, drum, downBtn);
    dialsContainerEl.appendChild(slot);
    dialSlots.push({ upBtn, drum, currSpan, downBtn });
  }
}

function syncDials(rollingIndex = -1) {
  if (dialSlots.length !== state.size) {
    buildDials(state.size);
  }
  dialsContainerEl.dataset.digits = String(state.size);

  for (let i = 0; i < state.size; i++) {
    const val = state.digits[i];
    const locked = isDialLocked(i);
    const { upBtn, drum, currSpan, downBtn } = dialSlots[i];

    currSpan.textContent = String(val);
    drum.setAttribute('aria-valuenow', String(val));
    drum.setAttribute('aria-disabled', String(locked));
    drum.classList.toggle('is-revealed', state.revealedIndices.has(i));
    drum.classList.toggle('is-duplicate', state.duplicateIndices.has(i));

    upBtn.disabled = locked;
    downBtn.disabled = locked;

    if (i === rollingIndex) {
      drum.classList.remove('is-rolling');
      void drum.offsetWidth;
      drum.classList.add('is-rolling');
    }
  }
}

function cycleMark(map, key) {
  const curr = map.get(key);
  if (!curr) {
    map.set(key, 'out');
  } else if (curr === 'out') {
    map.set(key, 'in');
  } else {
    map.delete(key);
  }
}

function applyMarkToButton(btn, mark, baseLabel) {
  btn.classList.toggle('is-out', mark === 'out');
  btn.classList.toggle('is-in', mark === 'in');
  btn.dataset.mark = mark ?? 'neutral';
  const suffix =
    mark === 'out'
      ? 'marked out (tap to mark in)'
      : mark === 'in'
        ? 'marked in (tap to clear)'
        : 'neutral (tap to mark out)';
  btn.setAttribute('aria-label', `${baseLabel}: ${suffix}`);
}

function toggleDigitMark(digit) {
  clearPendingConfirmations();
  cycleMark(state.digitMarks, digit);
  syncClues();
  syncScratchpad();
}

function toggleSlotMark(slotIndex, digit) {
  clearPendingConfirmations();
  cycleMark(state.slotMarks, `${slotIndex}-${digit}`);
  syncScratchpad();
}

function buildClues() {
  cluesListEl.innerHTML = '';
  clueRows = [];

  for (let idx = 0; idx < state.puzzle.clues.length; idx++) {
    const clue = state.puzzle.clues[idx];
    const li = document.createElement('li');
    li.className = 'clue-row';

    const digitsWrap = document.createElement('div');
    digitsWrap.className = 'clue-digits';

    const tiles = [];
    for (let pos = 0; pos < clue.digits.length; pos++) {
      const digit = clue.digits[pos];
      const isRedactedSlot = clue.redactedIndex === pos;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'clue-digit';

      if (isRedactedSlot) {
        btn.textContent = '?';
        btn.disabled = true;
        btn.classList.add('is-redacted');
        btn.setAttribute('aria-label', 'Redacted digit');
      } else {
        btn.textContent = String(digit);
        btn.addEventListener('click', () => toggleDigitMark(digit));
      }

      digitsWrap.appendChild(btn);
      tiles.push({ btn, digit, isRedactedSlot });
    }

    const feedbackEl = document.createElement('span');
    feedbackEl.className = 'clue-feedback';
    feedbackEl.textContent = formatClueFeedback(clue);

    let liarBtn = null;
    if (state.puzzle.hasLiar) {
      liarBtn = document.createElement('button');
      liarBtn.type = 'button';
      liarBtn.className = 'clue-liar-toggle';
      liarBtn.textContent = 'Liar?';
      liarBtn.addEventListener('click', () => {
        clearPendingConfirmations();
        if (isRoundOver()) return;
        if (state.suspectedLiars.has(idx)) {
          state.suspectedLiars.delete(idx);
        } else {
          state.suspectedLiars.add(idx);
        }
        syncClues();
      });
      li.append(digitsWrap, feedbackEl, liarBtn);
    } else {
      li.append(digitsWrap, feedbackEl);
    }

    cluesListEl.appendChild(li);
    clueRows.push({ li, tiles, feedbackEl, liarBtn, clue, index: idx });
  }

  const repeatLabel = state.puzzle.allowRepeats ? 'Repeats allowed' : 'Unique digits';
  cluesHintNoteEl.textContent = state.puzzle.hasLiar
    ? `${repeatLabel} · 1 lying clue · Tap digits to mark or flag Liar?`
    : `${repeatLabel} · Tap clue digits to mark (out / in)`;

  syncClues();
}

function syncClues() {
  const roundOver = isRoundOver();

  for (const row of clueRows) {
    const { li, tiles, feedbackEl, liarBtn, clue, index } = row;
    const isActualLiar = roundOver && clue.isLiar;
    const isSuspected = !roundOver && state.suspectedLiars.has(index);

    li.classList.toggle('is-suspected-liar', isSuspected);
    li.classList.toggle('is-actual-liar', isActualLiar);

    feedbackEl.textContent = isActualLiar
      ? `Liar · True: ${formatTrueClueFeedback(clue)}`
      : formatClueFeedback(clue);

    if (liarBtn) {
      liarBtn.disabled = roundOver;
      const active = roundOver ? clue.isLiar : isSuspected;
      liarBtn.classList.toggle('is-active', active);
      liarBtn.setAttribute('aria-pressed', String(active));
      liarBtn.textContent = isActualLiar ? 'Liar' : 'Liar?';
      liarBtn.setAttribute(
        'aria-label',
        isActualLiar
          ? `Clue ${index + 1} was the lying clue`
          : `Flag clue ${index + 1} as suspected liar`
      );
    }

    for (const tile of tiles) {
      const { btn, digit, isRedactedSlot } = tile;
      if (isRedactedSlot) {
        if (roundOver) {
          btn.textContent = String(digit);
          btn.classList.remove('is-redacted');
          btn.classList.add('is-unmasked');
          btn.disabled = true;
        } else {
          btn.textContent = '?';
          btn.classList.add('is-redacted');
          btn.classList.remove('is-unmasked', 'is-out', 'is-in');
          btn.disabled = true;
          btn.setAttribute('aria-label', 'Redacted digit');
          continue;
        }
      }
      applyMarkToButton(btn, state.digitMarks.get(digit), `Digit ${digit}`);
    }
  }
}

function buildScratchpadDigits() {
  scratchpadDigitsEl.innerHTML = '';
  scratchpadDigitButtons = [];
  for (let d = 0; d <= 9; d++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'scratchpad-cell';
    btn.textContent = String(d);
    btn.addEventListener('click', () => toggleDigitMark(d));
    scratchpadDigitsEl.appendChild(btn);
    scratchpadDigitButtons.push(btn);
  }
}

function buildScratchpadSlots(size) {
  scratchpadSlotsEl.innerHTML = '';
  scratchpadSlotButtons = [];
  for (let s = 0; s < size; s++) {
    const row = document.createElement('div');
    row.className = 'scratchpad-row';

    const label = document.createElement('span');
    label.className = 'scratchpad-row-label';
    label.textContent = `D${s + 1}`;

    const cells = document.createElement('div');
    cells.className = 'scratchpad-cells';

    const rowBtns = [];
    for (let d = 0; d <= 9; d++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scratchpad-cell';
      btn.textContent = String(d);
      btn.addEventListener('click', () => toggleSlotMark(s, d));
      cells.appendChild(btn);
      rowBtns.push(btn);
    }

    row.append(label, cells);
    scratchpadSlotsEl.appendChild(row);
    scratchpadSlotButtons.push(rowBtns);
  }
}

function syncScratchpad() {
  if (scratchpadDigitButtons.length !== 10) {
    buildScratchpadDigits();
  }
  if (scratchpadSlotButtons.length !== state.size) {
    buildScratchpadSlots(state.size);
  }

  for (let d = 0; d <= 9; d++) {
    applyMarkToButton(
      scratchpadDigitButtons[d],
      state.digitMarks.get(d),
      `Scratchpad digit ${d}`
    );
  }

  for (let s = 0; s < state.size; s++) {
    for (let d = 0; d <= 9; d++) {
      applyMarkToButton(
        scratchpadSlotButtons[s][d],
        state.slotMarks.get(`${s}-${d}`),
        `D${s + 1} digit ${d}`
      );
    }
  }
}

function renderAttemptsLog() {
  if (state.testedAttempts.length === 0) {
    attemptsLogEl.hidden = true;
    attemptsLogListEl.innerHTML = '';
    return;
  }

  attemptsLogEl.hidden = false;
  attemptsLogListEl.innerHTML = '';

  for (const entry of state.testedAttempts) {
    const li = document.createElement('li');
    li.className = 'attempt-pill';

    const codeSpan = document.createElement('span');
    codeSpan.className = 'attempt-pill-code';
    codeSpan.textContent = entry.digits.join('');

    const sepSpan = document.createElement('span');
    sepSpan.textContent = '·';

    const fbSpan = document.createElement('span');
    fbSpan.textContent = entry.feedback;

    li.append(codeSpan, sepSpan, fbSpan);
    attemptsLogListEl.appendChild(li);
  }
}

function renderStatus(statusOverride = null) {
  attemptsCountEl.textContent = String(state.attempts);
  crackedCountEl.textContent = String(state.cracked);

  lockStatusTextEl.classList.remove(
    'is-error',
    'is-warning',
    'is-unlocked',
    'is-revealed',
    'is-locked-out'
  );
  if (state.unlocked) {
    lockStatusTextEl.textContent = 'Unlocked';
    lockStatusTextEl.classList.add('is-unlocked');
    padlockEl.dataset.state = 'unlocked';
  } else if (state.lockedOut) {
    lockStatusTextEl.textContent = 'Lockdown';
    lockStatusTextEl.classList.add('is-locked-out');
    padlockEl.dataset.state = 'locked-out';
  } else if (state.revealed) {
    lockStatusTextEl.textContent = 'Revealed';
    lockStatusTextEl.classList.add('is-revealed');
    padlockEl.dataset.state = 'revealed';
  } else if (statusOverride === 'duplicate') {
    lockStatusTextEl.textContent = 'Use unique digits';
    lockStatusTextEl.classList.add('is-warning');
    padlockEl.dataset.state = 'error';
  } else if (statusOverride === 'repeat') {
    lockStatusTextEl.textContent = 'Already tested';
    lockStatusTextEl.classList.add('is-warning');
    padlockEl.dataset.state = 'error';
  } else if (statusOverride === 'error') {
    lockStatusTextEl.textContent = 'Wrong code';
    lockStatusTextEl.classList.add('is-error');
    padlockEl.dataset.state = 'error';
  } else {
    lockStatusTextEl.textContent = 'Locked';
    padlockEl.dataset.state = 'locked';
  }

  stakesBadgeEl.hidden = !state.puzzle?.oneShot;
}

function updateShackleGeometry(size) {
  padlockEl.dataset.digits = String(size);

  if (size === 4) {
    padlockShackleEl.setAttribute('viewBox', '0 0 162 126');
    const mainPath = 'M27 122 L27 64 A54 52 0 0 1 135 64 L135 102';
    shackleOutlineEl.setAttribute('d', mainPath);
    shackleMetalEl.setAttribute('d', mainPath);
    shackleHighlightEl.setAttribute('d', 'M29 108 L29 64 A52 50 0 0 1 88 15');
    shackleNotchEl.setAttribute('x', '126.5');
    shackleNotchEl.setAttribute('y', '91');
  } else {
    padlockShackleEl.setAttribute('viewBox', '0 0 130 106');
    const mainPath = 'M27 104 L27 48 A38 36 0 0 1 103 48 L103 86';
    shackleOutlineEl.setAttribute('d', mainPath);
    shackleMetalEl.setAttribute('d', mainPath);
    shackleHighlightEl.setAttribute('d', 'M29 92 L29 48 A36 34 0 0 1 72 14');
    shackleNotchEl.setAttribute('x', '94.5');
    shackleNotchEl.setAttribute('y', '75');
  }
}

function formatLabel(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function renderModeStats() {
  const modeStats = getModeStats(state.stats, state.size, state.mode, state.difficulty);
  const effectiveDiff = getEffectiveDifficulty(state.mode, state.difficulty);
  modeStatsLabelEl.textContent =
    state.mode === 'ultimate'
      ? `${state.size}-Digit Ultimate · Nightmare`
      : `${state.size}-Digit ${formatLabel(state.mode)} · ${formatLabel(effectiveDiff)}`;
  const bestText = modeStats.bestAttempts === null ? '—' : String(modeStats.bestAttempts);
  modeStatsMetricsEl.textContent =
    `Mode cracked: ${modeStats.cracked} · No-hint: ${modeStats.cleanCracked} · Best: ${bestText} · Streak: ${modeStats.streak}`;
}

function renderControls() {
  const effectiveDiff = getEffectiveDifficulty(state.mode, state.difficulty);
  const isNightmare = isOneShotMode(effectiveDiff, state.mode);
  const isUltimate = state.mode === 'ultimate';

  vaultCardEl.dataset.stakes = isNightmare ? 'nightmare' : 'standard';

  vaultMainEl.classList.toggle('is-four-digit', state.size === 4);
  updateShackleGeometry(state.size);

  for (const btn of modeButtons) {
    const isSelected = btn.dataset.mode === state.mode;
    btn.classList.toggle('is-active', isSelected);
    btn.setAttribute('aria-pressed', String(isSelected));
  }

  size3Btn.classList.toggle('is-active', state.size === 3);
  size3Btn.setAttribute('aria-pressed', String(state.size === 3));

  size4Btn.classList.toggle('is-active', state.size === 4);
  size4Btn.setAttribute('aria-pressed', String(state.size === 4));

  for (const btn of difficultyButtons) {
    const diff = btn.dataset.difficulty;
    const isSelected = diff === effectiveDiff;
    btn.disabled = isUltimate && diff !== 'nightmare';
    btn.classList.toggle('is-active', isSelected);
    btn.setAttribute('aria-pressed', String(isSelected));
  }

  const finished = isRoundOver();
  unlockBtn.disabled = finished;
  unlockBtn.classList.toggle('is-unlocked', state.unlocked);
  unlockBtn.classList.toggle('is-confirm', !finished && state.confirmUnlock);
  unlockBtn.classList.toggle('is-locked-out', state.lockedOut);
  unlockBtn.textContent = state.unlocked
    ? 'Unlocked'
    : state.lockedOut
      ? 'Lockdown'
      : state.revealed
        ? 'Revealed'
        : state.confirmUnlock
          ? 'Confirm final guess?'
          : 'Unlock';

  const maxHints = getMaxHints(effectiveDiff, state.mode);
  const hintsRemaining = Math.max(0, maxHints - state.hintsUsed);
  if (maxHints === 0) {
    hintBtn.textContent = isNightmare
      ? 'No hints (1 shot)'
      : `No hints (${formatLabel(effectiveDiff)})`;
    hintBtn.disabled = true;
  } else {
    hintBtn.textContent = `Hint (${hintsRemaining} left)`;
    hintBtn.disabled =
      finished ||
      hintsRemaining === 0 ||
      state.revealedIndices.size >= state.size;
  }

  revealBtn.disabled = finished;
  revealBtn.classList.toggle('is-confirm', !finished && state.confirmReveal);
  revealBtn.textContent = !finished && state.confirmReveal ? 'Confirm reveal?' : 'Reveal code';

  const muted = isMuted();
  soundBtn.textContent = muted ? 'Sound: Off' : 'Sound: On';
  soundBtn.setAttribute('aria-pressed', String(!muted));

  renderModeStats();
}

function startNewPuzzle(
  size = state.size,
  mode = state.mode,
  difficulty = state.difficulty
) {
  if (state.errorTimeoutId) {
    clearTimeout(state.errorTimeoutId);
    state.errorTimeoutId = null;
  }

  state.size = size;
  state.mode = mode;
  state.difficulty = difficulty;
  savePrefs(storage, size, mode, difficulty);

  state.puzzle = generatePuzzle(size, difficulty, mode);
  state.digits = new Array(size).fill(0);
  state.attempts = 0;
  state.unlocked = false;
  state.revealed = false;
  state.lockedOut = false;
  state.confirmUnlock = false;
  state.confirmReveal = false;
  state.hintsUsed = 0;
  state.digitMarks.clear();
  state.slotMarks.clear();
  state.suspectedLiars.clear();
  state.testedAttempts = [];
  state.revealedIndices.clear();
  state.duplicateIndices.clear();

  padlockEl.classList.remove(
    'is-unlocked',
    'is-revealed',
    'is-locked-out',
    'is-error',
    'is-shaking'
  );
  padlockEl.dataset.state = 'locked';
  hintBannerEl.hidden = true;
  hintBannerEl.textContent = '';

  syncDials();
  buildClues();
  syncScratchpad();
  renderAttemptsLog();
  renderStatus();
  renderControls();
}

function triggerTransientFeedback(statusCode) {
  playError();
  padlockEl.classList.remove('is-shaking');
  void padlockEl.offsetWidth;
  padlockEl.classList.add('is-shaking', 'is-error');
  renderStatus(statusCode);

  if (state.errorTimeoutId) {
    clearTimeout(state.errorTimeoutId);
  }
  state.errorTimeoutId = setTimeout(() => {
    padlockEl.classList.remove('is-error', 'is-shaking');
    if (state.duplicateIndices.size > 0) {
      state.duplicateIndices.clear();
      syncDials();
    }
    if (!isRoundOver()) {
      renderStatus();
    }
    state.errorTimeoutId = null;
  }, 1500);
}

function handleUnlock() {
  if (state.confirmReveal) {
    state.confirmReveal = false;
  }

  const step = evaluateUnlockStep(state, state.puzzle);
  if (step.action === 'noop') return;

  if (step.action === 'duplicate') {
    state.confirmUnlock = false;
    state.duplicateIndices = step.duplicateIndices;
    syncDials();
    renderControls();
    triggerTransientFeedback('duplicate');
    return;
  }

  if (step.action === 'repeat') {
    state.confirmUnlock = false;
    renderControls();
    triggerTransientFeedback('repeat');
    return;
  }

  if (step.action === 'confirm') {
    state.confirmUnlock = true;
    renderControls();
    return;
  }

  state.confirmUnlock = false;
  state.attempts += 1;
  const effectiveDiff = getEffectiveDifficulty(state.mode, state.difficulty);

  if (step.action === 'win') {
    state.unlocked = true;
    state.cracked += 1;
    saveCrackedCount(storage, state.cracked);
    state.stats = recordModeWin(
      state.stats,
      state.size,
      state.mode,
      state.difficulty,
      state.attempts,
      state.hintsUsed
    );
    saveStats(storage, state.stats);

    if (state.errorTimeoutId) {
      clearTimeout(state.errorTimeoutId);
      state.errorTimeoutId = null;
    }

    state.duplicateIndices.clear();
    padlockEl.classList.remove('is-error', 'is-shaking');
    padlockEl.classList.add('is-unlocked');
    playUnlock();

    syncDials();
    syncClues();
    renderStatus();
    renderControls();
    return;
  }

  const feedbackText = formatAttemptFeedback(step.result, effectiveDiff, state.mode);
  state.testedAttempts.unshift({
    digits: state.digits.slice(),
    feedback: feedbackText,
  });
  renderAttemptsLog();

  if (step.action === 'lockdown') {
    if (state.errorTimeoutId) {
      clearTimeout(state.errorTimeoutId);
      state.errorTimeoutId = null;
    }
    state.lockedOut = true;
    state.digits = state.puzzle.secret.slice();
    state.duplicateIndices.clear();
    state.stats = resetModeStreak(
      state.stats,
      state.size,
      state.mode,
      state.difficulty
    );
    saveStats(storage, state.stats);

    padlockEl.classList.remove('is-error', 'is-shaking');
    void padlockEl.offsetWidth;
    padlockEl.classList.add('is-locked-out', 'is-shaking');
    playError();

    hintBannerEl.hidden = false;
    hintBannerEl.textContent = `Vault Lockdown — secret was ${state.puzzle.secret.join('')}. Click "New code" to try again.`;

    syncDials();
    syncClues();
    renderStatus();
    renderControls();
    return;
  }

  triggerTransientFeedback('error');
}

function handleHint() {
  const effectiveDiff = getEffectiveDifficulty(state.mode, state.difficulty);
  const maxHints = getMaxHints(effectiveDiff, state.mode);
  if (isRoundOver() || state.hintsUsed >= maxHints) return;
  clearPendingConfirmations();

  const hint = getHint(
    state.puzzle.secret,
    state.digits,
    [...state.revealedIndices],
    maxHints
  );
  if (!hint) return;

  state.digits[hint.index] = hint.digit;
  state.revealedIndices.add(hint.index);
  state.duplicateIndices.clear();
  state.hintsUsed += 1;

  let scratchChanged = false;
  if (state.digitMarks.get(hint.digit) === 'out') {
    state.digitMarks.delete(hint.digit);
    scratchChanged = true;
  }
  const slotKey = `${hint.index}-${hint.digit}`;
  if (state.slotMarks.get(slotKey) === 'out') {
    state.slotMarks.delete(slotKey);
    scratchChanged = true;
  }
  if (scratchChanged) {
    syncClues();
    syncScratchpad();
  }

  playTick();

  hintBannerEl.hidden = false;
  hintBannerEl.textContent = `Hint ${state.hintsUsed}/${maxHints}: Digit ${hint.index + 1} is ${hint.digit} (locked).`;

  syncDials(hint.index);
  renderControls();
}

function handleReveal() {
  if (isRoundOver()) return;
  state.confirmUnlock = false;

  if (!state.confirmReveal) {
    state.confirmReveal = true;
    renderControls();
    return;
  }

  if (state.errorTimeoutId) {
    clearTimeout(state.errorTimeoutId);
    state.errorTimeoutId = null;
  }

  state.confirmReveal = false;
  state.revealed = true;
  state.digits = state.puzzle.secret.slice();
  state.duplicateIndices.clear();
  state.stats = resetModeStreak(
    state.stats,
    state.size,
    state.mode,
    state.difficulty
  );
  saveStats(storage, state.stats);

  padlockEl.classList.remove('is-error', 'is-shaking');
  padlockEl.classList.add('is-revealed');

  hintBannerEl.hidden = false;
  hintBannerEl.textContent = `Code revealed: ${state.puzzle.secret.join('')} — click "New code" to try another.`;

  syncDials();
  syncClues();
  renderStatus();
  renderControls();
}

// Wire button listeners
for (const btn of modeButtons) {
  btn.addEventListener('click', () => {
    const nextMode = btn.dataset.mode;
    if (nextMode && state.mode !== nextMode) {
      startNewPuzzle(state.size, nextMode, state.difficulty);
    }
  });
}

size3Btn.addEventListener('click', () => {
  if (state.size !== 3) startNewPuzzle(3, state.mode, state.difficulty);
});

size4Btn.addEventListener('click', () => {
  if (state.size !== 4) startNewPuzzle(4, state.mode, state.difficulty);
});

for (const btn of difficultyButtons) {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    const nextDifficulty = btn.dataset.difficulty;
    if (nextDifficulty && getEffectiveDifficulty(state.mode, state.difficulty) !== nextDifficulty) {
      startNewPuzzle(state.size, state.mode, nextDifficulty);
    }
  });
}

themeBtn.addEventListener('click', () => {
  const idx = THEMES.indexOf(state.theme);
  state.theme = THEMES[(idx + 1) % THEMES.length];
  saveTheme(storage, state.theme);
  applyTheme(state.theme);
});

themeMediaQuery?.addEventListener('change', () => {
  if (state.theme === 'system') {
    applyTheme('system');
  }
});

unlockBtn.addEventListener('click', handleUnlock);
newCodeBtn.addEventListener('click', () =>
  startNewPuzzle(state.size, state.mode, state.difficulty)
);
scratchpadBtn.addEventListener('click', () => {
  clearPendingConfirmations();
  const isHidden = scratchpadDrawerEl.hidden;
  scratchpadDrawerEl.hidden = !isHidden;
  scratchpadBtn.classList.toggle('is-active', isHidden);
  scratchpadBtn.setAttribute('aria-expanded', String(isHidden));
});
clearNotesBtn.addEventListener('click', () => {
  clearPendingConfirmations();
  state.digitMarks.clear();
  state.slotMarks.clear();
  state.suspectedLiars.clear();
  syncClues();
  syncScratchpad();
});
hintBtn.addEventListener('click', handleHint);
revealBtn.addEventListener('click', handleReveal);

soundBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  renderControls();
});

rulesToggleBtn.addEventListener('click', () => {
  const isHidden = howToPlayEl.hidden;
  howToPlayEl.hidden = !isHidden;
  rulesToggleBtn.setAttribute('aria-expanded', String(isHidden));
});

// Initialize theme & game with persisted size, mode & difficulty
applyTheme(state.theme);
startNewPuzzle(state.size, state.mode, state.difficulty);
