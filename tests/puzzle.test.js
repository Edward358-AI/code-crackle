import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allowsRepeatedDigits,
  analyzeClassicHardBoard,
  clueMatchesCode,
  DIFFICULTIES,
  evaluateGuess,
  findSolutions,
  formatAttemptFeedback,
  formatClueFeedback,
  formatTrueClueFeedback,
  generatePuzzle,
  getAllCodes,
  getHint,
  getMaxHints,
  gradePuzzle,
  hasLiarClue,
  isOneShotMode,
  MAX_HINTS_BY_DIFFICULTY,
  MAX_HINTS_PER_CODE,
  MODES,
} from '../src/puzzle.js';
import { mulberry32 } from '../src/daily.js';

test('mode and difficulty helpers match Section 2 export contract', () => {
  assert.deepEqual(MODES, ['classic', 'repeats', 'redacted', 'ultimate']);
  assert.deepEqual(DIFFICULTIES, ['easy', 'medium', 'hard', 'nightmare']);
  assert.deepEqual(MAX_HINTS_BY_DIFFICULTY, {
    easy: 2,
    medium: 1,
    hard: 0,
    nightmare: 0,
  });

  assert.equal(getMaxHints('easy'), 2);
  assert.equal(getMaxHints('medium'), 1);
  assert.equal(getMaxHints('hard'), 0);
  assert.equal(getMaxHints('nightmare'), 0);
  assert.equal(getMaxHints('easy', 'ultimate'), 0);

  assert.equal(allowsRepeatedDigits('classic'), false);
  assert.equal(allowsRepeatedDigits('redacted'), false);
  assert.equal(allowsRepeatedDigits('repeats'), true);
  assert.equal(allowsRepeatedDigits('ultimate'), true);

  assert.equal(isOneShotMode('hard', 'classic'), false);
  assert.equal(isOneShotMode('nightmare', 'classic'), true);
  assert.equal(isOneShotMode('easy', 'ultimate'), true);

  assert.equal(hasLiarClue('medium', 'repeats'), false);
  assert.equal(hasLiarClue('nightmare', 'redacted'), true);
  assert.equal(hasLiarClue('medium', 'ultimate'), true);
});

test('getAllCodes returns expected counts for distinct and repeated-digit spaces', () => {
  assert.equal(getAllCodes(3).length, 720);
  assert.equal(getAllCodes(4).length, 5040);
  assert.equal(getAllCodes(3, false).length, 720);
  assert.equal(getAllCodes(4, false).length, 5040);
  assert.equal(getAllCodes(3, true).length, 1000);
  assert.equal(getAllCodes(4, true).length, 10000);
  assert.equal(getAllCodes(3, true), getAllCodes(3, true));
});

test('screenshot reference clues resolve uniquely to [1, 7, 3] and grade as Tier 1', () => {
  const clues = [
    { digits: [1, 6, 8], placed: 1, wrongPos: 0 },
    { digits: [9, 6, 7], placed: 0, wrongPos: 1 },
    { digits: [6, 3, 1], placed: 0, wrongPos: 2 },
    { digits: [5, 9, 0], placed: 0, wrongPos: 0 },
  ];

  const solutions = findSolutions(clues, 3);
  assert.deepEqual(solutions, [[1, 7, 3]]);

  const grade = gradePuzzle(clues, 3);
  assert.equal(grade.tier, 1);
  assert.equal(grade.hypotheses, 0);
});

