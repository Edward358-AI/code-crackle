import { DAILY_SEED_VERSION, getPreviousDateKey, hashSeed, MAX_DAILY_ATTEMPTS } from './daily.js';
import { DIFFICULTIES, MODES, evaluateGuess } from './puzzle.js';

export const THEMES = ['light', 'dark', 'system'];

export const CRACKED_STORAGE_KEY = 'crack-code-cracked';
export const PREFS_STORAGE_KEY = 'crack-code-prefs';
export const STATS_STORAGE_KEY = 'crack-code-stats';
export const THEME_STORAGE_KEY = 'crack-code-theme';
export const DAILY_STORAGE_KEY = 'crack-code-daily';
export const SETTINGS_STORAGE_KEY = 'crack-code-settings';
export const MUTE_STORAGE_KEY = 'crack-code-muted';
export const SYNC_META_STORAGE_KEY = 'crack-code-sync-meta';
export const FREEPLAY_STORAGE_KEY = 'crack-code-freeplay';
export const SAVE_CODE_PREFIX = 'CTC1';

export const DEFAULT_SETTINGS = {
  showTimer: true,
  hideDailyRating: false,
  haptics: true,
  reducedMotion: false,
  autoAdvance: true,
};

function readStorage(storage, key) {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(storage, key, value) {
  try {
    if (storage) storage.setItem(key, value);
  } catch {
    // Ignore storage unavailability
  }
}

function removeStorage(storage, key) {
  try {
    if (storage && typeof storage.removeItem === 'function') {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage unavailability
  }
}

function normalizePrefs(raw) {
  const size = raw?.size === 4 ? 4 : 3;
  const mode = MODES.includes(raw?.mode) ? raw.mode : 'classic';
  const difficulty = DIFFICULTIES.includes(raw?.difficulty)
    ? raw.difficulty
    : 'medium';
  return { size, mode, difficulty };
}

export function loadPrefs(storage) {
  try {
    const raw = readStorage(storage, PREFS_STORAGE_KEY);
    if (!raw) return { size: 3, mode: 'classic', difficulty: 'medium' };
    return normalizePrefs(JSON.parse(raw));
  } catch {
    return { size: 3, mode: 'classic', difficulty: 'medium' };
  }
}

export function savePrefs(storage, size, mode, difficulty) {
  writeStorage(
    storage,
    PREFS_STORAGE_KEY,
    JSON.stringify({ size, mode, difficulty })
  );
}

export function loadTheme(storage) {
  const raw = readStorage(storage, THEME_STORAGE_KEY);
  return THEMES.includes(raw) ? raw : 'system';
}

export function saveTheme(storage, theme) {
  if (THEMES.includes(theme)) {
    writeStorage(storage, THEME_STORAGE_KEY, theme);
  }
}

export function resolveTheme(theme, prefersDark = false) {
  if (theme === 'light' || theme === 'dark') return theme;
  return prefersDark ? 'dark' : 'light';
}

function normalizeSettings(raw) {
  return {
    showTimer: typeof raw?.showTimer === 'boolean' ? raw.showTimer : DEFAULT_SETTINGS.showTimer,
    hideDailyRating:
      typeof raw?.hideDailyRating === 'boolean'
        ? raw.hideDailyRating
        : DEFAULT_SETTINGS.hideDailyRating,
    haptics: typeof raw?.haptics === 'boolean' ? raw.haptics : DEFAULT_SETTINGS.haptics,
    reducedMotion:
      typeof raw?.reducedMotion === 'boolean' ? raw.reducedMotion : DEFAULT_SETTINGS.reducedMotion,
    autoAdvance:
      typeof raw?.autoAdvance === 'boolean' ? raw.autoAdvance : DEFAULT_SETTINGS.autoAdvance,
  };
}

export function loadSettings(storage) {
  try {
    const raw = readStorage(storage, SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(storage, settings) {
  writeStorage(storage, SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

export function loadCrackedCount(storage) {
  const raw = readStorage(storage, CRACKED_STORAGE_KEY);
  const parsed = Number.parseInt(raw ?? '0', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function saveCrackedCount(storage, count) {
  writeStorage(storage, CRACKED_STORAGE_KEY, String(count));
}

export function loadStats(storage) {
  try {
    const raw = readStorage(storage, STATS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStats(storage, stats) {
  writeStorage(storage, STATS_STORAGE_KEY, JSON.stringify(stats));
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeStats(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    if (UNSAFE_KEYS.has(key) || key.length > 40 || !val || typeof val !== 'object' || Array.isArray(val)) {
      continue;
    }
    const cracked = Number.isFinite(val.cracked) && val.cracked >= 0 ? Math.floor(val.cracked) : 0;
    const cleanCracked = Number.isFinite(val.cleanCracked) && val.cleanCracked >= 0 ? Math.floor(val.cleanCracked) : 0;
    const bestAttempts = Number.isFinite(val.bestAttempts) && val.bestAttempts > 0 ? Math.floor(val.bestAttempts) : null;
    const streak = Number.isFinite(val.streak) && val.streak >= 0 ? Math.floor(val.streak) : 0;
    out[key] = { cracked, cleanCracked, bestAttempts, streak };
  }
  return out;
}

function emptyDailyStore() {
  return {
    version: DAILY_SEED_VERSION,
    entries: {},
    streak: 0,
    maxStreak: 0,
    lastSolvedDateKey: null,
    totalSolved: 0,
    bestScore: 0,
  };
}

function sanitizeMarkTuples(rawList, keyType) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList) {
    if (!Array.isArray(item) || item.length !== 2) continue;
    const [k, v] = item;
    const validVal =
      v === 'out' ||
      v === 'in' ||
      (keyType === 'number' && v === 'in2') ||
      (keyType === 'tile' && v === 'neutral');
    if (!validVal) continue;
    if (keyType === 'number' && Number.isInteger(k) && k >= 0 && k <= 9) {
      out.push([k, v]);
    } else if ((keyType === 'string' || keyType === 'tile') && typeof k === 'string') {
      out.push([k, v]);
    }
  }
  return out;
}

function sanitizeDigitArray(rawDigits, length, fallback = null) {
  if (
    Array.isArray(rawDigits) &&
    rawDigits.length === length &&
    rawDigits.every((d) => Number.isInteger(d) && d >= 0 && d <= 9)
  ) {
    return rawDigits.slice();
  }
  return fallback ? fallback.slice() : null;
}

function sanitizeTestedAttempts(rawList, length = null) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter(
      (e) =>
        e &&
        Array.isArray(e.digits) &&
        (length === null || e.digits.length === length) &&
        e.digits.every((d) => Number.isInteger(d) && d >= 0 && d <= 9) &&
        typeof e.feedback === 'string'
    )
    .slice(0, 20)
    .map((e) => ({ digits: e.digits.slice(), feedback: e.feedback.slice(0, 64) }));
}

function sanitizeSuspectedLiars(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList.filter((idx) => Number.isInteger(idx) && idx >= 0).slice(0, 20);
}

function sanitizeDailyEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return null;
  }
  const status =
    entry.status === 'solved' || entry.status === 'locked_out' || entry.status === 'in_progress'
      ? entry.status
      : 'in_progress';
  const digits = sanitizeDigitArray(entry.digits, 4, [0, 0, 0, 0]);
  const testedAttempts = sanitizeTestedAttempts(entry.testedAttempts);
  const suspectedLiars = sanitizeSuspectedLiars(entry.suspectedLiars);

  return {
    status,
    bonusRevealed:
      Number.isFinite(entry.bonusRevealed) && entry.bonusRevealed >= 0 ? Math.floor(entry.bonusRevealed) : 0,
    attempts: Number.isFinite(entry.attempts) && entry.attempts >= 0 ? Math.floor(entry.attempts) : 0,
    wrongAttempts:
      Number.isFinite(entry.wrongAttempts) && entry.wrongAttempts >= 0 ? Math.floor(entry.wrongAttempts) : 0,
    testedAttempts,
    digits,
    elapsedSeconds:
      Number.isFinite(entry.elapsedSeconds) && entry.elapsedSeconds >= 0 ? Math.floor(entry.elapsedSeconds) : 0,
    stars: Number.isFinite(entry.stars) && entry.stars >= 0 ? Math.floor(entry.stars) : 0,
    digitMarks: sanitizeMarkTuples(entry.digitMarks, 'number').slice(0, 10),
    tileMarks: sanitizeMarkTuples(entry.tileMarks, 'tile').slice(0, 80),
    slotMarks: sanitizeMarkTuples(entry.slotMarks, 'string').slice(0, 40),
    suspectedLiars,
    score: Number.isFinite(entry.score) && entry.score >= 0 ? Math.floor(entry.score) : 0,
    rank: typeof entry.rank === 'string' ? entry.rank.slice(0, 32) : '',
    isArchive: Boolean(entry.isArchive),
  };
}

function normalizeDailyStore(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyDailyStore();
  }
  const rawEntries =
    raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)
      ? raw.entries
      : {};
  const isV2 = raw.version === DAILY_SEED_VERSION;
  const entries = {};
  for (const [k, rawEntry] of Object.entries(rawEntries)) {
    if (!DATE_KEY_RE.test(k)) continue;
    const clean = sanitizeDailyEntry(rawEntry);
    if (!clean) continue;
    if (!isV2 && clean.status !== 'solved' && clean.status !== 'locked_out') {
      continue;
    }
    entries[k] = clean;
  }
  return {
    version: DAILY_SEED_VERSION,
    entries,
    streak: Number.isFinite(raw.streak) && raw.streak >= 0 ? raw.streak : 0,
    maxStreak: Number.isFinite(raw.maxStreak) && raw.maxStreak >= 0 ? raw.maxStreak : 0,
    lastSolvedDateKey: typeof raw.lastSolvedDateKey === 'string' ? raw.lastSolvedDateKey : null,
    totalSolved: Number.isFinite(raw.totalSolved) && raw.totalSolved >= 0 ? raw.totalSolved : 0,
    bestScore: Number.isFinite(raw.bestScore) && raw.bestScore >= 0 ? raw.bestScore : 0,
  };
}

export function loadDailyStore(storage) {
  try {
    const raw = readStorage(storage, DAILY_STORAGE_KEY);
    if (!raw) return emptyDailyStore();
    const parsed = JSON.parse(raw);
    const normalized = normalizeDailyStore(parsed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.version !== DAILY_SEED_VERSION) {
      saveDailyStore(storage, normalized);
    }
    return normalized;
  } catch {
    return emptyDailyStore();
  }
}

export function saveDailyStore(storage, store) {
  writeStorage(storage, DAILY_STORAGE_KEY, JSON.stringify(store));
}

function sanitizePuzzleClue(rawClue, length) {
  if (!rawClue || typeof rawClue !== 'object' || Array.isArray(rawClue)) return null;
  const digits = sanitizeDigitArray(rawClue.digits, length);
  if (!digits) return null;
  if (
    !Number.isInteger(rawClue.placed) ||
    rawClue.placed < 0 ||
    rawClue.placed > length ||
    !Number.isInteger(rawClue.wrongPos) ||
    rawClue.wrongPos < 0 ||
    rawClue.wrongPos > length
  ) {
    return null;
  }
  const total = Number.isInteger(rawClue.total)
    ? rawClue.total
    : rawClue.placed + rawClue.wrongPos;
  const redactedIndex =
    Number.isInteger(rawClue.redactedIndex) &&
    rawClue.redactedIndex >= 0 &&
    rawClue.redactedIndex < length
      ? rawClue.redactedIndex
      : null;
  const clue = {
    digits,
    placed: rawClue.placed,
    wrongPos: rawClue.wrongPos,
    total,
    ambiguous: Boolean(rawClue.ambiguous),
    redactedIndex,
    isLiar: Boolean(rawClue.isLiar),
    truePlaced: Number.isInteger(rawClue.truePlaced) ? rawClue.truePlaced : rawClue.placed,
    trueWrongPos: Number.isInteger(rawClue.trueWrongPos) ? rawClue.trueWrongPos : rawClue.wrongPos,
  };
  if (Array.isArray(rawClue.redactedIndices)) {
    const validIndices = rawClue.redactedIndices.filter(
      (idx) => Number.isInteger(idx) && idx >= 0 && idx < length
    );
    if (validIndices.length > 0) {
      clue.redactedIndices = [...new Set(validIndices)];
    }
  }
  return clue;
}

function sanitizeFreeplayPuzzle(rawPuzzle, size, mode) {
  if (!rawPuzzle || typeof rawPuzzle !== 'object' || Array.isArray(rawPuzzle)) return null;
  if (rawPuzzle.length !== size || rawPuzzle.mode !== mode) return null;
  const secret = sanitizeDigitArray(rawPuzzle.secret, size);
  if (!secret || !Array.isArray(rawPuzzle.clues) || rawPuzzle.clues.length === 0 || rawPuzzle.clues.length > 16) {
    return null;
  }
  const clues = [];
  for (const rawClue of rawPuzzle.clues) {
    const cleanClue = sanitizePuzzleClue(rawClue, size);
    if (!cleanClue) return null;
    clues.push(cleanClue);
  }
  const liarIndex =
    Number.isInteger(rawPuzzle.liarIndex) &&
    rawPuzzle.liarIndex >= 0 &&
    rawPuzzle.liarIndex < clues.length
      ? rawPuzzle.liarIndex
      : null;
  const rawGrade = rawPuzzle.grade;
  const grade = {
    tier: Number.isInteger(rawGrade?.tier) && rawGrade.tier >= 1 ? rawGrade.tier : 1,
    directRounds:
      Number.isInteger(rawGrade?.directRounds) && rawGrade.directRounds >= 0
        ? rawGrade.directRounds
        : 0,
    hypotheses:
      Number.isInteger(rawGrade?.hypotheses) && rawGrade.hypotheses >= 0
        ? rawGrade.hypotheses
        : 0,
  };
  return {
    length: size,
    mode,
    difficulty: DIFFICULTIES.includes(rawPuzzle.difficulty)
      ? rawPuzzle.difficulty
      : getEffectiveDifficulty(mode, 'medium'),
    allowRepeats: Boolean(rawPuzzle.allowRepeats),
    hasLiar: Boolean(rawPuzzle.hasLiar),
    oneShot: Boolean(rawPuzzle.oneShot),
    secret,
    liarIndex,
    grade,
    clues,
  };
}

/**
 * Validate and normalize an in-progress Freeplay board snapshot from localStorage.
 * Finished boards (unlocked, revealed, lockedOut) return null so new sessions start fresh.
 */
export function sanitizeFreeplayBoard(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.unlocked || raw.revealed || raw.lockedOut) return null;

  const size = raw.size === 3 || raw.size === 4 ? raw.size : null;
  const mode = MODES.includes(raw.mode) ? raw.mode : null;
  const difficulty = DIFFICULTIES.includes(raw.difficulty) ? raw.difficulty : null;
  if (!size || !mode || !difficulty) return null;

  const puzzle = sanitizeFreeplayPuzzle(raw.puzzle, size, mode);
  if (!puzzle) return null;

  const revealedIndices = Array.isArray(raw.revealedIndices)
    ? [...new Set(raw.revealedIndices.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < size))]
    : [];

  return {
    size,
    mode,
    difficulty,
    puzzle,
    digits: sanitizeDigitArray(raw.digits, size, new Array(size).fill(0)),
    attempts: Number.isFinite(raw.attempts) && raw.attempts >= 0 ? Math.floor(raw.attempts) : 0,
    hintsUsed: Number.isFinite(raw.hintsUsed) && raw.hintsUsed >= 0 ? Math.floor(raw.hintsUsed) : 0,
    digitMarks: sanitizeMarkTuples(raw.digitMarks, 'number').slice(0, 10),
    tileMarks: sanitizeMarkTuples(raw.tileMarks, 'tile').slice(0, 80),
    slotMarks: sanitizeMarkTuples(raw.slotMarks, 'string').slice(0, 40),
    suspectedLiars: sanitizeSuspectedLiars(raw.suspectedLiars),
    testedAttempts: sanitizeTestedAttempts(raw.testedAttempts, size),
    revealedIndices,
    hintText: typeof raw.hintText === 'string' ? raw.hintText.slice(0, 200) : '',
  };
}

export function loadFreeplayBoard(storage) {
  try {
    const raw = readStorage(storage, FREEPLAY_STORAGE_KEY);
    if (!raw) return null;
    return sanitizeFreeplayBoard(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveFreeplayBoard(storage, board) {
  const clean = sanitizeFreeplayBoard(board);
  if (!clean) {
    removeStorage(storage, FREEPLAY_STORAGE_KEY);
    return;
  }
  writeStorage(storage, FREEPLAY_STORAGE_KEY, JSON.stringify(clean));
}

export function clearFreeplayBoard(storage) {
  removeStorage(storage, FREEPLAY_STORAGE_KEY);
}

export function recordDailyCompletion(store, dateKey, todayKey, entryData) {
  const base = normalizeDailyStore(store);
  const prevEntry = base.entries[dateKey];
  const wasCompleted = prevEntry?.status === 'solved' || prevEntry?.status === 'locked_out';
  const isLiveToday = dateKey === todayKey;
  const solved = entryData.status === 'solved';

  let streak = base.streak;
  let maxStreak = base.maxStreak;
  let lastSolvedDateKey = base.lastSolvedDateKey;
  let totalSolved = base.totalSolved;
  let bestScore = base.bestScore;

  if (!wasCompleted) {
    if (solved) {
      totalSolved += 1;
      bestScore = Math.max(bestScore, entryData.score ?? 0);
      if (isLiveToday) {
        const prevDateKey = getPreviousDateKey(todayKey);
        streak = lastSolvedDateKey === prevDateKey ? streak + 1 : 1;
        maxStreak = Math.max(maxStreak, streak);
        lastSolvedDateKey = todayKey;
      }
    } else if (isLiveToday) {
      streak = 0;
    }
  }

  const cleanEntry = sanitizeDailyEntry(entryData) ?? entryData;
  return {
    version: DAILY_SEED_VERSION,
    entries: {
      ...base.entries,
      [dateKey]: cleanEntry,
    },
    streak,
    maxStreak,
    lastSolvedDateKey,
    totalSolved,
    bestScore,
  };
}

export function getEffectiveDifficulty(mode = 'classic', difficulty = 'medium') {
  return mode === 'ultimate' ? 'nightmare' : difficulty;
}

export function getModeKey(size = 3, mode = 'classic', difficulty = 'medium') {
  return `${size}-${mode}-${getEffectiveDifficulty(mode, difficulty)}`;
}

export function getModeStats(stats, size = 3, mode = 'classic', difficulty = 'medium') {
  const effectiveDiff = getEffectiveDifficulty(mode, difficulty);
  const key = `${size}-${mode}-${effectiveDiff}`;
  const existing =
    stats?.[key] ??
    (mode === 'classic' ? stats?.[`${size}-${effectiveDiff}`] : undefined);
  return {
    cracked: Number.isFinite(existing?.cracked) ? existing.cracked : 0,
    cleanCracked: Number.isFinite(existing?.cleanCracked) ? existing.cleanCracked : 0,
    bestAttempts: Number.isFinite(existing?.bestAttempts) ? existing.bestAttempts : null,
    streak: Number.isFinite(existing?.streak) ? existing.streak : 0,
  };
}

export function recordModeWin(stats, size, mode, difficulty, attempts, hintsUsed) {
  const key = getModeKey(size, mode, difficulty);
  const prev = getModeStats(stats, size, mode, difficulty);
  const nextStats = { ...stats };
  nextStats[key] = {
    cracked: prev.cracked + 1,
    cleanCracked: prev.cleanCracked + (hintsUsed === 0 ? 1 : 0),
    bestAttempts:
      prev.bestAttempts === null ? attempts : Math.min(prev.bestAttempts, attempts),
    streak: prev.streak + 1,
  };
  return nextStats;
}

export function resetModeStreak(stats, size, mode, difficulty) {
  const key = getModeKey(size, mode, difficulty);
  const prev = getModeStats(stats, size, mode, difficulty);
  if (prev.streak === 0) return stats;
  return {
    ...stats,
    [key]: { ...prev, streak: 0 },
  };
}

export function findDuplicateIndices(digits) {
  const counts = new Map();
  for (const d of digits) {
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const dupes = new Set();
  for (let i = 0; i < digits.length; i++) {
    if (counts.get(digits[i]) > 1) {
      dupes.add(i);
    }
  }
  return dupes;
}

/**
 * Pure transition decision for a Freeplay Unlock click.
 */
export function evaluateUnlockStep(
  { unlocked, revealed, lockedOut, confirmUnlock, digits, testedAttempts, size },
  puzzle
) {
  if (unlocked || revealed || lockedOut) {
    return { action: 'noop' };
  }

  if (!puzzle.allowRepeats) {
    const duplicateIndices = findDuplicateIndices(digits);
    if (duplicateIndices.size > 0) {
      return { action: 'duplicate', duplicateIndices };
    }
  }

  const guessKey = digits.join('');
  if (testedAttempts.some((entry) => entry.digits.join('') === guessKey)) {
    return { action: 'repeat' };
  }

  if (puzzle.oneShot && !confirmUnlock) {
    return { action: 'confirm' };
  }

  const result = evaluateGuess(puzzle.secret, digits);
  if (result.placed === size) {
    return { action: 'win', result };
  }

  return {
    action: puzzle.oneShot ? 'lockdown' : 'wrong',
    result,
  };
}

/**
 * Pure transition decision for a Daily Vault Unlock click (5-attempt cap).
 */
export function evaluateDailyUnlockStep(
  { status, digits, testedAttempts, attempts },
  dailyPuzzle,
  maxAttempts = MAX_DAILY_ATTEMPTS
) {
  if (status === 'solved' || status === 'locked_out') {
    return { action: 'noop' };
  }

  const { puzzle } = dailyPuzzle;
  if (!puzzle.allowRepeats) {
    const duplicateIndices = findDuplicateIndices(digits);
    if (duplicateIndices.size > 0) {
      return { action: 'duplicate', duplicateIndices };
    }
  }

  const guessKey = digits.join('');
  if (testedAttempts.some((entry) => entry.digits.join('') === guessKey)) {
    return { action: 'repeat' };
  }

  const result = evaluateGuess(puzzle.secret, digits);
  if (result.placed === puzzle.length) {
    return { action: 'win', result };
  }

  const nextAttempts = attempts + 1;
  return {
    action: nextAttempts >= maxAttempts ? 'lockdown' : 'wrong',
    result,
  };
}

function encodeBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? b64EncodeBrowser(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64EncodeBrowser(binary) {
  return btoa(binary);
}

function decodeBase64Url(b64url) {
  if (!/^[A-Za-z0-9\-_]+$/.test(b64url)) {
    throw new Error('Invalid characters in save code');
  }
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, 'base64').toString('utf8');
}

function checksumHex(payload) {
  return hashSeed(payload).toString(16).padStart(8, '0');
}

export function sanitizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.v !== 1) {
    return null;
  }
  const out = {
    v: 1,
    prefs: normalizePrefs(raw.prefs),
    cracked: Number.isFinite(raw.cracked) && raw.cracked >= 0 ? Math.floor(raw.cracked) : 0,
    stats: sanitizeStats(raw.stats),
    daily: normalizeDailyStore(raw.daily),
    settings: normalizeSettings(raw.settings),
    muted: Boolean(raw.muted),
  };
  if (Number.isFinite(raw.updatedAt) && raw.updatedAt > 0) {
    out.updatedAt = Math.floor(raw.updatedAt);
  }
  return out;
}

export function buildSnapshot(storage, { updatedAt } = {}) {
  const snapshot = {
    v: 1,
    prefs: loadPrefs(storage),
    cracked: loadCrackedCount(storage),
    stats: sanitizeStats(loadStats(storage)),
    daily: loadDailyStore(storage),
    settings: loadSettings(storage),
    muted: readStorage(storage, MUTE_STORAGE_KEY) === 'true',
  };
  if (Number.isFinite(updatedAt) && updatedAt > 0) {
    snapshot.updatedAt = Math.floor(updatedAt);
  }
  return snapshot;
}

export function applySnapshot(storage, rawSnapshot) {
  const clean = sanitizeSnapshot(rawSnapshot);
  if (!clean) return null;
  savePrefs(storage, clean.prefs.size, clean.prefs.mode, clean.prefs.difficulty);
  saveCrackedCount(storage, clean.cracked);
  saveStats(storage, clean.stats);
  saveDailyStore(storage, clean.daily);
  saveSettings(storage, clean.settings);
  writeStorage(storage, MUTE_STORAGE_KEY, clean.muted ? 'true' : 'false');
  return clean;
}

function pickDailyEntry(a, b) {
  if (!a) return b;
  if (!b) return a;
  const aDone = a.status === 'solved' || a.status === 'locked_out';
  const bDone = b.status === 'solved' || b.status === 'locked_out';
  if (aDone !== bDone) return aDone ? a : b;

  if (aDone) {
    if (a.status !== b.status) return a.status === 'solved' ? a : b;
    if (a.status === 'solved') {
      if (a.score !== b.score) return a.score > b.score ? a : b;
      if (a.attempts !== b.attempts) return a.attempts < b.attempts ? a : b;
      if (a.bonusRevealed !== b.bonusRevealed) return a.bonusRevealed < b.bonusRevealed ? a : b;
    }
    return b;
  }

  if (a.attempts !== b.attempts) return a.attempts > b.attempts ? a : b;
  if (a.bonusRevealed !== b.bonusRevealed) return a.bonusRevealed > b.bonusRevealed ? a : b;
  const aMarks = a.digitMarks.length + a.tileMarks.length + a.slotMarks.length + a.suspectedLiars.length;
  const bMarks = b.digitMarks.length + b.tileMarks.length + b.slotMarks.length + b.suspectedLiars.length;
  if (aMarks !== bMarks) return aMarks > bMarks ? a : b;
  if (a.elapsedSeconds !== b.elapsedSeconds) return a.elapsedSeconds > b.elapsedSeconds ? a : b;
  return a;
}

function mergeDailyStores(localDaily, remoteDaily, todayKey) {
  const entries = {};
  const allKeys = new Set([...Object.keys(localDaily.entries), ...Object.keys(remoteDaily.entries)]);
  for (const dateKey of [...allKeys].sort()) {
    entries[dateKey] = pickDailyEntry(localDaily.entries[dateKey], remoteDaily.entries[dateKey]);
  }

  let solvedCount = 0;
  let bestSolvedScore = 0;
  let run = 0;
  let derivedMax = 0;
  let prevSolved = null;
  let lastLiveSolved = null;

  for (const [dateKey, entry] of Object.entries(entries)) {
    if (entry.status === 'solved') {
      solvedCount += 1;
      bestSolvedScore = Math.max(bestSolvedScore, entry.score);
    }
    if (!entry.isArchive && (entry.status === 'solved' || entry.status === 'locked_out')) {
      if (entry.status === 'solved') {
        run = prevSolved === getPreviousDateKey(dateKey) ? run + 1 : 1;
        prevSolved = dateKey;
        lastLiveSolved = dateKey;
        derivedMax = Math.max(derivedMax, run);
      } else {
        run = 0;
        prevSolved = null;
      }
    }
  }

  if (lastLiveSolved && prevSolved === lastLiveSolved) {
    if (localDaily.lastSolvedDateKey === lastLiveSolved) run = Math.max(run, localDaily.streak);
    if (remoteDaily.lastSolvedDateKey === lastLiveSolved) run = Math.max(run, remoteDaily.streak);
  }

  const fallbackLast =
    localDaily.lastSolvedDateKey && remoteDaily.lastSolvedDateKey
      ? localDaily.lastSolvedDateKey >= remoteDaily.lastSolvedDateKey
        ? localDaily.lastSolvedDateKey
        : remoteDaily.lastSolvedDateKey
      : localDaily.lastSolvedDateKey ?? remoteDaily.lastSolvedDateKey;
  const lastSolvedDateKey = lastLiveSolved ?? fallbackLast ?? null;

  const todayEntry = todayKey ? entries[todayKey] : null;
  const todayLockedOut = Boolean(todayEntry && !todayEntry.isArchive && todayEntry.status === 'locked_out');
  const isLiveWindow =
    !todayKey || lastSolvedDateKey === todayKey || lastSolvedDateKey === getPreviousDateKey(todayKey);

  let streak = 0;
  if (!todayLockedOut && lastSolvedDateKey && isLiveWindow) {
    if (lastLiveSolved) {
      streak = run;
    } else {
      if (localDaily.lastSolvedDateKey === lastSolvedDateKey) streak = Math.max(streak, localDaily.streak);
      if (remoteDaily.lastSolvedDateKey === lastSolvedDateKey) streak = Math.max(streak, remoteDaily.streak);
    }
  }

  return {
    version: DAILY_SEED_VERSION,
    entries,
    streak,
    maxStreak: Math.max(derivedMax, streak, localDaily.maxStreak, remoteDaily.maxStreak),
    lastSolvedDateKey,
    totalSolved: Math.max(solvedCount, localDaily.totalSolved, remoteDaily.totalSolved),
    bestScore: Math.max(bestSolvedScore, localDaily.bestScore, remoteDaily.bestScore),
  };
}

export function mergeSnapshots(localRaw, remoteRaw, todayKey = null) {
  const local = sanitizeSnapshot(localRaw);
  const remote = sanitizeSnapshot(remoteRaw);
  if (!local) return remote;
  if (!remote) return local;

  const localNewer = (local.updatedAt ?? 0) >= (remote.updatedAt ?? 0);
  const stats = {};
  const statKeys = new Set([...Object.keys(local.stats), ...Object.keys(remote.stats)]);
  let statsCrackedSum = 0;

  for (const key of statKeys) {
    const a = local.stats[key];
    const b = remote.stats[key];
    if (!a || !b) {
      const only = a || b;
      stats[key] = { ...only };
    } else {
      const pickLocalStreak = a.cracked > b.cracked || (a.cracked === b.cracked && localNewer);
      const bestAttempts =
        a.bestAttempts !== null && b.bestAttempts !== null
          ? Math.min(a.bestAttempts, b.bestAttempts)
          : a.bestAttempts ?? b.bestAttempts;
      stats[key] = {
        cracked: Math.max(a.cracked, b.cracked),
        cleanCracked: Math.max(a.cleanCracked, b.cleanCracked),
        bestAttempts,
        streak: pickLocalStreak ? a.streak : b.streak,
      };
    }
    statsCrackedSum += stats[key].cracked;
  }

  const prefSrc = localNewer ? local : remote;
  const maxUpdatedAt = Math.max(local.updatedAt ?? 0, remote.updatedAt ?? 0);

  const merged = {
    v: 1,
    prefs: { ...prefSrc.prefs },
    cracked: Math.max(local.cracked, remote.cracked, statsCrackedSum),
    stats,
    daily: mergeDailyStores(local.daily, remote.daily, todayKey),
    settings: { ...prefSrc.settings },
    muted: prefSrc.muted,
  };
  if (maxUpdatedAt > 0) merged.updatedAt = maxUpdatedAt;
  return merged;
}

export function exportSaveCode(storage) {
  const encoded = encodeBase64Url(JSON.stringify(buildSnapshot(storage)));
  return `${SAVE_CODE_PREFIX}.${encoded}.${checksumHex(encoded)}`;
}

export function importSaveCode(storage, rawCode) {
  const trimmed = String(rawCode ?? '').trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== SAVE_CODE_PREFIX || !parts[1] || !parts[2]) {
    return { ok: false, error: 'Invalid save code format.' };
  }

  const [, encoded, sig] = parts;
  if (checksumHex(encoded) !== sig.toLowerCase()) {
    return { ok: false, error: 'Save code checksum mismatch.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(decodeBase64Url(encoded));
  } catch {
    return { ok: false, error: 'Could not decode save data.' };
  }

  if (!applySnapshot(storage, parsed)) {
    return { ok: false, error: 'Unsupported save code version.' };
  }

  return { ok: true };
}

export function resetAllData(storage) {
  removeStorage(storage, CRACKED_STORAGE_KEY);
  removeStorage(storage, PREFS_STORAGE_KEY);
  removeStorage(storage, STATS_STORAGE_KEY);
  removeStorage(storage, DAILY_STORAGE_KEY);
  removeStorage(storage, SETTINGS_STORAGE_KEY);
  removeStorage(storage, SYNC_META_STORAGE_KEY);
  removeStorage(storage, FREEPLAY_STORAGE_KEY);
}

/**
 * Aggregate Daily Vault and Freeplay all-time stats from persisted state.
 */
export function summarizeAllTimeStats(dailyStore, freeplayStats, cracked, getScheduleForDate = null) {
  const entries = dailyStore?.entries && typeof dailyStore.entries === 'object' ? dailyStore.entries : {};
  let solved = 0;
  let lockedOut = 0;
  let scoreSum = 0;
  let perfect = 0;
  let attemptSum = 0;
  let attemptCount = 0;
  const specMap = new Map();

  for (const [dateKey, entry] of Object.entries(entries)) {
    if (!entry || (entry.status !== 'solved' && entry.status !== 'locked_out')) continue;
    const isSolved = entry.status === 'solved';
    if (isSolved) {
      solved++;
      const score = Number.isFinite(entry.score) ? entry.score : 0;
      scoreSum += score;
      if (score === 1000) perfect++;
      if (Number.isFinite(entry.attempts) && entry.attempts > 0) {
        attemptSum += entry.attempts;
        attemptCount++;
      }
    } else {
      lockedOut++;
    }

    if (typeof getScheduleForDate === 'function') {
      const sched = getScheduleForDate(dateKey);
      if (sched?.id) {
        const cur = specMap.get(sched.id) ?? {
          id: sched.id,
          title: sched.title,
          solved: 0,
          lockedOut: 0,
          bestScore: 0,
        };
        if (isSolved) {
          cur.solved++;
          const score = Number.isFinite(entry.score) ? entry.score : 0;
          if (score > cur.bestScore) cur.bestScore = score;
        } else {
          cur.lockedOut++;
        }
        specMap.set(sched.id, cur);
      }
    }
  }

  const played = solved + lockedOut;
  const bySpecialty = [...specMap.values()].sort(
    (a, b) => b.solved - a.solved || a.title.localeCompare(b.title)
  );

  const rawStats = freeplayStats && typeof freeplayStats === 'object' ? freeplayStats : {};
  const modes = [];
  for (const [key, val] of Object.entries(rawStats)) {
    if (!val || typeof val !== 'object' || !(val.cracked > 0)) continue;
    const parts = key.split('-');
    let size;
    let mode;
    let difficulty;
    if (parts.length === 3) {
      size = Number(parts[0]);
      mode = parts[1];
      difficulty = parts[2];
    } else if (parts.length === 2) {
      size = Number(parts[0]);
      mode = 'classic';
      difficulty = parts[1];
      if (Object.prototype.hasOwnProperty.call(rawStats, `${size}-classic-${difficulty}`)) {
        continue;
      }
    } else {
      continue;
    }
    if (!Number.isFinite(size)) continue;
    modes.push({
      key: `${size}-${mode}-${difficulty}`,
      size,
      mode,
      difficulty,
      cracked: val.cracked,
      cleanCracked: val.cleanCracked ?? 0,
      bestAttempts: val.bestAttempts ?? null,
      streak: val.streak ?? 0,
    });
  }
  modes.sort((a, b) => b.cracked - a.cracked || b.size - a.size || a.mode.localeCompare(b.mode));

  return {
    daily: {
      solved,
      lockedOut,
      played,
      winRate: played > 0 ? Math.round((solved / played) * 100) : null,
      streak: Number.isFinite(dailyStore?.streak) ? dailyStore.streak : 0,
      maxStreak: Number.isFinite(dailyStore?.maxStreak) ? dailyStore.maxStreak : 0,
      bestScore: Number.isFinite(dailyStore?.bestScore) ? dailyStore.bestScore : 0,
      avgScore: solved > 0 ? Math.round(scoreSum / solved) : null,
      perfect,
      avgAttempts: attemptCount > 0 ? Number((attemptSum / attemptCount).toFixed(1)) : null,
      bySpecialty,
    },
    freeplay: {
      totalCracked: Number.isFinite(cracked) ? cracked : 0,
      modes,
    },
  };
}
