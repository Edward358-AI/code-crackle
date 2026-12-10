import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeDailyScore,
  DAILY_EPOCH,
  DAILY_SEED_VERSION,
  DAILY_STAR_CALIBRATION_START,
  DAILY_TIME_ZONE,
  findDailySolutions,
  formatElapsed,
  formatLocalDateKey,
  formatPacificDateKey,
  formatShareText,
  formatStars,
  generateDailyPuzzle,
  getArchiveDateKeys,
  getNextDateKey,
  getPreviousDateKey,
  getScheduleForDate,
  getSecondsUntilPacificMidnight,
  getTargetDailyStars,
  getVaultNumber,
  getWeeklyWildcards,
  matchesVaultRule,
  MAX_DAILY_ATTEMPTS,
  parseDateKeyUtcMs,
  WILDCARD_IDS,
} from '../src/daily.js';
import { analyzeClassicHardBoard, evaluateGuess, findSolutions, getRedactedIndices, hasUniqueSolution } from '../src/puzzle.js';
import { evaluateDailyUnlockStep, recordDailyCompletion } from '../src/state.js';
import { createDailiesHandler } from '../api/dailies.js';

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
    if (schedule.id === 'liar') {
      assert.equal(puzzle.hasLiar, true);
      assert.ok(puzzle.clues.every((c) => !c.ambiguous), `liar vault expected 0 ambiguous clues on ${dateKey}`);
    } else if (schedule.id === 'zerolock') {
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
  assert.match(text, /^Code Crackle Daily #2/);
  assert.match(text, /★★★★☆/);
  assert.match(text, /900\/1000 \(Master\)/);
  assert.match(text, /1:18/);
  assert.match(text, /🟨⬜⬜⬜ \(1\/4\)/);
  assert.match(text, /Streak: 3/);
  assert.match(text, /^https:\/\/codecrackle\.app$/m);

  const noTimerText = formatShareText({
    vaultNumber: 2,
    schedule: { day: 'Mon', title: 'Classic Vault' },
    stars: 4,
    score: 900,
    rank: 'Master',
    bonusRevealed: 1,
    attempts: 2,
    solved: true,
    elapsedSeconds: 78,
    includeTimer: false,
    streak: 3,
    isArchive: false,
  });
  assert.doesNotMatch(noTimerText, /1:18/);
  assert.match(noTimerText, /900\/1000 \(Master\) · 2 tries$/m);
  assert.match(noTimerText, /^https:\/\/codecrackle\.app$/m);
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

test('US Pacific helpers handle PST/PDT cutovers and DST midnight transitions', () => {
  assert.equal(DAILY_TIME_ZONE, 'America/Los_Angeles');
  assert.equal(getNextDateKey('2026-12-07'), '2026-12-08');

  // PST (UTC-8): 07:59:59Z on Dec 8 is still 23:59:59 PT on Dec 7
  assert.equal(formatPacificDateKey(new Date('2026-12-08T07:59:59Z')), '2026-12-07');
  assert.equal(formatPacificDateKey(new Date('2026-12-08T08:00:00Z')), '2026-12-08');

  // PDT (UTC-7): 06:59:59Z on Jul 8 is still 23:59:59 PT on Jul 7
  assert.equal(formatPacificDateKey(new Date('2026-07-08T06:59:59Z')), '2026-07-07');
  assert.equal(formatPacificDateKey(new Date('2026-07-08T07:00:00Z')), '2026-07-08');

  // Exact countdown seconds: 1s before Pacific midnight in PST and PDT
  assert.equal(getSecondsUntilPacificMidnight(new Date('2026-12-08T07:59:59Z')), 1);
  assert.equal(getSecondsUntilPacificMidnight(new Date('2026-07-08T06:59:59Z')), 1);

  // Spring forward 2026-03-08: 00:00 PST (08:00Z) to next midnight PDT (2026-03-09T07:00Z) is 23h
  assert.equal(getSecondsUntilPacificMidnight(new Date('2026-03-08T08:00:00Z')), 23 * 3600);
  // Fall back 2026-11-01: 00:00 PDT (07:00Z) to next midnight PST (2026-11-02T08:00Z) is 25h
  assert.equal(getSecondsUntilPacificMidnight(new Date('2026-11-01T07:00:00Z')), 25 * 3600);
});

test('generateDailyPuzzle supports optional seedSalt and blockFiveStar cap', () => {
  const plain = generateDailyPuzzle('2026-12-07');
  const salted = generateDailyPuzzle('2026-12-07', { seedSalt: 'test-salt' });
  assert.notDeepEqual(salted.puzzle.secret, plain.puzzle.secret);
  assert.deepEqual(findDailySolutions(salted.puzzle), [salted.puzzle.secret]);

  // 2026-12-11 normally yields 5*; blockFiveStar must clamp it cleanly to <= 4
  const uncapped = generateDailyPuzzle('2026-12-11');
  const capped = generateDailyPuzzle('2026-12-11', { blockFiveStar: true });
  assert.equal(uncapped.stars, 5);
  assert.ok(capped.stars <= 4);
});

test('pre-published manifest public/data/dailies.json is valid and uniquely solvable', () => {
  const manifestUrl = new URL('../public/data/dailies.json', import.meta.url);
  const manifest = JSON.parse(fs.readFileSync(manifestUrl, 'utf8'));

  assert.equal(manifest.version, DAILY_SEED_VERSION);
  assert.equal(manifest.timeZone, DAILY_TIME_ZONE);
  assert.equal(manifest.epoch, DAILY_EPOCH);
  assert.ok(manifest.vaults['2026-12-06'], 'expected epoch vault 2026-12-06');
  assert.ok(manifest.vaults['2026-12-07'], 'expected vault 2026-12-07');

  for (const [dateKey, entry] of Object.entries(manifest.vaults)) {
    assert.equal(entry.dateKey, dateKey);
    assert.ok(matchesVaultRule(entry.puzzle.secret, entry.rule));
    assert.deepEqual(findDailySolutions(entry.puzzle), [entry.puzzle.secret]);
  }
});

test('createDailiesHandler seeds Neon, generates Pacific today with s-maxage TTL, freezes DB rows, and falls back on error', async () => {
  const manifestUrl = new URL('../public/data/dailies.json', import.meta.url);
  const seedManifest = JSON.parse(fs.readFileSync(manifestUrl, 'utf8'));

  const tableRows = new Map();
  function mockSql(strings, ...values) {
    const text = strings.join(' ').replace(/\s+/g, ' ').trim();
    if (text.startsWith('CREATE TABLE IF NOT EXISTS daily_vaults')) {
      return Promise.resolve([]);
    }
    if (text.startsWith('SELECT date_key, payload FROM daily_vaults')) {
      const maxKey = values[0];
      const out = [];
      for (const [k, v] of [...tableRows.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (k <= maxKey) out.push({ date_key: k, payload: v });
      }
      return Promise.resolve(out);
    }
    if (text.startsWith('INSERT INTO daily_vaults')) {
      const [dateKey, rawJson] = values;
      if (text.includes('DO UPDATE') || !tableRows.has(dateKey)) {
        tableRows.set(dateKey, JSON.parse(rawJson));
      }
      return Promise.resolve([]);
    }
    throw new Error(`Unexpected SQL query: ${text}`);
  }

  let salt = 'secret-salt-v1';
  // 2026-12-10T08:05:00Z = 00:05:00 PST on 2026-12-10 -> 86100s until Pacific midnight
  const handler = createDailiesHandler({
    getSql: () => mockSql,
    hasDatabase: () => true,
    getSeedSalt: () => salt,
    now: () => new Date('2026-12-10T08:05:00Z'),
  });

  const res1 = await handler.GET();
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get('cache-control'), 'public, max-age=0, s-maxage=86100, must-revalidate');
  const body1 = await res1.json();
  assert.equal(body1.latestDateKey, '2026-12-10');
  assert.deepEqual(Object.keys(body1.vaults), ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);

  // Historical seed vaults must remain byte-for-byte identical
  assert.deepEqual(body1.vaults['2026-12-06'], seedManifest.vaults['2026-12-06']);
  assert.deepEqual(body1.vaults['2026-12-09'], seedManifest.vaults['2026-12-09']);

  // Newly generated 2026-12-10 vault must be uniquely solvable and stored in DB
  const dec10 = body1.vaults['2026-12-10'];
  assert.ok(matchesVaultRule(dec10.puzzle.secret, dec10.rule));
  assert.deepEqual(findDailySolutions(dec10.puzzle), [dec10.puzzle.secret]);
  assert.ok(tableRows.has('2026-12-10'));

  // Subsequent request must serve frozen DB row even if salt changes
  salt = 'different-salt-v2';
  const res2 = await handler.GET();
  const body2 = await res2.json();
  assert.deepEqual(body2.vaults['2026-12-10'], dec10);

  // Stale 2026-12-10 Liar Vault with ambiguous clues must self-heal in DB and freeze the pure-Liar replacement
  tableRows.set('2026-12-10', {
    ...dec10,
    puzzle: {
      ...dec10.puzzle,
      clues: dec10.puzzle.clues.map((c, idx) => (idx === 0 ? { ...c, ambiguous: true } : c)),
    },
  });
  const resRefresh = await handler.GET();
  const bodyRefresh = await resRefresh.json();
  const refreshedDec10 = bodyRefresh.vaults['2026-12-10'];
  assert.ok(refreshedDec10.puzzle.clues.every((c) => !c.ambiguous));
  assert.deepEqual(findDailySolutions(refreshedDec10.puzzle), [refreshedDec10.puzzle.secret]);
  salt = 'third-salt-v3';
  const bodyAfterRefresh = await (await handler.GET()).json();
  assert.deepEqual(bodyAfterRefresh.vaults['2026-12-10'], refreshedDec10);

  // DB failure must gracefully fall back with Cache-Control: no-store
  const fallbackHandler = createDailiesHandler({
    getSql: () => () => Promise.reject(new Error('Neon connection error')),
    hasDatabase: () => true,
    getSeedSalt: () => salt,
    now: () => new Date('2026-12-10T08:05:00Z'),
  });
  const origErr = console.error;
  console.error = () => {};
  try {
    const resErr = await fallbackHandler.GET();
    assert.equal(resErr.status, 200);
    assert.equal(resErr.headers.get('cache-control'), 'no-store');
    const bodyErr = await resErr.json();
    assert.equal(bodyErr.latestDateKey, '2026-12-10');
  } finally {
    console.error = origErr;
  }
});

test('calibrated high-star Daily Vaults (from 2026-12-10) avoid pairwise collapse and 3-hit spam while keeping pre-cutoff deterministic', () => {
  assert.equal(DAILY_STAR_CALIBRATION_START, '2026-12-10');

  const manifestUrl = new URL('../public/data/dailies.json', import.meta.url);
  const manifest = JSON.parse(fs.readFileSync(manifestUrl, 'utf8'));
  assert.deepEqual(generateDailyPuzzle('2026-12-06').puzzle, manifest.vaults['2026-12-06'].puzzle);
  assert.deepEqual(generateDailyPuzzle('2026-12-07').puzzle, manifest.vaults['2026-12-07'].puzzle);

  const distinctGraded = new Set(['classic', 'zerolock', 'redacted']);
  for (let d = 0; d < 60; d++) {
    const dateKey = addDays(DAILY_STAR_CALIBRATION_START, d);
    const daily = generateDailyPuzzle(dateKey);
    const { puzzle, schedule, stars } = daily;
    assert.deepEqual(findDailySolutions(puzzle), [puzzle.secret]);

    if (stars >= 4 && !puzzle.hasLiar && schedule.id !== 'blindfold') {
      const threeHits = puzzle.clues.filter((c) => c.placed + c.wrongPos === 3).length;
      assert.ok(threeHits <= 1, `expected <= 1 three-hit clue on ${dateKey} (${schedule.id} ${stars}*), got ${threeHits}`);

      if (distinctGraded.has(schedule.id)) {
        const analysis = analyzeClassicHardBoard(puzzle.clues, 4);
        assert.equal(
          analysis.pairDigitsSolved,
          false,
          `expected ${dateKey} (${schedule.id} ${stars}*) not to collapse under pairwise digit logic`
        );
      }
    }
  }
});

test('calibrated Blackout Vaults deliver 5-9 ? redactions with 1-3 double-? rows and unique solutions', () => {
  let blackoutCount = 0;
  for (let d = 0; d < 365; d++) {
    const dateKey = addDays(DAILY_STAR_CALIBRATION_START, d);
    if (getScheduleForDate(dateKey).id !== 'blackout') continue;
    blackoutCount++;
    const daily = generateDailyPuzzle(dateKey);
    const { puzzle, stars } = daily;
    assert.deepEqual(findDailySolutions(puzzle), [puzzle.secret]);
    assert.ok(puzzle.clues.length >= 4 && puzzle.clues.length <= 7, `blackout clues=${puzzle.clues.length} on ${dateKey}`);

    const perRow = puzzle.clues.map((c) => getRedactedIndices(c).length);
    const totalQ = perRow.reduce((a, b) => a + b, 0);
    const doubleRows = perRow.filter((n) => n >= 2).length;
    assert.ok(totalQ >= 5 && totalQ <= 9, `expected 5..9 '?' on ${dateKey}, got ${totalQ}`);
    assert.ok(doubleRows >= 1, `expected >= 1 double-'?' row on Blackout ${dateKey}`);
    if (stars >= 3) {
      assert.ok(totalQ >= 6, `expected >= 6 '?' on ${stars}* Blackout ${dateKey}, got ${totalQ}`);
      assert.ok(doubleRows >= 2, `expected >= 2 double-'?' rows on ${stars}* Blackout ${dateKey}`);
    }
    if (stars >= 4) {
      assert.ok(totalQ >= 7, `expected >= 7 '?' on ${stars}* Blackout ${dateKey}, got ${totalQ}`);
    }
    if (stars === 4) {
      assert.ok(doubleRows <= 2, `expected <= 2 double-'?' rows on 4* Blackout ${dateKey}, got ${doubleRows}`);
    }
  }
  assert.ok(blackoutCount >= 10, `expected >= 10 Blackout Vaults in 365d, got ${blackoutCount}`);
});

test('calibrated Blindfold Vaults eliminate 3-right spam on 3*+ and keep D1 < D2 < D3 < D4 uniqueness', () => {
  let blindfoldCount = 0;
  for (let d = 0; d < 365; d++) {
    const dateKey = addDays(DAILY_STAR_CALIBRATION_START, d);
    if (getScheduleForDate(dateKey).id !== 'blindfold') continue;
    blindfoldCount++;
    const daily = generateDailyPuzzle(dateKey);
    const { puzzle, stars } = daily;
    assert.deepEqual(findDailySolutions(puzzle), [puzzle.secret]);
    assert.ok(
      puzzle.secret[0] < puzzle.secret[1] &&
        puzzle.secret[1] < puzzle.secret[2] &&
        puzzle.secret[2] < puzzle.secret[3]
    );
    assert.ok(puzzle.clues.every((c) => c.ambiguous && (c.total ?? c.placed + c.wrongPos) <= 3));

    if (stars >= 3) {
      assert.ok(puzzle.clues.length >= 4 && puzzle.clues.length <= 7, `blindfold clues=${puzzle.clues.length} on ${dateKey}`);
      assert.ok(
        puzzle.clues.every((c) => (c.total ?? c.placed + c.wrongPos) <= 2),
        `expected zero 3-right clues on ${stars}* Blindfold ${dateKey}`
      );
    }
    if (stars >= 4) {
      assert.ok(puzzle.clues.length >= 5, `expected >= 5 clues on ${stars}* Blindfold ${dateKey}, got ${puzzle.clues.length}`);
    }
  }
  assert.ok(blindfoldCount >= 10, `expected >= 10 Blindfold Vaults in 365d, got ${blindfoldCount}`);
});

test('calibrated Rule Lock and Twin Lock require their stated specialty rule and 4-5* Ultimate stays unique', () => {
  assert.equal(matchesVaultRule([1, 4, 2, 3], { kind: 'splitbalance' }), true);
  assert.equal(matchesVaultRule([1, 4, 2, 5], { kind: 'splitbalance' }), false);
  assert.equal(matchesVaultRule([0, 4, 6, 2], { kind: 'div11' }), true);
  assert.equal(matchesVaultRule([0, 4, 6, 2], { kind: 'div6' }), true);
  assert.equal(matchesVaultRule([1, 2, 3, 5], { kind: 'div6' }), false);
  assert.equal(matchesVaultRule([2, 5, 7, 3], { kind: 'span', param: 5 }), true);
  assert.equal(matchesVaultRule([2, 5, 8, 3], { kind: 'span', param: 5 }), false);

  // Preserve current deterministic dates (e.g., Thu 2026-12-10 Liar Vault -> 0398)
  const dec10 = generateDailyPuzzle('2026-12-10');
  assert.deepEqual(dec10.puzzle.secret, [0, 3, 9, 8]);

  const stats = {
    checksum: { total: 0, needed: 0, highTotal: 0, highZeroPlaced: 0, highStrongLeverage: 0, highSweetSpot: 0 },
    twin: { total: 0, needed: 0 },
  };
  let ultimateCount = 0;

  for (let d = 0; d < 365; d++) {
    const dateKey = addDays(DAILY_STAR_CALIBRATION_START, d);
    const id = getScheduleForDate(dateKey).id;
    if (id !== 'checksum' && id !== 'twin' && id !== 'ultimate') continue;

    const daily = generateDailyPuzzle(dateKey);
    const { puzzle, rule, stars } = daily;
    assert.ok(matchesVaultRule(puzzle.secret, rule));
    assert.deepEqual(findDailySolutions(puzzle), [puzzle.secret]);

    if (id === 'checksum') {
      stats.checksum.total++;
      const unconstrainedSols = findSolutions(puzzle.clues, 4, { allowRepeats: false });
      const unconstrained = unconstrainedSols.length;
      const digitSets = new Set(unconstrainedSols.map((c) => [...c].sort().join(''))).size;
      if (unconstrained > 1) {
        stats.checksum.needed++;
      }
      if (stars >= 4) {
        stats.checksum.highTotal++;
        if (puzzle.clues.every((c) => c.placed === 0)) {
          stats.checksum.highZeroPlaced++;
        }
        const minExpected = ['parity', 'noconsec'].includes(rule.kind) ? 3 : 6;
        if (unconstrained >= minExpected) {
          stats.checksum.highStrongLeverage++;
        }
        if (puzzle.clues.length >= 4 && unconstrained <= 30 && digitSets <= 4) {
          stats.checksum.highSweetSpot++;
        }
      }
    } else if (id === 'twin') {
      stats.twin.total++;
      if (!hasUniqueSolution(puzzle.clues, 4, puzzle.allowRepeats)) {
        stats.twin.needed++;
      }
    } else {
      ultimateCount++;
    }
  }

  assert.ok(stats.checksum.total >= 10 && stats.twin.total >= 10);
  assert.ok(ultimateCount >= 40);
  assert.ok(
    stats.checksum.needed / stats.checksum.total >= 0.95,
    `expected >= 95% Rule Lock vaults to require rule, got ${stats.checksum.needed}/${stats.checksum.total}`
  );
  if (stats.checksum.highTotal > 0) {
    assert.equal(
      stats.checksum.highZeroPlaced,
      stats.checksum.highTotal,
      `expected all 4-5* Rule Lock vaults to have 0 placed clues`
    );
    assert.equal(
      stats.checksum.highStrongLeverage,
      stats.checksum.highTotal,
      `expected all 4-5* Rule Lock vaults to enforce strong rule leverage`
    );
    assert.equal(
      stats.checksum.highSweetSpot,
      stats.checksum.highTotal,
      `expected all 4-5* Rule Lock vaults to have >=4 clues, <=30 unconstrained, <=4 digit sets`
    );
  }
  assert.ok(
    stats.twin.needed / stats.twin.total >= 0.9,
    `expected >= 90% Twin Lock vaults to require rule, got ${stats.twin.needed}/${stats.twin.total}`
  );
});