test('gradePuzzle uses wrongPos === 0 cross-position elimination and grades Tier 2 hard puzzles', () => {
  const wrongPosZeroClues = [
    { digits: [4, 5, 6], placed: 0, wrongPos: 0 },
    { digits: [7, 8, 9], placed: 0, wrongPos: 0 },
    { digits: [1, 2, 0], placed: 2, wrongPos: 0 },
    { digits: [3, 4, 5], placed: 0, wrongPos: 1 },
    { digits: [4, 3, 5], placed: 0, wrongPos: 1 },
  ];
  assert.deepEqual(findSolutions(wrongPosZeroClues, 3), [[1, 2, 3]]);
  assert.equal(gradePuzzle(wrongPosZeroClues, 3).tier, 1);

  const hardClues = [
    { digits: [1, 4, 8], placed: 1, wrongPos: 1 },
    { digits: [3, 1, 8], placed: 0, wrongPos: 1 },
    { digits: [9, 2, 0], placed: 0, wrongPos: 1 },
    { digits: [0, 1, 9], placed: 0, wrongPos: 1 },
  ];
  assert.deepEqual(findSolutions(hardClues, 3), [[2, 4, 1]]);
  const hardGrade = gradePuzzle(hardClues, 3);
  assert.ok(hardGrade.tier >= 2);
  assert.ok(hardGrade.hypotheses >= 1);
});

test('evaluateGuess handles exact, misplaced, none right, and repeated digits', () => {
  assert.deepEqual(evaluateGuess([1, 7, 3], [1, 7, 3]), { placed: 3, wrongPos: 0 });
  assert.deepEqual(evaluateGuess([1, 7, 3], [3, 1, 7]), { placed: 0, wrongPos: 3 });
  assert.deepEqual(evaluateGuess([1, 7, 3], [5, 9, 0]), { placed: 0, wrongPos: 0 });
  assert.deepEqual(evaluateGuess([1, 7, 3], [1, 6, 8]), { placed: 1, wrongPos: 0 });
  assert.deepEqual(evaluateGuess([1, 7, 3], [6, 3, 1]), { placed: 0, wrongPos: 2 });

  // Repeated digits in guess must not be double-counted
  assert.deepEqual(evaluateGuess([1, 7, 3], [1, 1, 1]), { placed: 1, wrongPos: 0 });
  assert.deepEqual(evaluateGuess([1, 7, 3], [7, 0, 7]), { placed: 0, wrongPos: 1 });
  assert.deepEqual(evaluateGuess([1, 7, 3], [3, 7, 7]), { placed: 1, wrongPos: 1 });
  assert.deepEqual(evaluateGuess([2, 2, 5], [2, 5, 2]), { placed: 1, wrongPos: 2 });
});

test('clueMatchesCode handles normal, ambiguous, and redacted clues with repeat rules', () => {
  // Ambiguous clue: total match
  const ambClue = { digits: [1, 2, 3], placed: 0, wrongPos: 2, total: 2, ambiguous: true };
  assert.equal(clueMatchesCode([1, 2, 9], ambClue, false), true);
  assert.equal(clueMatchesCode([3, 1, 9], ambClue, false), true);
  assert.equal(clueMatchesCode([1, 8, 9], ambClue, false), false);

  // Redacted clue with !allowRepeats: hidden digit cannot equal visible digits (1 or 2)
  const redClue = { digits: [1, 2, 9], placed: 3, wrongPos: 0, total: 3, redactedIndex: 2 };
  assert.equal(clueMatchesCode([1, 2, 7], redClue, false), true);
  assert.equal(clueMatchesCode([1, 2, 2], redClue, false), false);
  assert.equal(clueMatchesCode([1, 2, 2], redClue, true), true);

  // Double-redacted 4-digit clue: [1, 2, ?, ?]
  const doubleRedClue = { digits: [1, 2, 8, 9], placed: 2, wrongPos: 1, total: 3, redactedIndices: [2, 3] };
  assert.equal(clueMatchesCode([1, 2, 7, 3], doubleRedClue, false), true);
  assert.equal(clueMatchesCode([5, 6, 7, 8], doubleRedClue, false), false);

  // Under !allowRepeats, hidden digits cannot repeat visible digits or each other
  const doubleExact = { digits: [1, 2, 8, 9], placed: 4, wrongPos: 0, total: 4, redactedIndices: [2, 3] };
  assert.equal(clueMatchesCode([1, 2, 7, 3], doubleExact, false), true);
  assert.equal(clueMatchesCode([1, 2, 2, 7], doubleExact, false), false);
  assert.equal(clueMatchesCode([1, 2, 2, 7], doubleExact, true), true);
  assert.equal(clueMatchesCode([1, 2, 7, 7], doubleExact, false), false);
  assert.equal(clueMatchesCode([1, 2, 7, 7], doubleExact, true), true);
  const doubleAmb = { digits: [1, 2, 8, 9], placed: 2, wrongPos: 0, total: 2, ambiguous: true, redactedIndices: [2, 3] };
  assert.equal(clueMatchesCode([5, 6, 1, 2], doubleAmb, false), true);
  assert.equal(clueMatchesCode([1, 2, 3, 4], doubleAmb, false), true);
  assert.equal(clueMatchesCode([1, 2, 3, 4], { ...doubleAmb, total: 1 }, false), false);
});

