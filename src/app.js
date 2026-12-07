import {
  evaluateGuess,
  formatAttemptFeedback,
  formatClueFeedback,
  generatePuzzle,
  getHint,
  MAX_HINTS_PER_CODE,
} from './puzzle.js';
import {
  isMuted,
  playError,
  playTick,
  playUnlock,
  setMuted,
} from './sound.js';

const CRACKED_STORAGE_KEY = 'crack-code-cracked';

const state = {
  size: 3,
  difficulty: 'medium',
  puzzle: null,
  digits: [0, 0, 0],
  attempts: 0,
  cracked: loadCrackedCount(),
  unlocked: false,
  hintsUsed: 0,
  eliminatedDigits: new Set(),
  testedAttempts: [],
  revealedIndices: new Set(),
  errorTimeoutId: null,
  rollingIndex: -1,
};

// DOM references
const vaultMainEl = document.getElementById('vault-main');
const padlockEl = document.getElementById('padlock');
const padlockShackleEl = document.getElementById('padlock-shackle');
const shackleOutlineEl = document.getElementById('shackle-outline');
const shackleMetalEl = document.getElementById('shackle-metal');
const shackleHighlightEl = document.getElementById('shackle-highlight');
const shackleNotchEl = document.getElementById('shackle-notch');
const dialsContainerEl = document.getElementById('padlock-dials');
const cluesListEl = document.getElementById('clues-list');
const attemptsLogEl = document.getElementById('attempts-log');
const attemptsLogListEl = document.getElementById('attempts-log-list');
const lockStatusTextEl = document.getElementById('lock-status-text');
const attemptsCountEl = document.getElementById('attempts-count');
const crackedCountEl = document.getElementById('cracked-count');
const size3Btn = document.getElementById('size-3-btn');
const size4Btn = document.getElementById('size-4-btn');
const difficultyButtons = [
  document.getElementById('diff-easy-btn'),
  document.getElementById('diff-medium-btn'),
  document.getElementById('diff-hard-btn'),
];
const unlockBtn = document.getElementById('unlock-btn');
const newCodeBtn = document.getElementById('new-code-btn');
const hintBtn = document.getElementById('hint-btn');
const soundBtn = document.getElementById('sound-btn');
const rulesToggleBtn = document.getElementById('rules-toggle-btn');
const howToPlayEl = document.getElementById('how-to-play');
const hintBannerEl = document.getElementById('hint-banner');

function loadCrackedCount() {
  try {
    const raw = localStorage.getItem(CRACKED_STORAGE_KEY);
    const parsed = Number.parseInt(raw ?? '0', 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveCrackedCount(count) {
  try {
    localStorage.setItem(CRACKED_STORAGE_KEY, String(count));
  } catch {
    // Ignore storage unavailability
  }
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
  if (state.unlocked) return;
  const next = (state.digits[index] + delta + 10) % 10;
  setDigit(index, next);
}

function setDigit(index, value) {
  if (state.unlocked) return;
  if (state.digits[index] === value) return;
  state.digits[index] = value;
  state.rollingIndex = index;
  playTick();
  renderDials();
  // Preserve focus on the active dial drum after re-render
  const drums = dialsContainerEl.querySelectorAll('.dial-drum');
  if (drums[index] && document.activeElement?.closest('.padlock-dials')) {
    drums[index].focus();
  }
}

function renderDials() {
  dialsContainerEl.dataset.digits = String(state.size);
  dialsContainerEl.innerHTML = '';

  for (let i = 0; i < state.size; i++) {
    const val = state.digits[i];

    const slot = document.createElement('div');
    slot.className = 'dial-slot';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'dial-arrow';
    upBtn.disabled = state.unlocked;
    upBtn.setAttribute('aria-label', `Increase digit ${i + 1}`);
    upBtn.appendChild(createChevronSvg('up'));
    upBtn.addEventListener('click', () => stepDigit(i, 1));

    const drum = document.createElement('div');
    drum.className = 'dial-drum';
    if (state.revealedIndices.has(i)) {
      drum.classList.add('is-revealed');
    }
    if (state.rollingIndex === i) {
      drum.classList.add('is-rolling');
    }
    drum.tabIndex = 0;
    drum.setAttribute('role', 'spinbutton');
    drum.setAttribute('aria-label', `Digit ${i + 1}`);
    drum.setAttribute('aria-valuemin', '0');
    drum.setAttribute('aria-valuemax', '9');
    drum.setAttribute('aria-valuenow', String(val));

    const currSpan = document.createElement('span');
    currSpan.className = 'dial-current';
    currSpan.textContent = String(val);

    drum.append(currSpan);

    // Wheel scrolling
    drum.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (state.unlocked) return;
        if (Math.abs(e.deltaY) < 2) return;
        stepDigit(i, e.deltaY < 0 ? 1 : -1);
      },
      { passive: false }
    );

    // Pointer vertical drag
    let dragStartY = null;
    drum.addEventListener('pointerdown', (e) => {
      if (state.unlocked) return;
      dragStartY = e.clientY;
      drum.setPointerCapture(e.pointerId);
      drum.focus();
    });

    drum.addEventListener('pointermove', (e) => {
      if (dragStartY === null || state.unlocked) return;
      const dy = e.clientY - dragStartY;
      if (Math.abs(dy) >= 18) {
        const direction = dy < 0 ? 1 : -1;
        dragStartY = e.clientY;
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
        const drums = dialsContainerEl.querySelectorAll('.dial-drum');
        drums[(i - 1 + state.size) % state.size]?.focus();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const drums = dialsContainerEl.querySelectorAll('.dial-drum');
        drums[(i + 1) % state.size]?.focus();
      } else if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        if (state.unlocked) return;
        const digit = Number(e.key);
        state.digits[i] = digit;
        state.rollingIndex = i;
        playTick();
        renderDials();
        const drums = dialsContainerEl.querySelectorAll('.dial-drum');
        const nextIdx = Math.min(state.size - 1, i + 1);
        drums[nextIdx]?.focus();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleUnlock();
      }
    });

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'dial-arrow';
    downBtn.disabled = state.unlocked;
    downBtn.setAttribute('aria-label', `Decrease digit ${i + 1}`);
    downBtn.appendChild(createChevronSvg('down'));
    downBtn.addEventListener('click', () => stepDigit(i, -1));

    slot.append(upBtn, drum, downBtn);
    dialsContainerEl.appendChild(slot);
  }

  state.rollingIndex = -1;
}

