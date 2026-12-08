import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSnapshot,
  clearFreeplayBoard,
  DEFAULT_SETTINGS,
  evaluateUnlockStep,
  exportSaveCode,
  FREEPLAY_STORAGE_KEY,
  getEffectiveDifficulty,
  getModeStats,
  importSaveCode,
  loadCrackedCount,
  loadDailyStore,
  loadFreeplayBoard,
  loadPrefs,
  loadSettings,
  loadStats,
  loadTheme,
  MUTE_STORAGE_KEY,
  PREFS_STORAGE_KEY,
  recordDailyCompletion,
  recordModeWin,
  resetAllData,
  resetModeStreak,
  resolveTheme,
  saveCrackedCount,
  saveDailyStore,
  saveFreeplayBoard,
  savePrefs,
  saveSettings,
  saveStats,
  saveTheme,
  STATS_STORAGE_KEY,
  summarizeAllTimeStats,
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
    removeItem(k) {
      store.delete(k);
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

test('settings persistence, Base64 save export/import, checksum rejection, and resetAllData', () => {
  const src = createMemoryStorage();
  assert.deepEqual(loadSettings(src), DEFAULT_SETTINGS);

  saveSettings(src, {
    showTimer: false,
    hideDailyRating: true,
    haptics: false,
    reducedMotion: true,
    autoAdvance: false,
  });
  savePrefs(src, 4, 'redacted', 'hard');
  saveCrackedCount(src, 12);
  saveStats(src, { '4-redacted-hard': { cracked: 3, cleanCracked: 3, bestAttempts: 1, streak: 2 } });
  saveDailyStore(src, {
    entries: {
      '2026-12-06': { status: 'solved', score: 900 },
      '2026-12-07': { status: 'in_progress', attempts: 2 },
    },
    streak: 2,
    maxStreak: 2,
    lastSolvedDateKey: '2026-12-06',
    totalSolved: 2,
    bestScore: 900,
  });
  src.setItem(MUTE_STORAGE_KEY, 'true');

  // Migrating v1 daily store drops v1 in_progress entries while preserving completed history & stats
  const migrated = loadDailyStore(src);
  assert.equal(migrated.version, 2);
  assert.equal(migrated.entries['2026-12-06']?.status, 'solved');
  assert.equal(migrated.entries['2026-12-07'], undefined);
  assert.equal(migrated.streak, 2);
  assert.equal(migrated.totalSolved, 2);

  const code = exportSaveCode(src);
  assert.ok(code.startsWith('CTC1.'));

  const dest = createMemoryStorage();
  saveCrackedCount(dest, 1);

  // Reject tampered checksum without clobbering dest
  const badSig = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0');
  assert.equal(importSaveCode(dest, badSig).ok, false);
  assert.equal(loadCrackedCount(dest), 1);

  // Reject bad prefix without clobbering dest
  assert.equal(importSaveCode(dest, 'BAD1.abc.12345678').ok, false);
  assert.equal(loadCrackedCount(dest), 1);

  // Valid import restores all sections including hideDailyRating
  assert.deepEqual(importSaveCode(dest, code), { ok: true });
  assert.equal(loadCrackedCount(dest), 12);
  assert.deepEqual(loadPrefs(dest), { size: 4, mode: 'redacted', difficulty: 'hard' });
  assert.equal(loadSettings(dest).reducedMotion, true);
  assert.equal(loadSettings(dest).showTimer, false);
  assert.equal(loadSettings(dest).hideDailyRating, true);
  assert.equal(loadDailyStore(dest).bestScore, 900);
  assert.equal(dest.getItem(MUTE_STORAGE_KEY), 'true');

  // recordDailyCompletion keeps version: 2 so later in_progress entries survive loadDailyStore
  let completed = recordDailyCompletion(loadDailyStore(dest), '2026-12-07', '2026-12-07', {
    status: 'solved',
    score: 1000,
    digits: [1, 2, 3, 4],
  });
  assert.equal(completed.version, 2);
  completed = {
    ...completed,
    entries: {
      ...completed.entries,
      '2026-12-06': { status: 'in_progress', attempts: 1, digits: [4, 5, 6, 7] },
    },
  };
  saveDailyStore(dest, completed);
  assert.equal(loadDailyStore(dest).entries['2026-12-06']?.status, 'in_progress');

  // Corrupt entry fields inside daily store are sanitized instead of throwing on reload
  saveDailyStore(dest, {
    version: 2,
    entries: {
      '2026-12-07': {
        status: 'in_progress',
        digits: [99, 'bad'],
        testedAttempts: [{ digits: null, feedback: 'Wrong' }, { digits: [1, 2, 3, 4], feedback: 'Wrong' }],
        digitMarks: [[99, 'out'], [3, 'bad'], [2, 'in'], [4, 'in2']],
        tileMarks: [['0-2', 'out'], ['0-0', 'neutral'], ['1-1', 'in'], ['2-0', 'in2'], [5, 'out']],
        slotMarks: [['0-4', 'in2'], ['1-5', 'in']],
      },
      '2026-12-05': 'corrupt',
    },
  });
  const sanitized = loadDailyStore(dest);
  assert.deepEqual(sanitized.entries['2026-12-07'].digits, [0, 0, 0, 0]);
  assert.equal(sanitized.entries['2026-12-07'].testedAttempts.length, 1);
  assert.deepEqual(sanitized.entries['2026-12-07'].digitMarks, [[2, 'in'], [4, 'in2']]);
  assert.deepEqual(sanitized.entries['2026-12-07'].tileMarks, [['0-2', 'out'], ['0-0', 'neutral'], ['1-1', 'in']]);
  assert.deepEqual(sanitized.entries['2026-12-07'].slotMarks, [['1-5', 'in']]);
  assert.equal(sanitized.entries['2026-12-05'], undefined);

  // Importing a v1 save payload (no version field) drops v1 in_progress entries while keeping solved ones
  const v1Payload = Buffer.from(
    JSON.stringify({
      v: 1,
      daily: {
        entries: {
          '2026-12-06': { status: 'solved', score: 850 },
          '2026-12-07': { status: 'in_progress', attempts: 2 },
        },
        streak: 1,
        maxStreak: 1,
        totalSolved: 1,
        bestScore: 850,
      },
    })
  )
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const fnv1a = (s) => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  const v1Code = `CTC1.${v1Payload}.${fnv1a(v1Payload).toString(16).padStart(8, '0')}`;
  assert.deepEqual(importSaveCode(dest, v1Code), { ok: true });
  assert.equal(loadDailyStore(dest).entries['2026-12-06']?.status, 'solved');
  assert.equal(loadDailyStore(dest).entries['2026-12-07'], undefined);

  // resetAllData clears progress while preserving theme
  saveTheme(dest, 'dark');
  resetAllData(dest);
  assert.equal(loadCrackedCount(dest), 0);
  assert.equal(loadDailyStore(dest).totalSolved, 0);
  assert.equal(loadTheme(dest), 'dark');
});

test('summarizeAllTimeStats aggregates Daily, specialty, and Freeplay stats cleanly', () => {
  const empty = summarizeAllTimeStats(null, null, 0);
  assert.equal(empty.daily.played, 0);
  assert.equal(empty.daily.winRate, null);
  assert.equal(empty.freeplay.totalCracked, 0);
  assert.deepEqual(empty.freeplay.modes, []);

  const summary = summarizeAllTimeStats(
    {
      streak: 2,
      maxStreak: 3,
      bestScore: 1000,
      entries: {
        '2026-12-06': { status: 'solved', score: 1000, attempts: 1 },
        '2026-12-07': { status: 'solved', score: 800, attempts: 3 },
        '2026-12-08': { status: 'locked_out', score: 0, attempts: 5 },
        '2026-12-09': { status: 'in_progress', attempts: 1 },
      },
    },
    {
      '4-classic-hard': { cracked: 5, cleanCracked: 5, bestAttempts: 3, streak: 2 },
      '4-hard': { cracked: 1, cleanCracked: 1, bestAttempts: 4, streak: 0 },
      '3-ultimate-nightmare': { cracked: 2, cleanCracked: 2, bestAttempts: 1, streak: 1 },
    },
    7,
    (dateKey) =>
      dateKey === '2026-12-06'
        ? { id: 'ultimate', title: 'Sunday Ultimate' }
        : { id: 'classic', title: 'Classic Vault' }
  );

  assert.equal(summary.daily.solved, 2);
  assert.equal(summary.daily.lockedOut, 1);
  assert.equal(summary.daily.played, 3);
  assert.equal(summary.daily.winRate, 67);
  assert.equal(summary.daily.avgScore, 900);
  assert.equal(summary.daily.perfect, 1);
  assert.equal(summary.daily.avgAttempts, 2);
  assert.equal(summary.daily.bySpecialty.length, 2);
  assert.equal(summary.freeplay.totalCracked, 7);
  assert.equal(summary.freeplay.modes.length, 2);
  assert.equal(summary.freeplay.modes[0].key, '4-classic-hard');
});

test('Freeplay board persistence saves in-progress boards, drops finished/corrupt boards, and stays local-only', () => {
  const storage = createMemoryStorage();
  const sampleBoard = {
    size: 4,
    mode: 'ultimate',
    difficulty: 'nightmare',
    puzzle: {
      length: 4,
      mode: 'ultimate',
      difficulty: 'nightmare',
      allowRepeats: true,
      hasLiar: true,
      oneShot: true,
      secret: [2, 5, 5, 8],
      liarIndex: 1,
      grade: { tier: 3, directRounds: 0, hypotheses: 0 },
      clues: [
        {
          digits: [2, 1, 3, 4],
          placed: 1,
          wrongPos: 0,
          total: 1,
          ambiguous: false,
          redactedIndex: 2,
          redactedIndices: [2],
          isLiar: false,
          truePlaced: 1,
          trueWrongPos: 0,
        },
        {
          digits: [9, 5, 0, 7],
          placed: 0,
          wrongPos: 0,
          total: 0,
          ambiguous: false,
          redactedIndex: null,
          isLiar: true,
          truePlaced: 1,
          trueWrongPos: 0,
        },
      ],
    },
    digits: [2, 0, 5, 8],
    attempts: 1,
    hintsUsed: 1,
    digitMarks: [[5, 'in2'], [9, 'out']],
    tileMarks: [['0-0', 'in']],
    slotMarks: [['1-5', 'in']],
    suspectedLiars: [1],
    testedAttempts: [{ digits: [1, 2, 3, 4], feedback: 'Wrong' }],
    revealedIndices: [0, 99, 0],
    hintText: 'Hint 1/1: Digit 1 is 2 (locked).',
  };

  saveFreeplayBoard(storage, sampleBoard);
  const loaded = loadFreeplayBoard(storage);
  assert.ok(loaded);
  assert.equal(loaded.size, 4);
  assert.equal(loaded.mode, 'ultimate');
  assert.deepEqual(loaded.puzzle.secret, [2, 5, 5, 8]);
  assert.deepEqual(loaded.puzzle.clues[0].redactedIndices, [2]);
  assert.deepEqual(loaded.digits, [2, 0, 5, 8]);
  assert.deepEqual(loaded.digitMarks, [[5, 'in2'], [9, 'out']]);
  assert.deepEqual(loaded.tileMarks, [['0-0', 'in']]);
  assert.deepEqual(loaded.slotMarks, [['1-5', 'in']]);
  assert.deepEqual(loaded.suspectedLiars, [1]);
  assert.deepEqual(loaded.revealedIndices, [0]);
  assert.equal(loaded.testedAttempts.length, 1);

  // Local-only: excluded from cloud snapshot and CTC1 save codes
  const snap = buildSnapshot(storage);
  assert.equal('freeplay' in snap, false);
  assert.equal('freeplayBoard' in snap, false);

  // Finished boards clear the saved entry
  saveFreeplayBoard(storage, { ...sampleBoard, unlocked: true });
  assert.equal(loadFreeplayBoard(storage), null);
  assert.equal(storage.getItem(FREEPLAY_STORAGE_KEY), null);

  saveFreeplayBoard(storage, sampleBoard);
  saveFreeplayBoard(storage, { ...sampleBoard, lockedOut: true });
  assert.equal(loadFreeplayBoard(storage), null);

  // Corrupt JSON or mismatched puzzle length returns null safely
  storage.setItem(FREEPLAY_STORAGE_KEY, '{not-json');
  assert.equal(loadFreeplayBoard(storage), null);
  saveFreeplayBoard(storage, { ...sampleBoard, size: 3 });
  assert.equal(loadFreeplayBoard(storage), null);

  // clearFreeplayBoard and resetAllData clear persisted board
  saveFreeplayBoard(storage, sampleBoard);
  clearFreeplayBoard(storage);
  assert.equal(loadFreeplayBoard(storage), null);

  saveFreeplayBoard(storage, sampleBoard);
  resetAllData(storage);
  assert.equal(loadFreeplayBoard(storage), null);
});