test('formatClueFeedback, formatTrueClueFeedback, and formatAttemptFeedback format cleanly', () => {
  assert.equal(formatClueFeedback({ placed: 0, wrongPos: 0 }), 'None right');
  assert.equal(formatClueFeedback({ placed: 1, wrongPos: 0 }), '1 placed, 0 wrong pos');
  assert.equal(formatClueFeedback({ placed: 0, wrongPos: 2 }), '0 placed, 2 wrong pos');
  assert.equal(formatClueFeedback({ ambiguous: true, total: 2 }), '2 right');
  assert.equal(formatClueFeedback({ ambiguous: true, total: 0 }), 'None right');

  assert.equal(
    formatTrueClueFeedback({ placed: 1, wrongPos: 0, truePlaced: 0, trueWrongPos: 2, ambiguous: false }),
    '0 placed, 2 wrong pos'
  );
  assert.equal(
    formatTrueClueFeedback({ placed: 1, wrongPos: 0, truePlaced: 1, trueWrongPos: 1, ambiguous: true }),
    '2 right'
  );

  assert.equal(formatAttemptFeedback({ placed: 1, wrongPos: 0 }, 'easy'), '1 placed, 0 wrong pos');
  assert.equal(formatAttemptFeedback({ placed: 0, wrongPos: 0 }, 'medium'), 'None right');
  assert.equal(formatAttemptFeedback({ placed: 1, wrongPos: 2 }, 'medium'), '1 placed, 2 wrong pos');
  assert.equal(formatAttemptFeedback({ placed: 0, wrongPos: 0 }, 'hard'), 'Wrong');
  assert.equal(formatAttemptFeedback({ placed: 1, wrongPos: 2 }, 'nightmare', 'classic'), 'Wrong');
  assert.equal(formatAttemptFeedback({ placed: 1, wrongPos: 2 }, 'easy', 'ultimate'), 'Wrong');
});

