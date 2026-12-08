import {
  BONUS_CLUE_COSTS,
  computeDailyScore,
  formatElapsed,
  formatPacificDateKey,
  formatShareText,
  formatStars,
  generateDailyPuzzle,
  getArchiveDateKeys,
  getScheduleForDate,
  getSecondsUntilPacificMidnight,
  getVaultNumber,
  MAX_DAILY_ATTEMPTS,
} from './daily.js';
import {
  formatAttemptFeedback,
  formatClueFeedback,
  formatTrueClueFeedback,
  generatePuzzle,
  getHint,
  getMaxHints,
  getRedactedIndices,
  isOneShotMode,
} from './puzzle.js';
import {
  evaluateDailyUnlockStep,
  evaluateUnlockStep,
  exportSaveCode,
  getEffectiveDifficulty,
  getModeStats,
  importSaveCode,
  loadCrackedCount,
  loadDailyStore,
  loadPrefs,
  loadSettings,
  loadStats,
  loadTheme,
  recordDailyCompletion,
  recordModeWin,
  resetAllData,
  resetModeStreak,
  resolveTheme,
  saveCrackedCount,
  saveDailyStore,
  savePrefs,
  saveSettings,
  saveStats,
  saveTheme,
  summarizeAllTimeStats,
  THEMES,
} from './state.js';
import {
  isMuted,
  playError,
  playTick,
  playUnlock,
  setMuted,
} from './sound.js';
import { createSyncManager } from './sync.js';

const storage = typeof localStorage !== 'undefined' ? localStorage : null;
const initialPrefs = loadPrefs(storage);
const dailyPuzzleCache = new Map();
let publishedDates = null;
let lastManifestPollMs = 0;
let isPollingManifest = false;

function getCachedDailyPuzzle(dateKey) {
  if (!dailyPuzzleCache.has(dateKey)) {
    dailyPuzzleCache.set(dateKey, generateDailyPuzzle(dateKey));
  }
  return dailyPuzzleCache.get(dateKey);
}

async function loadPublishedDailies() {
  try {
    const res = await fetch('./data/dailies.json', { cache: 'no-cache' });
    if (!res.ok) return false;
    const data = await res.json();
    if (!data || !data.vaults || typeof data.vaults !== 'object' || !data.latestDateKey) {
      return false;
    }
    for (const [dateKey, entry] of Object.entries(data.vaults)) {
      if (entry && entry.puzzle) {
        dailyPuzzleCache.set(dateKey, entry);
      }
    }
    const keys = Object.keys(data.vaults)
      .filter((k) => k <= data.latestDateKey)
      .sort()
      .reverse();
    if (keys.length === 0) return false;
    publishedDates = keys;
    state.todayKey = data.latestDateKey;
    return true;
  } catch {
    return false;
  }
}

function getAvailableArchiveKeys() {
  if (publishedDates) {
    return publishedDates.filter((k) => k !== state.todayKey);
  }
  return getArchiveDateKeys(state.todayKey);
}

const initialPacificKey = formatPacificDateKey();
const state = {
  view: 'daily',
  todayKey: initialPacificKey,
  dailyDateKey: initialPacificKey,
  dailyData: null,
  dailyStore: loadDailyStore(storage),
  archiveFilter: 'all',
  archiveMonth: null,
  bonusRevealed: 0,
  wrongAttempts: 0,
  elapsedSeconds: 0,
  dailyScore: 0,
  dailyRank: '',

  size: initialPrefs.size,
  mode: initialPrefs.mode,
  difficulty: initialPrefs.difficulty,
  theme: loadTheme(storage),
  settings: loadSettings(storage),
  puzzle: null,
  digits: new Array(4).fill(0),
  attempts: 0,
  cracked: loadCrackedCount(storage),
  stats: loadStats(storage),
  unlocked: false,
  revealed: false,
  lockedOut: false,
  confirmUnlock: false,
  confirmReveal: false,
  confirmReset: false,
  confirmResetCloud: false,
  hintsUsed: 0,
  digitMarks: new Map(),
  tileMarks: new Map(),
  slotMarks: new Map(),
  suspectedLiars: new Set(),
  testedAttempts: [],
  revealedIndices: new Set(),
  duplicateIndices: new Set(),
  errorTimeoutId: null,

  freeplaySnapshot: null,
};

let dialSlots = [];
let clueRows = [];
let scratchpadDigitButtons = [];
let scratchpadSlotButtons = [];
let shareCopyTimeoutId = null;

// DOM references
const vaultCardEl = document.getElementById('vault-card');
const vaultMainEl = document.getElementById('vault-main');
const padlockEl = document.getElementById('padlock');
const dialsContainerEl = document.getElementById('padlock-dials');
const cluesListEl = document.getElementById('clues-list');
const cluesHintNoteEl = document.getElementById('clues-hint-note');
const attemptsLogEl = document.getElementById('attempts-log');
const attemptsLogListEl = document.getElementById('attempts-log-list');
const lockStatusTextEl = document.getElementById('lock-status-text');
const stakesBadgeEl = document.getElementById('stakes-badge');
const attemptsLabelEl = document.getElementById('attempts-label');
const attemptsCountEl = document.getElementById('attempts-count');
const crackedLabelEl = document.getElementById('cracked-label');
const crackedCountEl = document.getElementById('cracked-count');
const modeStatsLabelEl = document.getElementById('mode-stats-label');
const modeStatsMetricsEl = document.getElementById('mode-stats-metrics');

const viewDailyBtn = document.getElementById('view-daily-btn');
const viewFreeplayBtn = document.getElementById('view-freeplay-btn');
const dailyHeaderEl = document.getElementById('daily-header');
const dailyTitleEl = document.getElementById('daily-title');
const dailyArchiveTagEl = document.getElementById('daily-archive-tag');
const dailyTimerEl = document.getElementById('daily-timer');
const dailySpecialtyStripEl = document.getElementById('daily-specialty-strip');
const dailySpecialtyRuleEl = document.getElementById('daily-specialty-rule');
const dailyRatingBadgeEl = document.getElementById('daily-rating-badge');
const archiveBtn = document.getElementById('archive-btn');
const archiveModalEl = document.getElementById('archive-modal');
const archiveCloseBtn = document.getElementById('archive-close-btn');
const archiveMonthBarEl = document.getElementById('archive-month-bar');
const archiveMonthPrevBtn = document.getElementById('archive-month-prev');
const archiveMonthNextBtn = document.getElementById('archive-month-next');
const archiveMonthLabelEl = document.getElementById('archive-month-label');
const archiveFilterButtons = Array.from(document.querySelectorAll('[data-archive-filter]'));
const archiveListEl = document.getElementById('archive-list');
const dailyBonusWrapEl = document.getElementById('daily-bonus-wrap');
const dailyBonusListEl = document.getElementById('daily-bonus-list');
const revealBonusBtn = document.getElementById('reveal-bonus-btn');
const dailyResultCardEl = document.getElementById('daily-result-card');
const dailyResultScoreEl = document.getElementById('daily-result-score');
const dailyResultMetaEl = document.getElementById('daily-result-meta');
const dailyCountdownEl = document.getElementById('daily-countdown');
const dailyShareBtn = document.getElementById('daily-share-btn');
const dailyFreeplayBtn = document.getElementById('daily-freeplay-btn');

const freeplayControlsEl = document.getElementById('freeplay-controls');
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
const resetMarksBtn = document.getElementById('reset-marks-btn');
const hintBtn = document.getElementById('hint-btn');
const revealBtn = document.getElementById('reveal-btn');
const statsToggleBtn = document.getElementById('stats-toggle-btn');
const statsModalEl = document.getElementById('stats-modal');
const statsCloseBtn = document.getElementById('stats-close-btn');
const statsModalBodyEl = document.getElementById('stats-modal-body');
const rulesToggleBtn = document.getElementById('rules-toggle-btn');
const rulesModalEl = document.getElementById('rules-modal');
const rulesCloseBtn = document.getElementById('rules-close-btn');
const hintBannerEl = document.getElementById('hint-banner');