function renderClues() {
  cluesListEl.innerHTML = '';

  for (const clue of state.puzzle.clues) {
    const li = document.createElement('li');
    li.className = 'clue-row';

    const digitsWrap = document.createElement('div');
    digitsWrap.className = 'clue-digits';

    for (const digit of clue.digits) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'clue-digit';
      btn.textContent = String(digit);
      const isEliminated = state.eliminatedDigits.has(digit);
      if (isEliminated) {
        btn.classList.add('is-eliminated');
      }
      btn.setAttribute('aria-pressed', String(isEliminated));
      btn.setAttribute(
        'aria-label',
        isEliminated
          ? `Restore digit ${digit}`
          : `Cross out digit ${digit}`
      );
      btn.addEventListener('click', () => {
        if (state.eliminatedDigits.has(digit)) {
          state.eliminatedDigits.delete(digit);
        } else {
          state.eliminatedDigits.add(digit);
        }
        renderClues();
      });
      digitsWrap.appendChild(btn);
    }

    const feedback = document.createElement('span');
    feedback.className = 'clue-feedback';
    feedback.textContent = formatClueFeedback(clue);

    li.append(digitsWrap, feedback);
    cluesListEl.appendChild(li);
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

  lockStatusTextEl.classList.remove('is-error', 'is-unlocked');
  if (state.unlocked) {
    lockStatusTextEl.textContent = 'Unlocked';
    lockStatusTextEl.classList.add('is-unlocked');
  } else if (statusOverride === 'error') {
    lockStatusTextEl.textContent = 'Wrong code';
    lockStatusTextEl.classList.add('is-error');
  } else {
    lockStatusTextEl.textContent = 'Locked';
  }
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

function renderControls() {
  vaultMainEl.classList.toggle('is-four-digit', state.size === 4);
  updateShackleGeometry(state.size);

  size3Btn.classList.toggle('is-active', state.size === 3);
  size3Btn.setAttribute('aria-pressed', String(state.size === 3));

  size4Btn.classList.toggle('is-active', state.size === 4);
  size4Btn.setAttribute('aria-pressed', String(state.size === 4));

  for (const btn of difficultyButtons) {
    const isSelected = btn.dataset.difficulty === state.difficulty;
    btn.classList.toggle('is-active', isSelected);
    btn.setAttribute('aria-pressed', String(isSelected));
  }

  unlockBtn.disabled = state.unlocked;
  unlockBtn.classList.toggle('is-unlocked', state.unlocked);
  unlockBtn.textContent = state.unlocked ? 'Unlocked' : 'Unlock';

  const hintsRemaining = Math.max(0, MAX_HINTS_PER_CODE - state.hintsUsed);
  hintBtn.textContent = `Hint (${hintsRemaining} left)`;
  hintBtn.disabled =
    state.unlocked ||
    hintsRemaining === 0 ||
    state.revealedIndices.size >= state.size;

  const muted = isMuted();
  soundBtn.textContent = muted ? 'Sound: Off' : 'Sound: On';
  soundBtn.setAttribute('aria-pressed', String(!muted));
}

function startNewPuzzle(size = state.size, difficulty = state.difficulty) {
  if (state.errorTimeoutId) {
    clearTimeout(state.errorTimeoutId);
    state.errorTimeoutId = null;
  }

  state.size = size;
  state.difficulty = difficulty;
  state.puzzle = generatePuzzle(size, difficulty);
  state.digits = new Array(size).fill(0);
  state.attempts = 0;
  state.unlocked = false;
  state.hintsUsed = 0;
  state.eliminatedDigits.clear();
  state.testedAttempts = [];
  state.revealedIndices.clear();

  padlockEl.classList.remove('is-unlocked', 'is-error', 'is-shaking');
  hintBannerEl.hidden = true;
  hintBannerEl.textContent = '';

  renderDials();
  renderClues();
  renderAttemptsLog();
  renderStatus();
  renderControls();
}

function handleUnlock() {
  if (state.unlocked) return;

  state.attempts += 1;
  const result = evaluateGuess(state.puzzle.secret, state.digits);

  if (result.placed === state.size) {
    state.unlocked = true;
    state.cracked += 1;
    saveCrackedCount(state.cracked);

    if (state.errorTimeoutId) {
      clearTimeout(state.errorTimeoutId);
      state.errorTimeoutId = null;
    }

    padlockEl.classList.remove('is-error', 'is-shaking');
    padlockEl.classList.add('is-unlocked');
    playUnlock();

    renderDials();
    renderStatus();
    renderControls();
    return;
  }

  // Wrong code feedback
  playError();
  padlockEl.classList.remove('is-shaking');
  // Force reflow so rapid retries replay the shake animation
  void padlockEl.offsetWidth;
  padlockEl.classList.add('is-shaking', 'is-error');

  const feedbackText = formatAttemptFeedback(result, state.difficulty);
  state.testedAttempts.unshift({
    digits: state.digits.slice(),
    feedback: feedbackText,
  });

  renderAttemptsLog();
  renderStatus('error');

  if (state.errorTimeoutId) {
    clearTimeout(state.errorTimeoutId);
  }
  state.errorTimeoutId = setTimeout(() => {
    padlockEl.classList.remove('is-error', 'is-shaking');
    if (!state.unlocked) {
      renderStatus();
    }
    state.errorTimeoutId = null;
  }, 1500);
}

function handleHint() {
  if (state.unlocked || state.hintsUsed >= MAX_HINTS_PER_CODE) return;
  const hint = getHint(
    state.puzzle.secret,
    state.digits,
    [...state.revealedIndices],
    MAX_HINTS_PER_CODE
  );
  if (!hint) return;

  state.digits[hint.index] = hint.digit;
  state.revealedIndices.add(hint.index);
  state.hintsUsed += 1;
  state.rollingIndex = hint.index;
  playTick();

  hintBannerEl.hidden = false;
  hintBannerEl.textContent = `Hint ${state.hintsUsed}/${MAX_HINTS_PER_CODE}: Digit ${hint.index + 1} is ${hint.digit}.`;

  renderDials();
  renderControls();
}

// Wire button listeners
size3Btn.addEventListener('click', () => {
  if (state.size !== 3) startNewPuzzle(3, state.difficulty);
});

size4Btn.addEventListener('click', () => {
  if (state.size !== 4) startNewPuzzle(4, state.difficulty);
});

for (const btn of difficultyButtons) {
  btn.addEventListener('click', () => {
    const nextDifficulty = btn.dataset.difficulty;
    if (nextDifficulty && state.difficulty !== nextDifficulty) {
      startNewPuzzle(state.size, nextDifficulty);
    }
  });
}

unlockBtn.addEventListener('click', handleUnlock);
newCodeBtn.addEventListener('click', () => startNewPuzzle(state.size, state.difficulty));
hintBtn.addEventListener('click', handleHint);

soundBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  renderControls();
});

rulesToggleBtn.addEventListener('click', () => {
  const isHidden = howToPlayEl.hidden;
  howToPlayEl.hidden = !isHidden;
  rulesToggleBtn.setAttribute('aria-expanded', String(isHidden));
});

// Initialize game
startNewPuzzle(3);