function assertStandardPuzzleBatch(length, difficulty, mode, count, minClues, maxClues) {
  const allowRepeats = allowsRepeatedDigits(mode);
  const expectRedacted = mode === 'redacted';
  let sawRepeatSecret = false;

  for (let i = 0; i < count; i++) {
    const puzzle = generatePuzzle(length, difficulty, mode);

    assert.equal(puzzle.length, length);
    assert.equal(puzzle.mode, mode);
    assert.equal(puzzle.difficulty, difficulty);
    assert.equal(puzzle.allowRepeats, allowRepeats);
    assert.equal(puzzle.hasLiar, false);
    assert.equal(puzzle.oneShot, false);
    assert.equal(puzzle.liarIndex, null);
    assert.equal(puzzle.secret.length, length);

    if (new Set(puzzle.secret).size < length) sawRepeatSecret = true;
    if (!allowRepeats) {
      assert.equal(new Set(puzzle.secret).size, length, 'secret must have distinct digits');
    }
    for (const d of puzzle.secret) {
      assert.ok(Number.isInteger(d) && d >= 0 && d <= 9);
    }

    assert.ok(
      puzzle.clues.length >= minClues && puzzle.clues.length <= maxClues,
      `expected clue count in [${minClues}, ${maxClues}], got ${puzzle.clues.length}`
    );

    const shownDigits = new Set();
    let redactedCount = 0;
    for (const clue of puzzle.clues) {
      assert.equal(clue.digits.length, length);
      if (!allowRepeats) {
        assert.equal(new Set(clue.digits).size, length, 'clue must have distinct digits');
      }
      assert.notDeepEqual(clue.digits, puzzle.secret, 'clue must not equal secret');
      assert.equal(clue.isLiar, false);
      assert.equal(clue.ambiguous, false);
      assert.equal(clue.total, clue.placed + clue.wrongPos);
      assert.equal(clue.truePlaced, clue.placed);
      assert.equal(clue.trueWrongPos, clue.wrongPos);
      const expected = evaluateGuess(puzzle.secret, clue.digits);
      assert.equal(clue.placed, expected.placed);
      assert.equal(clue.wrongPos, expected.wrongPos);
      if (clue.redactedIndex !== null) {
        assert.ok(clue.redactedIndex >= 0 && clue.redactedIndex < length);
        redactedCount++;
      }
      for (const d of clue.digits) shownDigits.add(d);
    }

    if (expectRedacted) {
      if (length === 3) assert.equal(redactedCount, 1);
      else assert.ok(redactedCount >= 1 && redactedCount <= 2);
    } else {
      assert.equal(redactedCount, 0);
    }

    if (difficulty === 'easy') {
      if (mode === 'classic') {
        assert.ok(puzzle.secret.every((d) => shownDigits.has(d)));
        assert.equal(puzzle.grade.tier, 1, 'classic easy puzzles must be Tier 1');
      }
      assert.ok(puzzle.clues.some((c) => c.placed >= 1));
      assert.ok(puzzle.clues.some((c) => c.wrongPos >= 1));
    } else if (difficulty === 'medium') {
      if (mode === 'classic') {
        assert.ok(puzzle.secret.every((d) => shownDigits.has(d)));
        const maxHyp = length === 3 ? 4 : 6;
        assert.ok(puzzle.grade.tier <= 2 && puzzle.grade.hypotheses <= maxHyp);
      }
      for (const c of puzzle.clues) {
        assert.ok(c.placed > 0 || c.wrongPos > 0);
        assert.ok(c.placed < length - 1);
        assert.notEqual(c.placed + c.wrongPos, length);
      }
      assert.ok(puzzle.clues.some((c) => c.placed >= 1));
      assert.ok(puzzle.clues.some((c) => c.wrongPos >= 1));
    } else if (difficulty === 'hard') {
      for (const c of puzzle.clues) {
        assert.ok(c.placed > 0 || c.wrongPos > 0);
        assert.ok(c.placed <= 1);
        assert.notEqual(c.placed + c.wrongPos, length);
      }
      if (mode === 'classic') {
        const minHyp = length === 3 ? 4 : 6;
        assert.ok(puzzle.grade.tier >= 2 && puzzle.grade.hypotheses >= minHyp);
      }
    }

    const solutions = findSolutions(puzzle.clues, length, { allowRepeats });
    assert.deepEqual(solutions, [puzzle.secret], 'puzzle must have a unique solution');

    for (let idx = 0; idx < puzzle.clues.length; idx++) {
      const without = puzzle.clues.filter((_, j) => j !== idx);
      const altSolutions = findSolutions(without, length, { allowRepeats });
      assert.ok(
        altSolutions.length > 1,
        `clue ${idx} was redundant for ${length}-digit ${mode} ${difficulty}`
      );
    }
  }

  if (allowRepeats && count >= 20) {
    assert.ok(sawRepeatSecret, `expected repeated-digit secrets in ${length}d ${mode} ${difficulty}`);
  }
}