const themeBtn = document.getElementById('theme-btn');
const themeIconEl = document.getElementById('theme-icon');
const themeLabelEl = document.getElementById('theme-label');

const settingsBtn = document.getElementById('settings-btn');
const settingsModalEl = document.getElementById('settings-modal');
const settingsCloseBtn = document.getElementById('settings-close-btn');
const settingSoundEl = document.getElementById('setting-sound');
const settingTimerEl = document.getElementById('setting-timer');
const settingHideRatingEl = document.getElementById('setting-hide-rating');
const settingHapticsEl = document.getElementById('setting-haptics');
const settingReducedMotionEl = document.getElementById('setting-reduced-motion');
const settingAutoAdvanceEl = document.getElementById('setting-auto-advance');
const saveCodeInputEl = document.getElementById('save-code-input');
const exportSaveBtn = document.getElementById('export-save-btn');
const importSaveBtn = document.getElementById('import-save-btn');
const settingsStatusEl = document.getElementById('settings-status');
const resetCloudBtn = document.getElementById('reset-cloud-btn');
const resetDataBtn = document.getElementById('reset-data-btn');
const cloudSyncSectionEl = document.getElementById('cloud-sync-section');
const cloudSignedOutEl = document.getElementById('cloud-signed-out');
const googleSigninBtnEl = document.getElementById('google-signin-btn');
const cloudSignedInEl = document.getElementById('cloud-signed-in');
const cloudAccountLabelEl = document.getElementById('cloud-account-label');
const cloudSyncStatusEl = document.getElementById('cloud-sync-status');
const cloudSyncNowBtn = document.getElementById('cloud-sync-now-btn');
const cloudSignoutBtn = document.getElementById('cloud-signout-btn');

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

function applySettings() {
  document.documentElement.dataset.reducedMotion = state.settings.reducedMotion
    ? 'true'
    : 'false';
  dailyTimerEl.hidden = !state.settings.showTimer;
  settingSoundEl.checked = !isMuted();
  settingTimerEl.checked = !state.settings.showTimer;
  settingHideRatingEl.checked = state.settings.hideDailyRating;
  settingHapticsEl.checked = state.settings.haptics;
  settingReducedMotionEl.checked = state.settings.reducedMotion;
  settingAutoAdvanceEl.checked = state.settings.autoAdvance;
}

function triggerHaptic(pattern) {
  if (!state.settings.haptics) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported environments
  }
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

function serializeCurrentDailyEntry() {
  const status = state.unlocked
    ? 'solved'
    : state.lockedOut
      ? 'locked_out'
      : 'in_progress';
  return {
    status,
    bonusRevealed: state.bonusRevealed,
    attempts: state.attempts,
    wrongAttempts: state.wrongAttempts,
    testedAttempts: state.testedAttempts.map((e) => ({
      digits: e.digits.slice(),
      feedback: e.feedback,
    })),
    digits: state.digits.slice(),
    elapsedSeconds: state.elapsedSeconds,
    stars: state.dailyData?.stars ?? 0,
    digitMarks: [...state.digitMarks.entries()],
    tileMarks: [...state.tileMarks.entries()],
    slotMarks: [...state.slotMarks.entries()],
    suspectedLiars: [...state.suspectedLiars],
    score: state.dailyScore,
    rank: state.dailyRank,
    isArchive: state.dailyDateKey !== state.todayKey,
  };
}

function persistDailyProgress(shouldSync = true) {
  if (state.view !== 'daily' || !state.dailyDateKey) return;
  state.dailyStore = {
    ...state.dailyStore,
    entries: {
      ...state.dailyStore.entries,
      [state.dailyDateKey]: serializeCurrentDailyEntry(),
    },
  };
  saveDailyStore(storage, state.dailyStore);
  if (shouldSync) sync.schedulePush();
}

function reloadStateFromStorage({ restartFreeplay = false } = {}) {
  const prefs = loadPrefs(storage);
  state.cracked = loadCrackedCount(storage);
  state.stats = loadStats(storage);
  state.dailyStore = loadDailyStore(storage);
  state.settings = loadSettings(storage);

  if (state.view === 'daily' || restartFreeplay) {
    state.size = prefs.size;
    state.mode = prefs.mode;
    state.difficulty = prefs.difficulty;
    state.freeplaySnapshot = null;
  }

  applySettings();
  if (state.view === 'daily') {
    loadDailyRound(state.dailyDateKey);
  } else if (restartFreeplay) {
    startNewPuzzle(state.size, state.mode, state.difficulty);
  } else {
    renderStatus();
    renderControls();
  }
  if (!archiveModalEl.hidden) renderArchiveList();
  if (!statsModalEl.hidden) renderAllTimeStats();
}

function renderCloudSyncSection() {
  const s = sync.getState();
  cloudSyncSectionEl.hidden = !s.configured;
  resetCloudBtn.hidden = !(s.configured && s.user);
  if (!s.configured) return;

  const signedIn = Boolean(s.user);
  cloudSignedOutEl.hidden = signedIn;
  cloudSignedInEl.hidden = !signedIn;
  if (signedIn) {
    cloudAccountLabelEl.textContent = s.user.email || s.user.name || 'Signed in';
    cloudSyncStatusEl.textContent = s.status || 'Synced';
    cloudSyncStatusEl.classList.toggle('is-error', Boolean(s.statusError));
  } else {
    if (s.statusError && s.status) {
      setSettingsStatus(s.status, true);
    }
    if (isSettingsOpen() && googleSigninBtnEl.childElementCount === 0) {
      sync.mountGoogleButton(googleSigninBtnEl);
    }
  }
}

const sync = createSyncManager({
  storage,
  getTodayKey: () => state.todayKey,
  onRemoteApplied: () => reloadStateFromStorage(),
  onStatusChange: () => renderCloudSyncSection(),
});

