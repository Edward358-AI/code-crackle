import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateUnlockStep,
  getEffectiveDifficulty,
  getModeStats,
  loadCrackedCount,
  loadPrefs,
  loadStats,
  loadTheme,
  PREFS_STORAGE_KEY,
  recordModeWin,
  resetModeStreak,
  resolveTheme,
  saveCrackedCount,
  savePrefs,
  saveStats,
  saveTheme,
  STATS_STORAGE_KEY,
  THEME_STORAGE_KEY,
} from '../src/state.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
  };
}

test('loadPrefs and savePrefs handle defaults, legacy prefs, and corrupt JSON', () => {
  const empty = createMemoryStorage();
  assert.deepEqual(loadPrefs(empty), { size: 3, mode: 'classic', difficulty: 'medium' });

  const legacy = createMemoryStorage({
    [PREFS_STORAGE_KEY]: JSON.stringify({ size: 4, difficulty: 'hard' }),
  });
  assert.deepEqual(loadPrefs(legacy), { size: 4, mode: 'classic', difficulty: 'hard' });

  const corrupt = createMemoryStorage({ [PREFS_STORAGE_KEY]: '{broken' });
  assert.deepEqual(loadPrefs(corrupt), { size: 3, mode: 'classic', difficulty: 'medium' });

  savePrefs(empty, 4, 'ultimate', 'nightmare');
  assert.deepEqual(loadPrefs(empty), { size: 4, mode: 'ultimate', difficulty: 'nightmare' });
});

test('theme helpers persist valid values and resolve system preference', () => {
  const storage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'invalid' });
  assert.equal(loadTheme(storage), 'system');

  saveTheme(storage, 'dark');
  assert.equal(loadTheme(storage), 'dark');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});

test('getModeStats preserves legacy classic fallback without leaking to other modes', () => {
  const stats = {
    '3-hard': { cracked: 4, cleanCracked: 4, bestAttempts: 2, streak: 3 },
  };

  assert.deepEqual(getModeStats(stats, 3, 'classic', 'hard'), {
    cracked: 4,
    cleanCracked: 4,
    bestAttempts: 2,
    streak: 3,
  });
  assert.deepEqual(getModeStats(stats, 3, 'repeats', 'hard'), {
    cracked: 0,
    cleanCracked: 0,
    bestAttempts: null,
    streak: 0,
  });
  assert.equal(getEffectiveDifficulty('ultimate', 'easy'), 'nightmare');
});

test('recordModeWin, resetModeStreak, and storage round-trips work cleanly', () => {
  const storage = createMemoryStorage();
  saveCrackedCount(storage, 5);
  assert.equal(loadCrackedCount(storage), 5);

  let stats = loadStats(storage);
  stats = recordModeWin(stats, 4, 'classic', 'medium', 3, 0);
  stats = recordModeWin(stats, 4, 'classic', 'medium', 2, 1);
  assert.deepEqual(getModeStats(stats, 4, 'classic', 'medium'), {
    cracked: 2,
    cleanCracked: 1,
    bestAttempts: 2,
    streak: 2,
  });

  stats = resetModeStreak(stats, 4, 'classic', 'medium');
  assert.equal(getModeStats(stats, 4, 'classic', 'medium').streak, 0);
  saveStats(storage, stats);
  assert.equal(JSON.parse(storage.getItem(STATS_STORAGE_KEY))['4-classic-medium'].cracked, 2);
});

test('evaluateUnlockStep enforces unique guard, repeat guard, 2-click oneShot confirm, and lockdown', () => {
  const classicPuzzle = { secret: [1, 2, 3], allowRepeats: false, oneShot: false };
  const base = {
    unlocked: false,
    revealed: false,
    lockedOut: false,
    confirmUnlock: false,
    testedAttempts: [{ digits: [4, 5, 6] }],
    size: 3,
  };

  const dupe = evaluateUnlockStep({ ...base, digits: [1, 1, 2] }, classicPuzzle);
  assert.equal(dupe.action, 'duplicate');
  assert.deepEqual([...dupe.duplicateIndices], [0, 1]);

  assert.equal(
    evaluateUnlockStep({ ...base, digits: [4, 5, 6] }, classicPuzzle).action,
    'repeat'
  );
  assert.equal(
    evaluateUnlockStep({ ...base, digits: [1, 2, 4] }, classicPuzzle).action,
    'wrong'
  );
  assert.equal(
    evaluateUnlockStep({ ...base, digits: [1, 2, 3] }, classicPuzzle).action,
    'win'
  );

  const ultimatePuzzle = { secret: [1, 1, 2], allowRepeats: true, oneShot: true };
  assert.equal(
    evaluateUnlockStep({ ...base, digits: [1, 1, 9] }, ultimatePuzzle).action,
    'confirm'
  );
  assert.equal(
    evaluateUnlockStep({ ...base, confirmUnlock: true, digits: [1, 1, 9] }, ultimatePuzzle).action,
    'lockdown'
  );
  assert.equal(
    evaluateUnlockStep({ ...base, confirmUnlock: true, digits: [1, 1, 2] }, ultimatePuzzle).action,
    'win'
  );
  assert.equal(
    evaluateUnlockStep({ ...base, lockedOut: true, digits: [1, 1, 2] }, ultimatePuzzle).action,
    'noop'
  );
});
