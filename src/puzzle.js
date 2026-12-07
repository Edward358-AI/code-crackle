const codeCache = new Map();

/**
 * Generate and memoize all distinct-digit codes of a given length (3 or 4).
 * Each code is an array of integers 0..9.
 */
export function getAllCodes(length) {
  if (codeCache.has(length)) {
    return codeCache.get(length);
  }

  const codes = [];
  const used = new Array(10).fill(false);
  const current = new Array(length);

  function backtrack(depth) {
    if (depth === length) {
      codes.push(current.slice());
      return;
    }
    for (let d = 0; d <= 9; d++) {
      if (used[d]) continue;
      used[d] = true;
      current[depth] = d;
      backtrack(depth + 1);
      used[d] = false;
    }
  }

  backtrack(0);
  codeCache.set(length, codes);
  return codes;
}

/**
 * Evaluate a guess against a secret code.
 * Counts exact position matches (`placed`) and correct digits in wrong positions (`wrongPos`).
 * Handles repeated digits in user guesses without double-counting.
 */
export function evaluateGuess(secret, guess) {
  if (secret.length !== guess.length) {
    throw new Error(`Length mismatch: secret=${secret.length}, guess=${guess.length}`);
  }

  let placed = 0;
  const secretFreq = new Array(10).fill(0);
  const guessFreq = new Array(10).fill(0);

  for (let i = 0; i < secret.length; i++) {
    if (secret[i] === guess[i]) {
      placed++;
    } else {
      secretFreq[secret[i]]++;
      guessFreq[guess[i]]++;
    }
  }

  let wrongPos = 0;
  for (let d = 0; d < 10; d++) {
    wrongPos += Math.min(secretFreq[d], guessFreq[d]);
  }

  return { placed, wrongPos };
}

/**
 * Format clue feedback to match the padlock UI wording.
 */
export function formatClueFeedback({ placed, wrongPos }) {
  if (placed === 0 && wrongPos === 0) {
    return 'None right';
  }
  return `${placed} placed, ${wrongPos} wrong pos`;
}

/**
 * Find all distinct-digit codes of `length` that satisfy every clue.
 */