function saveFreeplaySnapshot() {
  if (!state.puzzle) return;
  state.freeplaySnapshot = {
    size: state.size,
    mode: state.mode,
    difficulty: state.difficulty,
    puzzle: state.puzzle,
    digits: state.digits.slice(),
    attempts: state.attempts,
    unlocked: state.unlocked,
    revealed: state.revealed,
    lockedOut: state.lockedOut,
    confirmUnlock: state.confirmUnlock,
    confirmReveal: state.confirmReveal,
    hintsUsed: state.hintsUsed,
    digitMarks: new Map(state.digitMarks),
    tileMarks: new Map(state.tileMarks),
    slotMarks: new Map(state.slotMarks),
    suspectedLiars: new Set(state.suspectedLiars),
    testedAttempts: state.testedAttempts.map((e) => ({
      digits: e.digits.slice(),
      feedback: e.feedback,
    })),
    revealedIndices: new Set(state.revealedIndices),
    hintText: hintBannerEl.hidden ? '' : hintBannerEl.textContent,
  };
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
  triggerHaptic(8);
  syncDials(index);
  persistDailyProgress();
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

    const prevSpan = document.createElement('span');
    prevSpan.className = 'dial-peek dial-peek-top';
    prevSpan.setAttribute('aria-hidden', 'true');

    const currSpan = document.createElement('span');
    currSpan.className = 'dial-current';

    const nextSpan = document.createElement('span');
    nextSpan.className = 'dial-peek dial-peek-bottom';
    nextSpan.setAttribute('aria-hidden', 'true');

    drum.append(prevSpan, currSpan, nextSpan);

    drum.addEventListener('animationend', () => {
      drum.classList.remove('is-rolling');
    });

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
        const digit = Number(e.key);
        if (state.digits[i] !== digit) {
          setDigit(i, digit);
        } else if (state.duplicateIndices.size > 0) {
          clearPendingConfirmations();
          state.duplicateIndices.clear();
          syncDials();
        }
        if (state.settings.autoAdvance) {
          let nextIdx = i + 1;
          while (nextIdx < state.size && isDialLocked(nextIdx)) {
            nextIdx++;
          }
          if (nextIdx < state.size) {
            dialSlots[nextIdx]?.drum.focus();
          }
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
    dialSlots.push({ upBtn, drum, prevSpan, currSpan, nextSpan, downBtn });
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
    const { upBtn, drum, prevSpan, currSpan, nextSpan, downBtn } = dialSlots[i];

    prevSpan.textContent = String((val + 1) % 10);
    currSpan.textContent = String(val);
    nextSpan.textContent = String((val + 9) % 10);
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

function hasAnyMarks() {
  return (
    state.digitMarks.size > 0 ||
    state.tileMarks.size > 0 ||
    state.slotMarks.size > 0 ||
    state.suspectedLiars.size > 0
  );
}

function syncResetMarksButtons() {
  const disabled = !hasAnyMarks();
  clearNotesBtn.disabled = disabled;
  resetMarksBtn.disabled = disabled;
}

function clearAllMarks() {
  clearPendingConfirmations();
  if (!hasAnyMarks()) return;
  state.digitMarks.clear();
  state.tileMarks.clear();
  state.slotMarks.clear();
  state.suspectedLiars.clear();
  triggerHaptic(8);
  syncClues();
  syncScratchpad();
  persistDailyProgress();
}

function clearTileMarksForDigit(digit) {
  for (const row of clueRows) {
    for (const tile of row.tiles) {
      if (tile.digit === digit) {
        state.tileMarks.delete(`${row.index}-${tile.pos}`);
      }
    }
  }
}

function resolveDuplicateTileMark(rowIndex, positions, pos, tileMarks = state.tileMarks) {
  const key = `${rowIndex}-${pos}`;
  if (tileMarks.has(key)) {
    const val = tileMarks.get(key);
    return val === 'neutral' ? null : val;
  }
  const hasExplicitIn = positions.some((p) => tileMarks.get(`${rowIndex}-${p}`) === 'in');
  if (hasExplicitIn) return null;
  const fallbackPrimary =
    positions.find((p) => !tileMarks.has(`${rowIndex}-${p}`)) ?? positions[0];
  return pos === fallbackPrimary ? 'in' : null;
}

function getVisiblePositionsForDigit(row, digit, roundOver) {
  const out = [];
  for (const tile of row.tiles) {
    if (tile.digit === digit && (!tile.isRedactedSlot || roundOver)) {
      out.push(tile.pos);
    }
  }
  return out;
}

function toggleDigitMark(digit, rowIndex = null, pos = null) {
  clearPendingConfirmations();
  const row = rowIndex !== null ? clueRows.find((r) => r.index === rowIndex) : null;
  const positions = row && pos !== null ? getVisiblePositionsForDigit(row, digit, isRoundOver()) : [];

  if (rowIndex === null || pos === null) {
    cycleMark(state.digitMarks, digit);
    clearTileMarksForDigit(digit);
  } else if (positions.length < 2) {
    cycleMark(state.digitMarks, digit);
    if (!state.digitMarks.has(digit) || state.digitMarks.get(digit) === 'out') {
      clearTileMarksForDigit(digit);
    }
  } else {
    const currGlobal = state.digitMarks.get(digit);
    if (!currGlobal) {
      state.digitMarks.set(digit, 'out');
      clearTileMarksForDigit(digit);
    } else if (currGlobal === 'out') {
      state.digitMarks.set(digit, 'in');
      clearTileMarksForDigit(digit);
      state.tileMarks.set(`${rowIndex}-${pos}`, 'in');
    } else {
      const eff = new Map(
        positions.map((p) => [p, resolveDuplicateTileMark(rowIndex, positions, p)])
      );
      const thisMark = eff.get(pos);
      const otherInCount = positions.filter((p) => p !== pos && eff.get(p) === 'in').length;
      if (thisMark === 'in' && otherInCount === 0) {
        state.digitMarks.delete(digit);
        clearTileMarksForDigit(digit);
      } else {
        for (const p of positions) {
          if (p !== pos && eff.get(p) === 'in') {
            state.tileMarks.set(`${rowIndex}-${p}`, 'in');
          }
        }
        const nextLocal =
          thisMark === null ? 'out' : thisMark === 'out' ? 'in' : 'neutral';
        state.tileMarks.set(`${rowIndex}-${pos}`, nextLocal);
      }
    }
  }

  syncClues();
  syncScratchpad();
  persistDailyProgress();
}

function toggleSlotMark(slotIndex, digit) {
  clearPendingConfirmations();
  cycleMark(state.slotMarks, `${slotIndex}-${digit}`);
  syncScratchpad();
  persistDailyProgress();
}

function createClueRowElement(clue, idx, isBonus = false) {
  const li = document.createElement('li');
  li.className = 'clue-row';

  const digitsWrap = document.createElement('div');
  digitsWrap.className = 'clue-digits';

  const tiles = [];
  const redactedSet = new Set(getRedactedIndices(clue));
  for (let pos = 0; pos < clue.digits.length; pos++) {
    const digit = clue.digits[pos];
    const isRedactedSlot = redactedSet.has(pos);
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
      btn.addEventListener('click', () => toggleDigitMark(digit, idx, pos));
    }

    digitsWrap.appendChild(btn);
    tiles.push({ btn, digit, pos, isRedactedSlot });
  }

  const feedbackEl = document.createElement('span');
  feedbackEl.className = 'clue-feedback';
  feedbackEl.textContent = formatClueFeedback(clue);

  let liarBtn = null;
  if (isBonus) {
    const badge = document.createElement('span');
    badge.className = 'clue-verified-badge';
    badge.textContent = 'Verified';
    li.append(digitsWrap, feedbackEl, badge);
  } else if (state.puzzle.hasLiar) {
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
      persistDailyProgress();
    });
    li.append(digitsWrap, feedbackEl, liarBtn);
  } else {
    li.append(digitsWrap, feedbackEl);
  }

  return { li, tiles, feedbackEl, liarBtn, clue, index: idx, isBonus };
}

function buildClues() {
  cluesListEl.innerHTML = '';
  dailyBonusListEl.innerHTML = '';
  clueRows = [];

  for (let idx = 0; idx < state.puzzle.clues.length; idx++) {
    const row = createClueRowElement(state.puzzle.clues[idx], idx, false);
    cluesListEl.appendChild(row.li);
    clueRows.push(row);
  }

  if (state.view === 'daily' && state.dailyData) {
    for (let b = 0; b < state.bonusRevealed; b++) {
      const bonusClue = state.dailyData.bonusClues[b];
      if (!bonusClue) continue;
      const row = createClueRowElement(bonusClue, -1 - b, true);
      dailyBonusListEl.appendChild(row.li);
      clueRows.push(row);
    }
  }

  if (state.view === 'daily') {
    cluesHintNoteEl.textContent = state.puzzle.hasLiar
      ? 'Tap clue digits to mark or flag Liar?'
      : 'Tap clue digits to mark (out / in)';
  } else {
    const repeatLabel = state.puzzle.allowRepeats ? 'Repeats allowed' : 'Unique digits';
    cluesHintNoteEl.textContent = state.puzzle.hasLiar
      ? `${repeatLabel} · 1 lying clue · Tap digits to mark or flag Liar?`
      : `${repeatLabel} · Tap clue digits to mark (out / in)`;
  }

  syncClues();
}

