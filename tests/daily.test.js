import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDailyScore,
  DAILY_EPOCH,
  DAILY_SEED_VERSION,
  findDailySolutions,
  formatElapsed,
  formatLocalDateKey,
  formatShareText,
  formatStars,
  generateDailyPuzzle,
  getArchiveDateKeys,
  getPreviousDateKey,
  getTargetDailyStars,
  getVaultNumber,
  getWeeklyWildcards,
  matchesVaultRule,
  MAX_DAILY_ATTEMPTS,
  parseDateKeyUtcMs,
  WILDCARD_IDS,
} from '../src/daily.js';
import { evaluateGuess, getRedactedIndices } from '../src/puzzle.js';
import { evaluateDailyUnlockStep, recordDailyCompletion } from '../src/state.js';

function addDays(dateKey, offset) {
  const ms = parseDateKeyUtcMs(dateKey) + offset * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

test('epoch, vault numbering, archive list, and date helpers match spec', () => {
  assert.equal(DAILY_EPOCH, '2026-12-06');
  assert.equal(DAILY_SEED_VERSION, 2);
  assert.equal(getVaultNumber('2026-12-06'), 1);
  assert.equal(getVaultNumber('2026-12-07'), 2);
  assert.equal(getPreviousDateKey('2026-12-07'), '2026-12-06');
  assert.deepEqual(getArchiveDateKeys('2026-12-06'), []);
  assert.deepEqual(getArchiveDateKeys('2026-12-07'), ['2026-12-06']);
  assert.match(formatLocalDateKey(new Date(2026, 11, 7)), /^2026-12-07$/);
  assert.equal(formatStars(3), '★★★☆☆');
});

test('generateDailyPuzzle v2 is deterministic and weekly wildcards pick 2 distinct specialties', () => {
  const first = generateDailyPuzzle('2026-12-07');
  const second = generateDailyPuzzle('2026-12-07');
  assert.deepEqual(first, second);
  assert.equal(first.vaultNumber, 2);
  assert.equal(first.seedVersion, 2);
  assert.equal(first.schedule.day, 'Mon');
  assert.equal(first.schedule.id, 'classic');

  const wc = getWeeklyWildcards('2026-12-07');
  assert.notEqual(wc.fri, wc.sat);
  assert.ok(WILDCARD_IDS.includes(wc.fri));
  assert.ok(WILDCARD_IDS.includes(wc.sat));
});

test('6-week span hits all 5 anchors and all 5 wildcard specialties with unique base solutions + 4 honest bonus clues', () => {
  const seen = new Set();

  for (let d = 0; d < 42; d++) {
    const dateKey = addDays(DAILY_EPOCH, d);
    const daily = generateDailyPuzzle(dateKey);
    const { puzzle, bonusClues, schedule, rule, stars } = daily;

    seen.add(schedule.id);
    assert.equal(puzzle.length, 4);
    assert.equal(bonusClues.length, 4);
    assert.ok(stars >= 1 && stars <= 5);
    assert.ok(puzzle.clues.length >= 3, `expected >= 3 clues on ${dateKey}`);
    assert.ok(matchesVaultRule(puzzle.secret, rule), `secret failed rule on ${dateKey}`);

    // Must be uniquely solvable from M+0 initial clues + stated rule alone
    const baseSolutions = findDailySolutions(puzzle);
    assert.deepEqual(
      baseSolutions,
      [puzzle.secret],
      `base puzzle failed uniqueness on ${dateKey} (${schedule.id}: ${rule.summary})`
    );

    // Specialty-specific structural invariants
    if (schedule.id === 'zerolock') {
      assert.ok(puzzle.clues.every((c) => c.placed === 0));
    } else if (schedule.id === 'twin') {
      assert.equal(new Set(puzzle.secret).size, 3);
    } else if (schedule.id === 'blackout') {
      const qCount = puzzle.clues.reduce((sum, c) => sum + getRedactedIndices(c).length, 0);
      assert.ok(qCount >= 2, `blackout expected >= 2 '?' on ${dateKey}`);
    } else if (schedule.id === 'blindfold') {
      assert.ok(puzzle.clues.every((c) => c.ambiguous));
      assert.ok(
        puzzle.secret[0] < puzzle.secret[1] &&
          puzzle.secret[1] < puzzle.secret[2] &&
          puzzle.secret[2] < puzzle.secret[3]
      );
    }

    // Verify all 4 bonus clues are honest and keep solution unique
    for (let i = 0; i < bonusClues.length; i++) {
      const b = bonusClues[i];
      const expected = evaluateGuess(puzzle.secret, b.digits);
      assert.equal(b.placed, expected.placed);
      assert.equal(b.wrongPos, expected.wrongPos);
      assert.equal(b.isLiar, false);

      const sols = findDailySolutions({
        ...puzzle,
        clues: [...puzzle.clues, ...bonusClues.slice(0, i + 1)],
      });
      assert.deepEqual(sols, [puzzle.secret]);
    }
  }

  for (const id of ['classic', 'repeats', 'redacted', 'liar', 'ultimate', ...WILDCARD_IDS]) {
    assert.ok(seen.has(id), `expected ${id} to appear within 42 days`);
  }
});

test('star difficulty curve varies across days and prevents back-to-back 5-star vaults', () => {
  const starCounts = new Set();
  let prevTarget = 0;
  let prevActual = 0;

  for (let d = 0; d < 90; d++) {
    const dateKey = addDays(DAILY_EPOCH, d);
    const target = getTargetDailyStars(dateKey);
    starCounts.add(target);
    assert.ok(target >= 1 && target <= 5);
    assert.ok(!(prevTarget === 5 && target === 5), `back-to-back 5 target on ${dateKey}`);
    prevTarget = target;

    if (d < 35) {
      const actual = generateDailyPuzzle(dateKey).stars;
      assert.ok(!(prevActual === 5 && actual === 5), `back-to-back 5 actual on ${dateKey}`);
      prevActual = actual;
    }
  }

  assert.ok(starCounts.size >= 4, 'expected weighted curve to span star tiers');
});

test('computeDailyScore, ranks, and spoiler-free formatShareText include stars cleanly', () => {
  assert.deepEqual(computeDailyScore({ solved: true, bonusRevealed: 0, wrongAttempts: 0 }), {
    score: 1000,
    rank: 'Grandmaster',
  });
  assert.deepEqual(computeDailyScore({ solved: true, bonusRevealed: 1, wrongAttempts: 0 }), {
    score: 900,
    rank: 'Master',
  });
  assert.deepEqual(computeDailyScore({ solved: true, bonusRevealed: 4, wrongAttempts: 4 }), {
    score: 50,
    rank: 'Cracked',
  });
  assert.deepEqual(computeDailyScore({ solved: false, bonusRevealed: 0, wrongAttempts: 5 }), {
    score: 0,
    rank: 'Locked Out',
  });
  assert.equal(formatElapsed(78), '1:18');

  const text = formatShareText({
    vaultNumber: 2,
    schedule: { day: 'Mon', title: 'Classic Vault' },
    stars: 4,
    score: 900,
    rank: 'Master',
    bonusRevealed: 1,
    attempts: 2,
    solved: true,
    elapsedSeconds: 78,
    streak: 3,
    isArchive: false,
  });
  assert.match(text, /Daily #2/);
  assert.match(text, /★★★★☆/);
  assert.match(text, /900\/1000 \(Master\)/);
  assert.match(text, /🟨⬜⬜⬜ \(1\/4\)/);
  assert.match(text, /Streak: 3/);
});

test('recordDailyCompletion updates live consecutive streak without letting archive runs alter streak', () => {
  let store = {
    version: DAILY_SEED_VERSION,
    entries: {},
    streak: 0,
    maxStreak: 0,
    lastSolvedDateKey: null,
    totalSolved: 0,
    bestScore: 0,
  };

  store = recordDailyCompletion(store, '2026-12-06', '2026-12-06', {
    status: 'solved',
    score: 850,
  });
  assert.equal(store.streak, 1);
  assert.equal(store.totalSolved, 1);

  // Solving an archive entry on a later day must NOT touch live streak
  store = recordDailyCompletion(store, '2026-12-04', '2026-12-07', {
    status: 'solved',
    score: 950,
  });
  assert.equal(store.streak, 1);
  assert.equal(store.bestScore, 950);
  assert.equal(store.totalSolved, 2);

  // Solving today's live vault continues the consecutive streak
  store = recordDailyCompletion(store, '2026-12-07', '2026-12-07', {
    status: 'solved',
    score: 1000,
  });
  assert.equal(store.streak, 2);
  assert.equal(store.maxStreak, 2);
  assert.equal(store.bestScore, 1000);
});

test('evaluateDailyUnlockStep enforces guards and 5-attempt Vault Lockdown', () => {
  const dailyPuzzle = {
    puzzle: { length: 4, secret: [1, 2, 3, 4], allowRepeats: false },
  };
  assert.equal(MAX_DAILY_ATTEMPTS, 5);

  const dupe = evaluateDailyUnlockStep(
    { status: 'in_progress', digits: [1, 1, 2, 3], testedAttempts: [], attempts: 0 },
    dailyPuzzle
  );
  assert.equal(dupe.action, 'duplicate');

  const wrong4 = evaluateDailyUnlockStep(
    { status: 'in_progress', digits: [5, 6, 7, 8], testedAttempts: [], attempts: 3 },
    dailyPuzzle
  );
  assert.equal(wrong4.action, 'wrong');

  const lockdown5 = evaluateDailyUnlockStep(
    { status: 'in_progress', digits: [5, 6, 7, 9], testedAttempts: [], attempts: 4 },
    dailyPuzzle
  );
  assert.equal(lockdown5.action, 'lockdown');

  const win = evaluateDailyUnlockStep(
    { status: 'in_progress', digits: [1, 2, 3, 4], testedAttempts: [], attempts: 4 },
    dailyPuzzle
  );
  assert.equal(win.action, 'win');
});
