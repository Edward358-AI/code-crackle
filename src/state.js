import { DIFFICULTIES, MODES, evaluateGuess } from './puzzle.js';

export const THEMES = ['light', 'dark', 'system'];

export const CRACKED_STORAGE_KEY = 'crack-code-cracked';
export const PREFS_STORAGE_KEY = 'crack-code-prefs';
export const STATS_STORAGE_KEY = 'crack-code-stats';
export const THEME_STORAGE_KEY = 'crack-code-theme';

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

export function loadPrefs(storage) {
  try {
    const raw = readStorage(storage, PREFS_STORAGE_KEY);
    if (!raw) return { size: 3, mode: 'classic', difficulty: 'medium' };
    const parsed = JSON.parse(raw);
    const size = parsed?.size === 4 ? 4 : 3;
    const mode = MODES.includes(parsed?.mode) ? parsed.mode : 'classic';
    const difficulty = DIFFICULTIES.includes(parsed?.difficulty)
      ? parsed.difficulty
      : 'medium';
    return { size, mode, difficulty };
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
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStats(storage, stats) {
  writeStorage(storage, STATS_STORAGE_KEY, JSON.stringify(stats));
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
 * Pure transition decision for an Unlock click.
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