function syncClues() {
  const roundOver = isRoundOver();

  for (const row of clueRows) {
    const { li, tiles, feedbackEl, liarBtn, clue, index, isBonus } = row;
    const isActualLiar = !isBonus && roundOver && clue.isLiar;
    const isSuspected = !isBonus && !roundOver && state.suspectedLiars.has(index);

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

    const posByDigit = new Map();
    for (const tile of tiles) {
      if (tile.isRedactedSlot && !roundOver) continue;
      let list = posByDigit.get(tile.digit);
      if (!list) {
        list = [];
        posByDigit.set(tile.digit, list);
      }
      list.push(tile.pos);
    }

    for (const tile of tiles) {
      const { btn, digit, pos, isRedactedSlot } = tile;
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
      const rawMark = state.digitMarks.get(digit);
      const positions = posByDigit.get(digit) ?? [];
      const tileMark =
        rawMark === 'out'
          ? 'out'
          : rawMark === 'in'
            ? positions.length >= 2
              ? resolveDuplicateTileMark(index, positions, pos)
              : 'in'
            : null;
      applyMarkToButton(btn, tileMark, `Digit ${digit}`);
    }
  }

  syncResetMarksButtons();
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

  syncResetMarksButtons();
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
  if (state.view === 'daily') {
    attemptsLabelEl.textContent = 'Attempts';
    attemptsCountEl.textContent = `${state.attempts} / ${MAX_DAILY_ATTEMPTS}`;
    crackedLabelEl.textContent = 'Daily streak';
    crackedCountEl.textContent = String(state.dailyStore.streak);
  } else {
    attemptsLabelEl.textContent = 'Attempts';
    attemptsCountEl.textContent = String(state.attempts);
    crackedLabelEl.textContent = 'Cracked';
    crackedCountEl.textContent = String(state.cracked);
  }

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

  const showOneShotBadge =
    state.view === 'freeplay' && Boolean(state.puzzle?.oneShot);
  stakesBadgeEl.hidden = !showOneShotBadge;
}

function updateShackleGeometry(size) {
  padlockEl.dataset.digits = String(size);
}