function assertNightmarePuzzleBatch(length, mode, count) {
  const allowRepeats = allowsRepeatedDigits(mode);
  const expectRedacted = mode === 'redacted' || mode === 'ultimate';

  for (let i = 0; i < count; i++) {
    const puzzle = generatePuzzle(length, mode === 'ultimate' ? 'easy' : 'nightmare', mode);

    assert.equal(puzzle.length, length);
    assert.equal(puzzle.mode, mode);
    assert.equal(puzzle.difficulty, 'nightmare');
    assert.equal(puzzle.allowRepeats, allowRepeats);
    assert.equal(puzzle.hasLiar, true);
    assert.equal(puzzle.oneShot, true);
    assert.ok(puzzle.liarIndex >= 0 && puzzle.liarIndex < puzzle.clues.length);
    if (!allowRepeats) {
      assert.equal(new Set(puzzle.secret).size, length);
    }

    let liarCount = 0;
    let ambCount = 0;
    let redactedCount = 0;

    puzzle.clues.forEach((clue, idx) => {
      assert.equal(clue.digits.length, length);
      if (!allowRepeats) {
        assert.equal(new Set(clue.digits).size, length);
      }
      assert.ok(clue.placed <= 1, 'nightmare clues must have placed <= 1');
      assert.ok(clue.placed + clue.wrongPos > 0, 'nightmare clues must not be None right');
      assert.ok(clue.placed + clue.wrongPos < length, 'nightmare clues must not be all right');

      const trueFb = evaluateGuess(puzzle.secret, clue.digits);
      assert.equal(clue.truePlaced, trueFb.placed);
      assert.equal(clue.trueWrongPos, trueFb.wrongPos);

      if (clue.isLiar) {
        liarCount++;
        assert.equal(idx, puzzle.liarIndex);
        if (clue.ambiguous) {
          assert.notEqual(clue.total, trueFb.placed + trueFb.wrongPos);
        } else {
          assert.ok(clue.placed !== trueFb.placed || clue.wrongPos !== trueFb.wrongPos);
        }
        assert.equal(clue.redactedIndex, null);
      } else {
        assert.equal(clue.placed, trueFb.placed);
        assert.equal(clue.wrongPos, trueFb.wrongPos);
      }

      if (clue.ambiguous) ambCount++;
      if (clue.redactedIndex !== null) redactedCount++;
    });

    assert.equal(liarCount, 1);
    assert.equal(ambCount, 2);
    if (expectRedacted) {
      if (length === 3) assert.equal(redactedCount, 1);
      else assert.ok(redactedCount >= 1 && redactedCount <= 2);
    } else {
      assert.equal(redactedCount, 0);
    }

    // Liar uniqueness invariant
    assert.equal(
      findSolutions(puzzle.clues, length, { allowRepeats, liarCount: 0 }).length,
      0,
      'nightmare puzzle must have 0 solutions with liarCount: 0'
    );
    assert.deepEqual(
      findSolutions(puzzle.clues, length, { allowRepeats, liarCount: 1 }),
      [puzzle.secret],
      'nightmare puzzle must resolve uniquely to [secret] with liarCount: 1'
    );

    // Honest clues must be non-redundant
    for (let idx = 0; idx < puzzle.clues.length; idx++) {
      if (idx === puzzle.liarIndex) continue;
      const without = puzzle.clues.filter((_, j) => j !== idx);
      const altSolutions = findSolutions(without, length, { allowRepeats, liarCount: 1 });
      assert.ok(
        altSolutions.length > 1,
        `honest clue ${idx} was redundant for ${length}-digit ${mode} nightmare`
      );
    }
  }
}

test('classic mode backward-compat easy, medium, and hard batches', () => {
  assertStandardPuzzleBatch(3, 'easy', 'classic', 20, 3, 5);
  assertStandardPuzzleBatch(4, 'easy', 'classic', 15, 4, 6);
  assertStandardPuzzleBatch(3, 'medium', 'classic', 30, 3, 5);
  assertStandardPuzzleBatch(4, 'medium', 'classic', 20, 4, 6);
  assertStandardPuzzleBatch(3, 'hard', 'classic', 20, 3, 6);
  assertStandardPuzzleBatch(4, 'hard', 'classic', 15, 4, 7);
});