export function findSolutions(clues, length) {
  const allCodes = getAllCodes(length);
  return allCodes.filter((candidate) =>
    clues.every((clue) => {
      const { placed, wrongPos } = evaluateGuess(candidate, clue.digits);
      return placed === clue.placed && wrongPos === clue.wrongPos;
    })
  );
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function codesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Prune redundant clues while maintaining a unique solution.
 */
function pruneClues(clues, length) {
  const kept = clues.slice();
  const indices = shuffleInPlace(kept.map((_, idx) => idx));

  // Iterate over original items via a reference set so index shifts don't skip clues.
  const candidatesToTest = indices.map((i) => kept[i]);
  for (const clue of candidatesToTest) {
    if (kept.length <= 2) break;
    const without = kept.filter((c) => c !== clue);
    if (findSolutions(without, length).length === 1) {
      const removeIdx = kept.indexOf(clue);
      if (removeIdx !== -1) {
        kept.splice(removeIdx, 1);
      }
    }
  }
  return kept;
}

/**
 * Generate a puzzle of length 3 or 4 with a guaranteed unique solution and non-redundant clues.
 */
export function generatePuzzle(length = 3) {
  if (length !== 3 && length !== 4) {
    throw new Error(`Unsupported padlock length: ${length}. Expected 3 or 4.`);
  }

  const allCodes = getAllCodes(length);
  const idealCount = length === 3 ? 4 : 5;
  const minAccepted = length === 3 ? 3 : 4;
  const maxAccepted = length === 3 ? 5 : 6;

  let fallbackPuzzle = null;

  for (let attempt = 0; attempt < 40; attempt++) {
    const secret = allCodes[Math.floor(Math.random() * allCodes.length)].slice();
    const secretSet = new Set(secret);
    const usedKeys = new Set([secret.join('')]);

    let remaining = allCodes;
    let clues = [];
    let hasNoneRight = false;

    // 85% chance of adding a "None right" anchor clue (narrows search space quickly).
    if (Math.random() < 0.85) {
      const disjointDigits = [];
      for (let d = 0; d <= 9; d++) {
        if (!secretSet.has(d)) disjointDigits.push(d);
      }
      shuffleInPlace(disjointDigits);
      const anchorDigits = disjointDigits.slice(0, length);
      usedKeys.add(anchorDigits.join(''));
      clues.push({ digits: anchorDigits, placed: 0, wrongPos: 0 });
      hasNoneRight = true;
      remaining = remaining.filter((code) => {
        const fb = evaluateGuess(code, anchorDigits);
        return fb.placed === 0 && fb.wrongPos === 0;
      });
    }

    while (remaining.length > 1 && clues.length < 7) {
      let bestCandidate = null;
      let bestFb = null;
      let bestScore = Infinity;

      const sampleSize = 80;
      const preferIntermediate = clues.length < idealCount - 1;
      const targetRemaining = Math.max(2, Math.round(remaining.length * 0.25));

      for (let s = 0; s < sampleSize; s++) {
        const candidate = allCodes[Math.floor(Math.random() * allCodes.length)];
        const key = candidate.join('');
        if (usedKeys.has(key)) continue;

        const fb = evaluateGuess(secret, candidate);
        if (fb.placed === length || fb.placed + fb.wrongPos === length) continue;
        if (hasNoneRight && fb.placed === 0 && fb.wrongPos === 0) continue;

        let matchCount = 0;
        for (let r = 0; r < remaining.length; r++) {
          const testFb = evaluateGuess(remaining[r], candidate);
          if (testFb.placed === fb.placed && testFb.wrongPos === fb.wrongPos) {
            matchCount++;
          }
        }

        if (matchCount === 0 || matchCount >= remaining.length) continue;

        let score;
        if (preferIntermediate) {
          score = matchCount > 1
            ? Math.abs(matchCount - targetRemaining)
            : 10000 + matchCount;
        } else {
          score = matchCount === 1 ? 0 : matchCount;
        }

        if (score < bestScore) {
          bestScore = score;
          bestCandidate = candidate;
          bestFb = fb;
          if (!preferIntermediate && matchCount === 1) break;
        }
      }

      // Fallback full scan if random sample didn't find a valid shrinking clue
      if (!bestCandidate) {
        for (let i = 0; i < allCodes.length; i++) {
          const candidate = allCodes[i];
          const key = candidate.join('');
          if (usedKeys.has(key)) continue;

          const fb = evaluateGuess(secret, candidate);
          if (fb.placed === length || fb.placed + fb.wrongPos === length) continue;
          if (hasNoneRight && fb.placed === 0 && fb.wrongPos === 0) continue;

          let matchCount = 0;
          for (let r = 0; r < remaining.length; r++) {
            const testFb = evaluateGuess(remaining[r], candidate);
            if (testFb.placed === fb.placed && testFb.wrongPos === fb.wrongPos) {
              matchCount++;
            }
          }

          if (matchCount > 0 && matchCount < remaining.length) {
            if (matchCount < bestScore) {
              bestScore = matchCount;
              bestCandidate = candidate;
              bestFb = fb;
              if (matchCount === 1) break;
            }
          }
        }
      }

      if (!bestCandidate) break;

      usedKeys.add(bestCandidate.join(''));
      if (bestFb.placed === 0 && bestFb.wrongPos === 0) {
        hasNoneRight = true;
      }
      clues.push({
        digits: bestCandidate.slice(),
        placed: bestFb.placed,
        wrongPos: bestFb.wrongPos,
      });

      remaining = remaining.filter((code) => {
        const testFb = evaluateGuess(code, bestCandidate);
        return testFb.placed === bestFb.placed && testFb.wrongPos === bestFb.wrongPos;
      });
    }

    if (remaining.length !== 1 || !codesEqual(remaining[0], secret)) {
      continue;
    }

    clues = pruneClues(clues, length);

    // Order clues: shuffle informative clues, place any "None right" clue at the bottom
    const nonZero = clues.filter((c) => c.placed > 0 || c.wrongPos > 0);
    const noneRight = clues.filter((c) => c.placed === 0 && c.wrongPos === 0);
    shuffleInPlace(nonZero);
    clues = [...nonZero, ...noneRight];

    const solutions = findSolutions(clues, length);
    if (solutions.length !== 1 || !codesEqual(solutions[0], secret)) {
      continue;
    }

    const puzzle = { length, secret, clues };
    if (!fallbackPuzzle && clues.length >= minAccepted && clues.length <= maxAccepted) {
      fallbackPuzzle = puzzle;
    }

    const strictMatch =
      length === 3
        ? clues.length === 4
        : clues.length >= 4 && clues.length <= 5;

    if (attempt < 20 && strictMatch) {
      return puzzle;
    }
    if (attempt >= 20 && clues.length >= minAccepted && clues.length <= maxAccepted) {
      return puzzle;
    }
  }

  if (fallbackPuzzle) {
    return fallbackPuzzle;
  }

  throw new Error(`Failed to generate a valid ${length}-digit puzzle`);
}

/**
 * Return the next helpful digit hint for an unrevealed position,
 * or null if all positions have been revealed.
 */
export function getHint(secret, currentGuess, revealedIndices = []) {
  const revealed = new Set(revealedIndices);
  const unrevealed = [];

  for (let i = 0; i < secret.length; i++) {
    if (!revealed.has(i)) {
      unrevealed.push(i);
    }
  }

  if (unrevealed.length === 0) {
    return null;
  }

  // Prefer a position where the current guess does not already match the secret
  const mismatched = unrevealed.filter((i) => currentGuess[i] !== secret[i]);
  const chosenIndex = mismatched.length > 0 ? mismatched[0] : unrevealed[0];

  return {
    index: chosenIndex,
    digit: secret[chosenIndex],
  };
}
