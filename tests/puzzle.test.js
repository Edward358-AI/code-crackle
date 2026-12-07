import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateGuess,
  findSolutions,
  formatClueFeedback,
  generatePuzzle,
  getAllCodes,
  getHint,
} from '../src/puzzle.js';

test('getAllCodes returns expected permutation counts for 3 and 4 digits', () => {
  assert.equal(getAllCodes(3).length, 720);
  assert.equal(getAllCodes(4).length, 5040);
});

test('screenshot reference clues resolve uniquely to [1, 7, 3]', () => {
  const clues = [
    { digits: [1, 6, 8], placed: 1, wrongPos: 0 },
    { digits: [9, 6, 7], placed: 0, wrongPos: 1 },
    { digits: [6, 3, 1], placed: 0, wrongPos: 2 },
    { digits: [5, 9, 0], placed: 0, wrongPos: 0 },
  ];

  const solutions = findSolutions(clues, 3);
  assert.deepEqual(solutions, [[1, 7, 3]]);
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
});

test('formatClueFeedback formats feedback strings cleanly', () => {
  assert.equal(formatClueFeedback({ placed: 0, wrongPos: 0 }), 'None right');
  assert.equal(formatClueFeedback({ placed: 1, wrongPos: 0 }), '1 placed, 0 wrong pos');
  assert.equal(formatClueFeedback({ placed: 0, wrongPos: 2 }), '0 placed, 2 wrong pos');
});

function assertValidPuzzleBatch(length, count, minClues, maxClues) {
  for (let i = 0; i < count; i++) {
    const puzzle = generatePuzzle(length);

    assert.equal(puzzle.length, length);
    assert.equal(puzzle.secret.length, length);
    assert.equal(new Set(puzzle.secret).size, length, 'secret must have distinct digits');
    for (const d of puzzle.secret) {
      assert.ok(Number.isInteger(d) && d >= 0 && d <= 9);
    }

    assert.ok(
      puzzle.clues.length >= minClues && puzzle.clues.length <= maxClues,
      `expected clue count in [${minClues}, ${maxClues}], got ${puzzle.clues.length}`
    );

    for (const clue of puzzle.clues) {
      assert.equal(clue.digits.length, length);
      assert.equal(new Set(clue.digits).size, length, 'clue must have distinct digits');
      assert.notDeepEqual(clue.digits, puzzle.secret, 'clue must not equal secret');
      const expected = evaluateGuess(puzzle.secret, clue.digits);
      assert.equal(clue.placed, expected.placed);
      assert.equal(clue.wrongPos, expected.wrongPos);
    }

    const solutions = findSolutions(puzzle.clues, length);
    assert.deepEqual(solutions, [puzzle.secret], 'puzzle must have a unique solution');

    // Non-redundancy: removing any single clue must leave multiple solutions
    for (let idx = 0; idx < puzzle.clues.length; idx++) {
      const without = puzzle.clues.filter((_, j) => j !== idx);
      const altSolutions = findSolutions(without, length);
      assert.ok(
        altSolutions.length > 1,
        `clue ${idx} was redundant for ${length}-digit puzzle`
      );
    }
  }
}

test('generatePuzzle produces valid unique, non-redundant 3-digit puzzles', () => {
  assertValidPuzzleBatch(3, 50, 3, 5);
});

test('generatePuzzle produces valid unique, non-redundant 4-digit puzzles', () => {
  assertValidPuzzleBatch(4, 30, 4, 6);
});

test('getHint reveals mismatched positions first and returns null when all revealed', () => {
  const secret = [4, 2, 9];
  const guess = [4, 0, 0];

  const first = getHint(secret, guess, []);
  assert.deepEqual(first, { index: 1, digit: 2 });

  const second = getHint(secret, [4, 2, 0], [1]);
  assert.deepEqual(second, { index: 2, digit: 9 });

  const third = getHint(secret, [4, 2, 9], [1, 2]);
  assert.deepEqual(third, { index: 0, digit: 4 });

  const done = getHint(secret, [4, 2, 9], [0, 1, 2]);
  assert.equal(done, null);
});