test('repeats mode easy, medium, and hard batches allow repeated digits', () => {
  assertStandardPuzzleBatch(3, 'easy', 'repeats', 25, 3, 6);
  assertStandardPuzzleBatch(4, 'easy', 'repeats', 20, 4, 7);
  assertStandardPuzzleBatch(3, 'medium', 'repeats', 25, 3, 6);
  assertStandardPuzzleBatch(4, 'medium', 'repeats', 20, 4, 7);
  assertStandardPuzzleBatch(3, 'hard', 'repeats', 25, 3, 6);
  assertStandardPuzzleBatch(4, 'hard', 'repeats', 20, 4, 8);
});

test('redacted mode easy, medium, and hard batches preserve uniqueness across ? values', () => {
  assertStandardPuzzleBatch(3, 'easy', 'redacted', 15, 3, 5);
  assertStandardPuzzleBatch(4, 'easy', 'redacted', 15, 4, 6);
  assertStandardPuzzleBatch(3, 'medium', 'redacted', 15, 3, 5);
  assertStandardPuzzleBatch(4, 'medium', 'redacted', 15, 4, 6);
  assertStandardPuzzleBatch(3, 'hard', 'redacted', 15, 3, 6);
  assertStandardPuzzleBatch(4, 'hard', 'redacted', 15, 4, 7);
});

test('nightmare and ultimate modes enforce liar uniqueness, ambiguous clues, and redaction', () => {
  assertNightmarePuzzleBatch(3, 'classic', 15);
  assertNightmarePuzzleBatch(4, 'classic', 10);
  assertNightmarePuzzleBatch(3, 'repeats', 15);
  assertNightmarePuzzleBatch(4, 'repeats', 10);
  assertNightmarePuzzleBatch(3, 'redacted', 15);
  assertNightmarePuzzleBatch(4, 'redacted', 10);
  assertNightmarePuzzleBatch(3, 'ultimate', 15);
  assertNightmarePuzzleBatch(4, 'ultimate', 10);
});

test('generatePuzzle validates length, difficulty, and mode', () => {
  assert.throws(() => generatePuzzle(5, 'medium', 'classic'), /Unsupported padlock length/);
  assert.throws(() => generatePuzzle(3, 'extreme', 'classic'), /Unsupported difficulty/);
  assert.throws(() => generatePuzzle(3, 'medium', 'turbo'), /Unsupported mode/);
});

test('getHint reveals mismatched positions first and stops after MAX_HINTS_PER_CODE (2)', () => {
  assert.equal(MAX_HINTS_PER_CODE, 2);
  const secret = [4, 2, 9];
  const guess = [4, 0, 0];

  const first = getHint(secret, guess, []);
  assert.deepEqual(first, { index: 1, digit: 2 });

  const second = getHint(secret, [4, 2, 0], [1]);
  assert.deepEqual(second, { index: 2, digit: 9 });

  const capped = getHint(secret, [4, 2, 9], [1, 2]);
  assert.equal(capped, null);
});

test('4-digit ultimate enforces quiet 3-clue liar traps, ambiguous disguises, and plain rows', () => {
  const rng = mulberry32(424242);
  const allCodes = getAllCodes(4, true);
  let ambLiars = 0;
  let plainLiars = 0;
  let loudPlainLiars = 0;
  let plainRowSum = 0;

  for (let n = 0; n < 30; n++) {
    const puzzle = generatePuzzle(4, 'nightmare', 'ultimate', { rng });
    const liar = puzzle.clues[puzzle.liarIndex];
    const honest = puzzle.clues.filter((c) => !c.isLiar);

    plainRowSum += puzzle.clues.filter((c) => !c.ambiguous && c.redactedIndex === null).length;
    if (liar.ambiguous) {
      ambLiars++;
    } else {
      plainLiars++;
      if (liar.total === 3) loudPlainLiars++;
    }

    const liarMask = allCodes.map((code) => clueMatchesCode(code, liar, true));
    const honestMasks = honest.map((h) => allCodes.map((code) => clueMatchesCode(code, h, true)));

    for (let j = 0; j < honest.length; j++) {
      assert.ok(
        allCodes.some((_, k) => liarMask[k] && honestMasks[j][k]),
        `single-clue Move-1 contradiction on board ${n}, honest ${j}`
      );
    }

    let hasThreeClueTrap = false;
    for (let a = 0; a < honest.length && !hasThreeClueTrap; a++) {
      for (let b = a + 1; b < honest.length && !hasThreeClueTrap; b++) {
        if (!allCodes.some((_, k) => liarMask[k] && honestMasks[a][k] && honestMasks[b][k])) {
          hasThreeClueTrap = true;
        }
      }
    }
    assert.ok(hasThreeClueTrap, `expected 3-clue liar trap on board ${n}`);
  }

  assert.ok(ambLiars >= 1, `expected >= 1 ambiguous liar, got ${ambLiars}`);
  assert.ok(loudPlainLiars <= Math.ceil(plainLiars * 0.6), `too many 3-right plain liars: ${loudPlainLiars}/${plainLiars}`);
  assert.ok(plainRowSum / 30 >= 3, `expected >= 3 plain rows avg, got ${plainRowSum / 30}`);
});