function formatLabel(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatCountdownToMidnight() {
  const diffSec = getSecondsUntilPacificMidnight();
  const hrs = String(Math.floor(diffSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
  const secs = String(diffSec % 60).padStart(2, '0');
  return `Next vault in ${hrs}:${mins}:${secs} (PT)`;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMonthLabel(ym) {
  const [y, m] = ym.split('-');
  return `${MONTH_NAMES[Number(m) - 1] ?? m} ${y}`;
}

function getArchiveMonths(dates) {
  const seen = new Set();
  const months = [];
  for (const d of dates) {
    const ym = d.slice(0, 7);
    if (!seen.has(ym)) {
      seen.add(ym);
      months.push(ym);
    }
  }
  return months;
}

function renderArchiveList() {
  const archiveKeys = getAvailableArchiveKeys();
  archiveBtn.textContent = `Archive (${archiveKeys.length})`;

  const dates = [state.todayKey, ...archiveKeys];
  const months = getArchiveMonths(dates);
  if (!state.archiveMonth || !months.includes(state.archiveMonth)) {
    const preferred = state.dailyDateKey.slice(0, 7);
    state.archiveMonth = months.includes(preferred) ? preferred : months[0];
  }

  const monthIdx = months.indexOf(state.archiveMonth);
  archiveMonthBarEl.hidden = months.length <= 1;
  archiveMonthLabelEl.textContent = formatMonthLabel(state.archiveMonth);
  archiveMonthPrevBtn.disabled = monthIdx >= months.length - 1;
  archiveMonthNextBtn.disabled = monthIdx <= 0;

  for (const btn of archiveFilterButtons) {
    const active = btn.dataset.archiveFilter === state.archiveFilter;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  const filtered = dates.filter((dateKey) => {
    if (!dateKey.startsWith(state.archiveMonth)) return false;
    const saved = state.dailyStore.entries[dateKey];
    if (state.archiveFilter === 'unplayed') return !saved || saved.status === 'in_progress';
    if (state.archiveFilter === 'solved') return saved?.status === 'solved';
    return true;
  });

  archiveListEl.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'archive-empty';
    empty.textContent = 'No matching vaults for this month.';
    archiveListEl.appendChild(empty);
    return;
  }

  for (const dateKey of filtered) {
    const num = getVaultNumber(dateKey);
    const sched = getScheduleForDate(dateKey);
    const saved = state.dailyStore.entries[dateKey];
    const isToday = dateKey === state.todayKey;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'archive-item';
    btn.classList.toggle('is-selected', dateKey === state.dailyDateKey);

    const title = document.createElement('span');
    title.className = 'archive-item-title';
    title.textContent = `#${num} · ${sched.day}${isToday ? ' (Today)' : ` · ${dateKey.slice(5)}`}`;

    const status = document.createElement('span');
    status.className = 'archive-item-status';
    if (saved?.status === 'solved') {
      const starPart = saved.stars ? ` · ${formatStars(saved.stars)}` : '';
      status.textContent = `Solved · ${saved.score}${starPart}`;
      status.classList.add('is-solved');
    } else if (saved?.status === 'locked_out') {
      const starPart = saved.stars ? ` · ${formatStars(saved.stars)}` : '';
      status.textContent = `Lockdown${starPart}`;
      status.classList.add('is-locked-out');
    } else if (saved?.status === 'in_progress') {
      status.textContent = `In progress · ${sched.title}`;
    } else {
      status.textContent = sched.title;
    }

    btn.append(title, status);
    btn.addEventListener('click', () => {
      closeArchiveModal({ restoreFocus: false });
      loadDailyRound(dateKey);
    });
    archiveListEl.appendChild(btn);
  }
}

function appendStatsSection(parent, heading, content) {
  const h3 = document.createElement('h3');
  h3.textContent = heading;
  parent.append(h3, content);
}

function makeStatsTile(value, label) {
  const tile = document.createElement('div');
  tile.className = 'stats-tile';
  const valEl = document.createElement('span');
  valEl.className = 'stats-tile-value';
  valEl.textContent = String(value);
  const labelEl = document.createElement('span');
  labelEl.className = 'stats-tile-label';
  labelEl.textContent = label;
  tile.append(valEl, labelEl);
  return tile;
}

function makeStatsListRow(name, meta) {
  const row = document.createElement('div');
  row.className = 'stats-list-row';
  const nameEl = document.createElement('span');
  nameEl.className = 'stats-list-name';
  nameEl.textContent = name;
  const metaEl = document.createElement('span');
  metaEl.className = 'stats-list-meta';
  metaEl.textContent = meta;
  row.append(nameEl, metaEl);
  return row;
}

function renderAllTimeStats() {
  const summary = summarizeAllTimeStats(
    state.dailyStore,
    state.stats,
    state.cracked,
    getScheduleForDate
  );
  const { daily, freeplay } = summary;
  statsModalBodyEl.innerHTML = '';

  const dailyGrid = document.createElement('div');
  dailyGrid.className = 'stats-grid';
  dailyGrid.append(
    makeStatsTile(daily.solved, 'Solved'),
    makeStatsTile(daily.winRate !== null ? `${daily.winRate}%` : '—', 'Win rate'),
    makeStatsTile(`${daily.streak} / ${daily.maxStreak}`, 'Streak / Max'),
    makeStatsTile(daily.bestScore > 0 ? daily.bestScore : '—', 'Best score'),
    makeStatsTile(daily.avgScore !== null ? daily.avgScore : '—', 'Avg score'),
    makeStatsTile(daily.perfect, '1,000 pts')
  );
  appendStatsSection(statsModalBodyEl, 'Daily Vault', dailyGrid);

  if (daily.bySpecialty.length > 0) {
    const specList = document.createElement('div');
    specList.className = 'stats-list';
    for (const s of daily.bySpecialty) {
      const total = s.solved + s.lockedOut;
      const bestPart = s.bestScore > 0 ? ` · Best ${s.bestScore}` : '';
      specList.appendChild(makeStatsListRow(s.title, `${s.solved}/${total}${bestPart}`));
    }
    appendStatsSection(statsModalBodyEl, 'Daily by Specialty', specList);
  }

  const fpFrag = document.createDocumentFragment();
  const fpGrid = document.createElement('div');
  fpGrid.className = 'stats-grid';
  fpGrid.append(
    makeStatsTile(freeplay.totalCracked, 'Total cracked'),
    makeStatsTile(freeplay.modes.length, 'Modes cleared'),
    makeStatsTile(
      daily.avgAttempts !== null ? daily.avgAttempts : '—',
      'Daily avg tries'
    )
  );
  fpFrag.appendChild(fpGrid);

  if (freeplay.modes.length > 0) {
    const modeList = document.createElement('div');
    modeList.className = 'stats-list';
    for (const m of freeplay.modes) {
      const label =
        m.mode === 'ultimate'
          ? `${m.size}D Ultimate`
          : `${m.size}D ${formatLabel(m.mode)} · ${formatLabel(m.difficulty)}`;
      const bestPart = m.bestAttempts !== null ? ` · Best ${m.bestAttempts}` : '';
      const streakPart = m.streak > 0 ? ` · Streak ${m.streak}` : '';
      modeList.appendChild(makeStatsListRow(label, `${m.cracked} cracked${bestPart}${streakPart}`));
    }
    fpFrag.appendChild(modeList);
  } else {
    const empty = document.createElement('p');
    empty.className = 'stats-empty';
    empty.textContent = 'No Freeplay codes cracked yet.';
    fpFrag.appendChild(empty);
  }
  appendStatsSection(statsModalBodyEl, 'Freeplay & Breakdown', fpFrag);
}

function renderModeStats() {
  if (state.view === 'daily') {
    const best = state.dailyStore.bestScore > 0 ? String(state.dailyStore.bestScore) : '—';
    modeStatsLabelEl.textContent = 'Daily Vault';
    modeStatsMetricsEl.textContent =
      `Solved: ${state.dailyStore.totalSolved} · Best score: ${best} · Max streak: ${state.dailyStore.maxStreak}`;
    return;
  }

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
  const isDaily = state.view === 'daily';

  viewDailyBtn.classList.toggle('is-active', isDaily);
  viewDailyBtn.setAttribute('aria-pressed', String(isDaily));
  viewFreeplayBtn.classList.toggle('is-active', !isDaily);
  viewFreeplayBtn.setAttribute('aria-pressed', String(!isDaily));

  dailyHeaderEl.hidden = !isDaily;
  dailySpecialtyStripEl.hidden = !isDaily;
  dailyBonusWrapEl.hidden = !isDaily;
  freeplayControlsEl.hidden = isDaily;
  newCodeBtn.hidden = isDaily;
  hintBtn.hidden = isDaily;
  revealBtn.hidden = isDaily;

  if (!isDaily) {
    closeArchiveModal({ restoreFocus: false });
  }

  const effectiveDiff = isDaily
    ? state.dailyData?.schedule.difficulty ?? 'hard'
    : getEffectiveDifficulty(state.mode, state.difficulty);
  const activeMode = isDaily
    ? state.dailyData?.schedule.mode ?? 'classic'
    : state.mode;
  const isNightmareStakes = isDaily
    ? Boolean(state.puzzle?.hasLiar)
    : isOneShotMode(effectiveDiff, activeMode);

  vaultCardEl.dataset.stakes = isNightmareStakes ? 'nightmare' : 'standard';
  vaultMainEl.classList.toggle('is-four-digit', state.size === 4);
  updateShackleGeometry(state.size);

  const finished = isRoundOver();

  if (isDaily && state.dailyData) {
    const { vaultNumber, schedule, rule, stars } = state.dailyData;
    const isArchive = state.dailyDateKey !== state.todayKey;
    dailyTitleEl.textContent = `Daily #${vaultNumber} · ${schedule.day} · ${schedule.title}`;
    dailyArchiveTagEl.hidden = !isArchive;
    dailyTimerEl.textContent = formatElapsed(state.elapsedSeconds);
    dailyTimerEl.hidden = !state.settings.showTimer;

    dailySpecialtyRuleEl.textContent = rule?.summary ?? schedule.shortRule;
    const ratingHidden = state.settings.hideDailyRating && !finished;
    dailyRatingBadgeEl.textContent = ratingHidden ? 'Rating hidden' : formatStars(stars);
    dailyRatingBadgeEl.classList.toggle('is-hidden-rating', ratingHidden);
    dailyRatingBadgeEl.setAttribute(
      'aria-label',
      ratingHidden ? 'Security rating hidden' : `Security rating ${stars} of 5 stars`
    );
    dailyRatingBadgeEl.title = ratingHidden
      ? 'Hidden via Settings until round ends'
      : `Security rating: ${stars} / 5`;

    renderArchiveList();

    if (state.bonusRevealed >= BONUS_CLUE_COSTS.length || finished) {
      revealBonusBtn.disabled = true;
      revealBonusBtn.textContent =
        state.bonusRevealed >= BONUS_CLUE_COSTS.length
          ? 'All 4 bonus clues revealed'
          : `Bonus clues (${state.bonusRevealed}/4 used)`;
    } else {
      const nextNum = state.bonusRevealed + 1;
      const nextCost = BONUS_CLUE_COSTS[state.bonusRevealed];
      revealBonusBtn.disabled = false;
      revealBonusBtn.textContent = `Reveal bonus clue (+${nextNum}/4 · -${nextCost} pts)`;
    }

    dailyResultCardEl.hidden = !finished;
    if (finished) {
      const tryLabel = `${state.attempts} ${state.attempts === 1 ? 'try' : 'tries'}`;
      dailyResultScoreEl.textContent = `${state.dailyScore} / 1000`;
      const metaParts = [state.dailyRank, formatStars(stars), tryLabel];
      if (state.settings.showTimer) {
        metaParts.push(formatElapsed(state.elapsedSeconds));
      }
      dailyResultMetaEl.textContent = metaParts.join(' · ');
      dailyCountdownEl.textContent = formatCountdownToMidnight();
    }
  } else {
    dailyResultCardEl.hidden = true;
  }

  const isUltimate = state.mode === 'ultimate';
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
    const isSelected = diff === getEffectiveDifficulty(state.mode, state.difficulty);
    btn.disabled = isUltimate && diff !== 'nightmare';
    btn.classList.toggle('is-active', isSelected);
    btn.setAttribute('aria-pressed', String(isSelected));
  }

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

  if (!isDaily) {
    const fpDiff = getEffectiveDifficulty(state.mode, state.difficulty);
    const maxHints = getMaxHints(fpDiff, state.mode);
    const hintsRemaining = Math.max(0, maxHints - state.hintsUsed);
    if (maxHints === 0) {
      hintBtn.textContent = isNightmareStakes
        ? 'No hints (1 shot)'
        : `No hints (${formatLabel(fpDiff)})`;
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
  }

  renderModeStats();
}

function resetPadlockVisualState() {
  padlockEl.classList.remove(
    'is-unlocked',
    'is-revealed',
    'is-locked-out',
    'is-error',
    'is-shaking'
  );
}

function loadDailyRound(dateKey = state.dailyDateKey) {
  if (state.errorTimeoutId) {
    clearTimeout(state.errorTimeoutId);
    state.errorTimeoutId = null;
  }

  state.view = 'daily';
  state.dailyDateKey = dateKey;
  state.dailyData = getCachedDailyPuzzle(dateKey);
  state.puzzle = state.dailyData.puzzle;
  state.size = 4;

  const saved = state.dailyStore.entries[dateKey];
  state.bonusRevealed = Number.isFinite(saved?.bonusRevealed) ? saved.bonusRevealed : 0;
  state.attempts = Number.isFinite(saved?.attempts) ? saved.attempts : 0;
  state.wrongAttempts = Number.isFinite(saved?.wrongAttempts) ? saved.wrongAttempts : 0;
  state.elapsedSeconds = Number.isFinite(saved?.elapsedSeconds) ? saved.elapsedSeconds : 0;
  state.unlocked = saved?.status === 'solved';
  state.lockedOut = saved?.status === 'locked_out';
  state.revealed = false;
  state.confirmUnlock = false;
  state.confirmReveal = false;
  state.hintsUsed = 0;
  state.dailyScore = Number.isFinite(saved?.score) ? saved.score : 0;
  state.dailyRank = typeof saved?.rank === 'string' ? saved.rank : '';

  state.digits =
    Array.isArray(saved?.digits) && saved.digits.length === 4
      ? saved.digits.slice()
      : new Array(4).fill(0);
  state.testedAttempts = Array.isArray(saved?.testedAttempts)
    ? saved.testedAttempts.map((e) => ({
        digits: e.digits.slice(),
        feedback: e.feedback,
      }))
    : [];
  state.digitMarks = new Map(
    (Array.isArray(saved?.digitMarks) ? saved.digitMarks : []).map(([k, v]) => [
      k,
      v === 'in2' ? 'in' : v,
    ])
  );
  state.tileMarks = new Map(Array.isArray(saved?.tileMarks) ? saved.tileMarks : []);
  state.slotMarks = new Map(Array.isArray(saved?.slotMarks) ? saved.slotMarks : []);
  state.suspectedLiars = new Set(Array.isArray(saved?.suspectedLiars) ? saved.suspectedLiars : []);
  state.revealedIndices = new Set();
  state.duplicateIndices = new Set();

  resetPadlockVisualState();
  if (state.unlocked) {
    padlockEl.classList.add('is-unlocked');
    hintBannerEl.hidden = true;
    hintBannerEl.textContent = '';
  } else if (state.lockedOut) {
    padlockEl.classList.add('is-locked-out');
    hintBannerEl.hidden = false;
    hintBannerEl.textContent = `Vault Lockdown — secret was ${state.puzzle.secret.join('')}.`;
  } else {
    hintBannerEl.hidden = true;
    hintBannerEl.textContent = '';
  }

  syncDials();
  buildClues();
  syncScratchpad();
  renderAttemptsLog();
  renderStatus();
  renderControls();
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

  const prefsChanged =
    state.size !== size || state.mode !== mode || state.difficulty !== difficulty;
  state.view = 'freeplay';
  state.size = size;
  state.mode = mode;
  state.difficulty = difficulty;
  savePrefs(storage, size, mode, difficulty);
  if (prefsChanged) sync.schedulePush();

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
  state.tileMarks.clear();
  state.slotMarks.clear();
  state.suspectedLiars.clear();
  state.testedAttempts = [];
  state.revealedIndices.clear();
  state.duplicateIndices.clear();

  resetPadlockVisualState();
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

function switchToFreeplay() {
  if (state.view === 'freeplay') return;
  persistDailyProgress();
  if (state.freeplaySnapshot) {
    const snap = state.freeplaySnapshot;
    state.view = 'freeplay';
    state.size = snap.size;
    state.mode = snap.mode;
    state.difficulty = snap.difficulty;
    state.puzzle = snap.puzzle;
    state.digits = snap.digits.slice();
    state.attempts = snap.attempts;
    state.unlocked = snap.unlocked;
    state.revealed = snap.revealed;
    state.lockedOut = snap.lockedOut;
    state.confirmUnlock = false;
    state.confirmReveal = false;
    state.hintsUsed = snap.hintsUsed;
    state.digitMarks = new Map(snap.digitMarks);
    state.tileMarks = new Map(snap.tileMarks ?? []);
    state.slotMarks = new Map(snap.slotMarks);
    state.suspectedLiars = new Set(snap.suspectedLiars);
    state.testedAttempts = snap.testedAttempts.map((e) => ({
      digits: e.digits.slice(),
      feedback: e.feedback,
    }));
    state.revealedIndices = new Set(snap.revealedIndices);
    state.duplicateIndices = new Set();

    resetPadlockVisualState();
    if (state.unlocked) padlockEl.classList.add('is-unlocked');
    if (state.revealed) padlockEl.classList.add('is-revealed');
    if (state.lockedOut) padlockEl.classList.add('is-locked-out');
    hintBannerEl.hidden = !snap.hintText;
    hintBannerEl.textContent = snap.hintText;

    syncDials();
    buildClues();
    syncScratchpad();
    renderAttemptsLog();
    renderStatus();
    renderControls();
    return;
  }
  startNewPuzzle(state.size, state.mode, state.difficulty);
}

function switchToDaily() {
  if (state.view === 'daily') return;
  saveFreeplaySnapshot();
  loadDailyRound(state.dailyDateKey);
}

function triggerTransientFeedback(statusCode) {
  playError();
  triggerHaptic([18, 35, 18]);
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

function handleDailyUnlock() {
  const step = evaluateDailyUnlockStep(
    {
      status: isRoundOver() ? 'solved' : 'in_progress',
      digits: state.digits,
      testedAttempts: state.testedAttempts,
      attempts: state.attempts,
    },
    state.dailyData,
    MAX_DAILY_ATTEMPTS
  );

  if (step.action === 'noop') return;
  if (step.action === 'duplicate') {
    state.duplicateIndices = step.duplicateIndices;
    syncDials();
    triggerTransientFeedback('duplicate');
    return;
  }
  if (step.action === 'repeat') {
    triggerTransientFeedback('repeat');
    return;
  }

  state.attempts += 1;

  if (step.action === 'win') {
    state.unlocked = true;
    const scored = computeDailyScore({
      solved: true,
      bonusRevealed: state.bonusRevealed,
      wrongAttempts: state.wrongAttempts,
    });
    state.dailyScore = scored.score;
    state.dailyRank = scored.rank;
    state.dailyStore = recordDailyCompletion(
      state.dailyStore,
      state.dailyDateKey,
      state.todayKey,
      serializeCurrentDailyEntry()
    );
    saveDailyStore(storage, state.dailyStore);
    sync.schedulePush({ immediate: true });

    if (state.errorTimeoutId) {
      clearTimeout(state.errorTimeoutId);
      state.errorTimeoutId = null;
    }

    state.duplicateIndices.clear();
    padlockEl.classList.remove('is-error', 'is-shaking');
    padlockEl.classList.add('is-unlocked');
    playUnlock();
    triggerHaptic([16, 40, 24]);

    syncDials();
    syncClues();
    renderStatus();
    renderControls();
    return;
  }

  state.wrongAttempts += 1;
  state.testedAttempts.unshift({
    digits: state.digits.slice(),
    feedback: 'Wrong',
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
    state.dailyScore = 0;
    state.dailyRank = 'Locked Out';
    state.dailyStore = recordDailyCompletion(
      state.dailyStore,
      state.dailyDateKey,
      state.todayKey,
      serializeCurrentDailyEntry()
    );
    saveDailyStore(storage, state.dailyStore);
    sync.schedulePush({ immediate: true });

    padlockEl.classList.remove('is-error', 'is-shaking');
    void padlockEl.offsetWidth;
    padlockEl.classList.add('is-locked-out', 'is-shaking');
    playError();
    triggerHaptic([30, 50, 30]);

    hintBannerEl.hidden = false;
    hintBannerEl.textContent = `Vault Lockdown — secret was ${state.puzzle.secret.join('')}.`;

    syncDials();
    syncClues();
    renderStatus();
    renderControls();
    return;
  }

  persistDailyProgress();
  triggerTransientFeedback('error');
}

function handleUnlock() {
  if (state.view === 'daily') {
    handleDailyUnlock();
    return;
  }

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
    sync.schedulePush({ immediate: true });

    if (state.errorTimeoutId) {
      clearTimeout(state.errorTimeoutId);
      state.errorTimeoutId = null;
    }

    state.duplicateIndices.clear();
    padlockEl.classList.remove('is-error', 'is-shaking');
    padlockEl.classList.add('is-unlocked');
    playUnlock();
    triggerHaptic([16, 40, 24]);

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
    sync.schedulePush({ immediate: true });

    padlockEl.classList.remove('is-error', 'is-shaking');
    void padlockEl.offsetWidth;
    padlockEl.classList.add('is-locked-out', 'is-shaking');
    playError();
    triggerHaptic([30, 50, 30]);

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

function handleRevealBonusClue() {
  if (
    state.view !== 'daily' ||
    isRoundOver() ||
    !state.dailyData ||
    state.bonusRevealed >= BONUS_CLUE_COSTS.length
  ) {
    return;
  }

  const nextClue = state.dailyData.bonusClues[state.bonusRevealed];
  if (!nextClue) return;

  const row = createClueRowElement(nextClue, -1 - state.bonusRevealed, true);
  dailyBonusListEl.appendChild(row.li);
  clueRows.push(row);
  state.bonusRevealed += 1;

  playTick();
  triggerHaptic(10);
  syncClues();
  renderControls();
  persistDailyProgress();
}

function handleHint() {
  if (state.view !== 'freeplay') return;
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
  triggerHaptic(10);

  hintBannerEl.hidden = false;
  hintBannerEl.textContent = `Hint ${state.hintsUsed}/${maxHints}: Digit ${hint.index + 1} is ${hint.digit} (locked).`;

  syncDials(hint.index);
  renderControls();
}

function handleReveal() {
  if (state.view !== 'freeplay' || isRoundOver()) return;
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
  sync.schedulePush({ immediate: true });

  padlockEl.classList.remove('is-error', 'is-shaking');
  padlockEl.classList.add('is-revealed');

  hintBannerEl.hidden = false;
  hintBannerEl.textContent = `Code revealed: ${state.puzzle.secret.join('')} — click "New code" to try another.`;

  syncDials();
  syncClues();
  renderStatus();
  renderControls();
}

function setScratchpadOpen(open) {
  scratchpadDrawerEl.hidden = !open;
  scratchpadBtn.classList.toggle('is-active', open);
  scratchpadBtn.setAttribute('aria-expanded', String(open));
}

function isAnyOverlayOpen() {
  return !rulesModalEl.hidden || !archiveModalEl.hidden || !statsModalEl.hidden;
}

function closeAllOverlays() {
  closeRulesModal({ restoreFocus: false });
  closeArchiveModal({ restoreFocus: false });
  closeStatsModal({ restoreFocus: false });
}

function openOverlay(modalEl, triggerBtn, closeBtn, onOpen) {
  clearPendingConfirmations();
  closeAllOverlays();
  if (onOpen) onOpen();
  modalEl.hidden = false;
  document.body.classList.add('is-modal-open');
  triggerBtn.classList.add('is-active');
  triggerBtn.setAttribute('aria-expanded', 'true');
  closeBtn.focus();
}

function closeOverlay(modalEl, triggerBtn, { restoreFocus = true } = {}) {
  if (modalEl.hidden) return;
  modalEl.hidden = true;
  document.body.classList.toggle('is-modal-open', isAnyOverlayOpen());
  triggerBtn.classList.remove('is-active');
  triggerBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus) {
    triggerBtn.focus();
  }
}

function openRulesModal() {
  openOverlay(rulesModalEl, rulesToggleBtn, rulesCloseBtn);
}

function closeRulesModal(opts) {
  closeOverlay(rulesModalEl, rulesToggleBtn, opts);
}

function openArchiveModal() {
  openOverlay(archiveModalEl, archiveBtn, archiveCloseBtn, () => {
    const preferred = state.dailyDateKey.slice(0, 7);
    state.archiveMonth = preferred;
    renderArchiveList();
  });
}

function closeArchiveModal(opts) {
  closeOverlay(archiveModalEl, archiveBtn, opts);
}

function openStatsModal() {
  openOverlay(statsModalEl, statsToggleBtn, statsCloseBtn, renderAllTimeStats);
}

function closeStatsModal(opts) {
  closeOverlay(statsModalEl, statsToggleBtn, opts);
}

function isSettingsOpen() {
  return settingsModalEl.open || settingsModalEl.hasAttribute('open');
}

function setSettingsStatus(message, isError = false) {
  settingsStatusEl.hidden = !message;
  settingsStatusEl.textContent = message;
  settingsStatusEl.classList.toggle('is-error', isError);
}

function openSettingsModal() {
  clearPendingConfirmations();
  state.confirmReset = false;
  state.confirmResetCloud = false;
  resetDataBtn.textContent = 'Reset local';
  resetDataBtn.classList.remove('is-confirm');
  resetCloudBtn.textContent = 'Reset cloud';
  resetCloudBtn.classList.remove('is-confirm');
  googleSigninBtnEl.innerHTML = '';
  setSettingsStatus('');
  applySettings();
  if (typeof settingsModalEl.showModal === 'function') {
    settingsModalEl.showModal();
  } else {
    settingsModalEl.setAttribute('open', '');
  }
  renderCloudSyncSection();
}

function closeSettingsModal() {
  state.confirmReset = false;
  state.confirmResetCloud = false;
  if (typeof settingsModalEl.close === 'function' && settingsModalEl.open) {
    settingsModalEl.close();
  } else {
    settingsModalEl.removeAttribute('open');
  }
}

// Wire listeners
viewDailyBtn.addEventListener('click', switchToDaily);
viewFreeplayBtn.addEventListener('click', switchToFreeplay);
dailyFreeplayBtn.addEventListener('click', switchToFreeplay);

archiveBtn.addEventListener('click', () => {
  if (archiveModalEl.hidden) {
    openArchiveModal();
  } else {
    closeArchiveModal();
  }
});
archiveCloseBtn.addEventListener('click', () => closeArchiveModal());
archiveModalEl.addEventListener('click', (e) => {
  if (e.target === archiveModalEl) closeArchiveModal();
});
archiveMonthPrevBtn.addEventListener('click', () => {
  const months = getArchiveMonths([state.todayKey, ...getAvailableArchiveKeys()]);
  const idx = months.indexOf(state.archiveMonth);
  if (idx !== -1 && idx < months.length - 1) {
    state.archiveMonth = months[idx + 1];
    renderArchiveList();
  }
});
archiveMonthNextBtn.addEventListener('click', () => {
  const months = getArchiveMonths([state.todayKey, ...getAvailableArchiveKeys()]);
  const idx = months.indexOf(state.archiveMonth);
  if (idx > 0) {
    state.archiveMonth = months[idx - 1];
    renderArchiveList();
  }
});
for (const btn of archiveFilterButtons) {
  btn.addEventListener('click', () => {
    const next = btn.dataset.archiveFilter;
    if (next && state.archiveFilter !== next) {
      state.archiveFilter = next;
      renderArchiveList();
    }
  });
}

revealBonusBtn.addEventListener('click', handleRevealBonusClue);

dailyShareBtn.addEventListener('click', async () => {
  if (!state.dailyData) return;
  const text = formatShareText({
    vaultNumber: state.dailyData.vaultNumber,
    schedule: state.dailyData.schedule,
    stars: state.dailyData.stars,
    score: state.dailyScore,
    rank: state.dailyRank,
    bonusRevealed: state.bonusRevealed,
    attempts: state.attempts,
    solved: state.unlocked,
    elapsedSeconds: state.elapsedSeconds,
    includeTimer: state.settings.showTimer,
    streak: state.dailyStore.streak,
    isArchive: state.dailyDateKey !== state.todayKey,
  });

  try {
    await navigator.clipboard?.writeText(text);
    dailyShareBtn.textContent = 'Copied';
  } catch {
    dailyShareBtn.textContent = 'Copy failed';
  }

  if (shareCopyTimeoutId) clearTimeout(shareCopyTimeoutId);
  shareCopyTimeoutId = setTimeout(() => {
    dailyShareBtn.textContent = 'Copy result';
    shareCopyTimeoutId = null;
  }, 1600);
});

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
  setScratchpadOpen(scratchpadDrawerEl.hidden);
});
clearNotesBtn.addEventListener('click', clearAllMarks);
resetMarksBtn.addEventListener('click', clearAllMarks);
hintBtn.addEventListener('click', handleHint);
revealBtn.addEventListener('click', handleReveal);

statsToggleBtn.addEventListener('click', () => {
  if (statsModalEl.hidden) {
    openStatsModal();
  } else {
    closeStatsModal();
  }
});
statsCloseBtn.addEventListener('click', () => closeStatsModal());
statsModalEl.addEventListener('click', (e) => {
  if (e.target === statsModalEl) closeStatsModal();
});

rulesToggleBtn.addEventListener('click', () => {
  if (rulesModalEl.hidden) {
    openRulesModal();
  } else {
    closeRulesModal();
  }
});
rulesCloseBtn.addEventListener('click', () => closeRulesModal());
rulesModalEl.addEventListener('click', (e) => {
  if (e.target === rulesModalEl) closeRulesModal();
});

document.addEventListener('keydown', (e) => {
  if (!isAnyOverlayOpen()) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (!rulesModalEl.hidden) closeRulesModal();
    else if (!archiveModalEl.hidden) closeArchiveModal();
    else if (!statsModalEl.hidden) closeStatsModal();
  }
});

settingsBtn.addEventListener('click', openSettingsModal);
settingsCloseBtn.addEventListener('click', closeSettingsModal);
settingsModalEl.addEventListener('click', (e) => {
  if (e.target === settingsModalEl) closeSettingsModal();
});

settingSoundEl.addEventListener('change', () => {
  setMuted(!settingSoundEl.checked);
  if (settingSoundEl.checked) playTick();
  sync.schedulePush({ immediate: true });
});

const bindSettingCheckbox = (el, key, onToggle) => {
  el.addEventListener('change', () => {
    state.settings = { ...state.settings, [key]: el.checked };
    saveSettings(storage, state.settings);
    applySettings();
    if (onToggle) onToggle();
    sync.schedulePush({ immediate: true });
  });
};

settingTimerEl.addEventListener('change', () => {
  state.settings = { ...state.settings, showTimer: !settingTimerEl.checked };
  saveSettings(storage, state.settings);
  applySettings();
  if (state.view === 'daily') renderControls();
  sync.schedulePush({ immediate: true });
});
bindSettingCheckbox(settingHideRatingEl, 'hideDailyRating', () => {
  if (state.view === 'daily') renderControls();
});
bindSettingCheckbox(settingHapticsEl, 'haptics');
bindSettingCheckbox(settingReducedMotionEl, 'reducedMotion');
bindSettingCheckbox(settingAutoAdvanceEl, 'autoAdvance');

cloudSyncNowBtn.addEventListener('click', () => {
  sync.syncNow();
});

cloudSignoutBtn.addEventListener('click', async () => {
  await sync.signOut();
  setSettingsStatus('Signed out. Local progress kept.');
});

exportSaveBtn.addEventListener('click', async () => {
  persistDailyProgress(false);
  const code = exportSaveCode(storage);
  saveCodeInputEl.value = code;
  saveCodeInputEl.focus();
  saveCodeInputEl.select();
  try {
    await navigator.clipboard?.writeText(code);
    setSettingsStatus('Save code copied to clipboard.');
  } catch {
    setSettingsStatus('Save code generated above — copy it manually.');
  }
});

importSaveBtn.addEventListener('click', () => {
  const res = importSaveCode(storage, saveCodeInputEl.value);
  if (!res.ok) {
    setSettingsStatus(res.error, true);
    return;
  }

  reloadStateFromStorage({ restartFreeplay: true });
  sync.schedulePush({ immediate: true, force: true });
  setSettingsStatus('Save data imported successfully.');
});

resetCloudBtn.addEventListener('click', async () => {
  if (!state.confirmResetCloud) {
    state.confirmResetCloud = true;
    resetCloudBtn.textContent = 'Confirm delete cloud?';
    resetCloudBtn.classList.add('is-confirm');
    return;
  }

  state.confirmResetCloud = false;
  resetCloudBtn.textContent = 'Reset cloud';
  resetCloudBtn.classList.remove('is-confirm');
  const res = await sync.resetCloud();
  if (!res.ok) {
    setSettingsStatus(res.error, true);
    return;
  }
  setSettingsStatus('Cloud data deleted and signed out. Local progress kept.');
});

resetDataBtn.addEventListener('click', async () => {
  if (!state.confirmReset) {
    state.confirmReset = true;
    resetDataBtn.textContent = 'Confirm reset local?';
    resetDataBtn.classList.add('is-confirm');
    return;
  }

  const wasSignedIn = Boolean(sync.getState().user);
  const signOutPromise = wasSignedIn ? sync.signOut() : null;
  resetAllData(storage);
  state.confirmReset = false;
  resetDataBtn.textContent = 'Reset local';
  resetDataBtn.classList.remove('is-confirm');

  state.cracked = 0;
  state.stats = {};
  state.dailyStore = loadDailyStore(storage);
  state.settings = loadSettings(storage);
  state.size = 3;
  state.mode = 'classic';
  state.difficulty = 'medium';
  state.freeplaySnapshot = null;
  saveCodeInputEl.value = '';

  applySettings();
  if (state.view === 'daily') {
    loadDailyRound(state.todayKey);
  } else {
    startNewPuzzle(3, 'classic', 'medium');
  }
  if (signOutPromise) {
    await signOutPromise;
  }
  setSettingsStatus(
    wasSignedIn
      ? 'Local progress cleared and signed out. Cloud backup kept.'
      : 'All saved local progress has been cleared.'
  );
});

function handleTodayRollover(nextTodayKey) {
  if (isRoundOver() || (state.attempts === 0 && state.bonusRevealed === 0)) {
    loadDailyRound(nextTodayKey);
  } else {
    renderControls();
  }
}

// Daily timer & US Pacific midnight countdown ticker
setInterval(() => {
  if (state.view !== 'daily' || !state.puzzle) return;

  const pacificDayKey = formatPacificDateKey();
  if (pacificDayKey > state.todayKey) {
    if (publishedDates !== null) {
      const nowMs = Date.now();
      if (!isPollingManifest && nowMs - lastManifestPollMs >= 30000) {
        isPollingManifest = true;
        lastManifestPollMs = nowMs;
        const prevToday = state.todayKey;
        loadPublishedDailies()
          .then((ok) => {
            if (ok && state.todayKey > prevToday) {
              handleTodayRollover(state.todayKey);
            }
          })
          .finally(() => {
            isPollingManifest = false;
          });
      }
    } else {
      state.todayKey = pacificDayKey;
      handleTodayRollover(pacificDayKey);
      return;
    }
  }

  if (isRoundOver()) {
    dailyCountdownEl.textContent = formatCountdownToMidnight();
    return;
  }

  if (
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible' &&
    !isAnyOverlayOpen() &&
    !isSettingsOpen()
  ) {
    state.elapsedSeconds += 1;
    dailyTimerEl.textContent = formatElapsed(state.elapsedSeconds);
    if (state.elapsedSeconds % 5 === 0) {
      persistDailyProgress(false);
    }
  }
}, 1000);

// Initialize theme, settings, desktop scratchpad visibility, and land on Today's Daily Vault
const desktopSidePanelQuery =
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(min-width: 980px)')
    : null;
setScratchpadOpen(Boolean(desktopSidePanelQuery?.matches));
applyTheme(state.theme);
applySettings();
(async () => {
  await loadPublishedDailies();
  state.dailyDateKey = state.todayKey;
  loadDailyRound(state.todayKey);
  sync.init();
})();