test('analyzeClassicHardBoard and 30/45/25 Classic Hard profiles enforce interplay and strict rules', () => {
  // Pairwise-collapsible disjoint-sum board (secret 4261) vs multi-digit-set interplay board (secret 2185)
  const collapsibleBoard = [
    { digits: [0, 5, 1, 9], placed: 0, wrongPos: 1 },
    { digits: [5, 6, 4, 9], placed: 0, wrongPos: 2 },
    { digits: [6, 1, 9, 8], placed: 0, wrongPos: 2 },
    { digits: [3, 8, 9, 4], placed: 0, wrongPos: 1 },
    { digits: [3, 2, 4, 0], placed: 1, wrongPos: 1 },
  ];
  const collapsedAnalysis = analyzeClassicHardBoard(collapsibleBoard, 4);
  assert.equal(collapsedAnalysis.pairDigitsSolved, true);
  assert.equal(collapsedAnalysis.pairSolved, true);
  assert.equal(collapsedAnalysis.hasDisjointSum, true);
  assert.equal(collapsedAnalysis.tier, 'classic');

  const interplayBoard = [
    { digits: [5, 7, 3, 6], placed: 0, wrongPos: 1 },
    { digits: [8, 6, 2, 7], placed: 0, wrongPos: 2 },
    { digits: [1, 8, 9, 5], placed: 1, wrongPos: 2 },
    { digits: [7, 3, 4, 2], placed: 0, wrongPos: 1 },
    { digits: [1, 8, 4, 0], placed: 0, wrongPos: 2 },
  ];
  const interplayAnalysis = analyzeClassicHardBoard(interplayBoard, 4);
  assert.equal(interplayAnalysis.pairDigitsSolved, false);
  assert.equal(interplayAnalysis.multipleDigitSets, true);
  assert.equal(interplayAnalysis.hasDisjointSum, true);
  assert.equal(interplayAnalysis.tier, 'interplay');

  const rng = mulberry32(987654);
  for (const len of [3, 4]) {
    for (let i = 0; i < 10; i++) {
      const pInterplay = generatePuzzle(len, 'hard', 'classic', { rng, hardProfile: 'interplay' });
      assert.deepEqual(findSolutions(pInterplay.clues, len), [pInterplay.secret]);
      const aInter = analyzeClassicHardBoard(pInterplay.clues, len);
      assert.equal(aInter.pairDigitsSolved, false);
      assert.equal(aInter.multipleDigitSets, true);
      assert.ok(aInter.tier === 'interplay' || aInter.tier === 'strict');

      const pStrict = generatePuzzle(len, 'hard', 'classic', { rng, hardProfile: 'strict' });
      assert.deepEqual(findSolutions(pStrict.clues, len), [pStrict.secret]);
      const aStrict = analyzeClassicHardBoard(pStrict.clues, len);
      assert.equal(aStrict.pairDigitsSolved, false);
      assert.equal(aStrict.multipleDigitSets, true);
      assert.equal(aStrict.hasDisjointSum, false);
      assert.equal(aStrict.tightClues, true);
      assert.equal(aStrict.tier, 'strict');
    }
  }

  // Unforced Classic Hard rolls a mix of classic, interplay, and strict tiers under 50ms avg
  const counts = { classic: 0, interplay: 0, strict: 0 };
  const t0 = performance.now();
  const sampleSize = 60;
  for (let i = 0; i < sampleSize; i++) {
    const p = generatePuzzle(4, 'hard', 'classic', { rng });
    assert.deepEqual(findSolutions(p.clues, 4), [p.secret]);
    const analysis = analyzeClassicHardBoard(p.clues, 4);
    counts[analysis.tier]++;
  }
  const avgMs = (performance.now() - t0) / sampleSize;
  assert.ok(avgMs < 50, `expected 4-digit Classic Hard avg < 50ms, got ${avgMs.toFixed(2)}ms`);
  assert.ok(counts.interplay + counts.strict >= Math.floor(sampleSize * 0.55), `expected >= 55% interplay+strict, got ${JSON.stringify(counts)}`);
  assert.ok(counts.strict >= Math.floor(sampleSize * 0.10), `expected >= 10% strict, got ${JSON.stringify(counts)}`);
});

test('variety controls balance Easy anchors, Repeats secrets, Redacted secret hides, and 3d ambiguous liars', () => {
  const rng = mulberry32(20261208);

  // 1. Classic Easy includes both None-right anchor boards and anchorless Tier 1 boards
  let easyWithNR = 0;
  let easyWithoutNR = 0;
  for (let i = 0; i < 25; i++) {
    const p = generatePuzzle(3, 'easy', 'classic', { rng });
    assert.equal(p.grade.tier, 1);
    if (p.clues.some((c) => c.placed === 0 && c.wrongPos === 0)) easyWithNR++;
    else easyWithoutNR++;
  }
  assert.ok(easyWithNR >= 5 && easyWithoutNR >= 3, `expected Easy anchor mix, got with=${easyWithNR} without=${easyWithoutNR}`);

  // 2. Repeats Hard & 3d Ultimate surface >= 40% repeated-digit secrets while still keeping distinct secrets
  for (const [mode, diff] of [['repeats', 'hard'], ['ultimate', 'nightmare']]) {
    let repeatCount = 0;
    let distinctCount = 0;
    for (let i = 0; i < 25; i++) {
      const p = generatePuzzle(3, diff, mode, { rng });
      if (new Set(p.secret).size < 3) repeatCount++;
      else distinctCount++;
    }
    assert.ok(repeatCount >= 10, `expected >= 40% repeated secrets for 3d ${mode} ${diff}, got ${repeatCount}/25`);
    assert.ok(distinctCount >= 1, `expected >= 1 distinct secret for 3d ${mode} ${diff}`);
  }

  // 3. Redacted ? hides a secret digit >= 25% of redacted slots on Easy & Hard
  for (const len of [3, 4]) {
    for (const diff of ['easy', 'hard']) {
      let totalSlots = 0;
      let secretSlots = 0;
      for (let i = 0; i < 20; i++) {
        const p = generatePuzzle(len, diff, 'redacted', { rng });
        for (const c of p.clues) {
          if (c.redactedIndex !== null) {
            totalSlots++;
            if (p.secret.includes(c.digits[c.redactedIndex])) secretSlots++;
          }
        }
      }
      assert.ok(
        secretSlots / totalSlots >= 0.25,
        `expected >= 25% secret-hiding ? on ${len}d redacted ${diff}, got ${secretSlots}/${totalSlots}`
      );
    }
  }

  // 4. 3d Ultimate produces ambiguous liars regularly
  let ambLiars = 0;
  for (let i = 0; i < 30; i++) {
    const p = generatePuzzle(3, 'nightmare', 'ultimate', { rng });
    if (p.clues[p.liarIndex].ambiguous) ambLiars++;
  }
  assert.ok(ambLiars >= 3, `expected >= 3 ambiguous liars in 30 3d ultimate boards, got ${ambLiars}`);
});
