export const MODES = ['classic', 'repeats', 'redacted', 'ultimate'];
export const DIFFICULTIES = ['easy', 'medium', 'hard', 'nightmare'];
export const MAX_HINTS_PER_CODE = 2;
export const MAX_HINTS_BY_DIFFICULTY = {
  easy: 2,
  medium: 1,
  hard: 0,
  nightmare: 0,
};

export function getMaxHints(difficulty = 'medium', mode = 'classic') {
  if (mode === 'ultimate') return 0;
  return MAX_HINTS_BY_DIFFICULTY[difficulty] ?? MAX_HINTS_PER_CODE;
}

export function allowsRepeatedDigits(mode = 'classic') {
  return mode === 'repeats' || mode === 'ultimate';
}

export function isOneShotMode(difficulty = 'medium', mode = 'classic') {
  return difficulty === 'nightmare' || mode === 'ultimate';
}

export function hasLiarClue(difficulty = 'medium', mode = 'classic') {
  return isOneShotMode(difficulty, mode);
}

const codeCache = new Map();
const maskCache = new Map();
const digitMaskCache = new Map();

// Reusable scratch buffers to eliminate per-call allocations in hot loops
const SECRET_FREQ = new Int8Array(10);
const GUESS_FREQ = new Int8Array(10);
const CAND_FREQ = new Int8Array(10);
const REDACT_CODE_FREQ = new Int8Array(10);
const REDACT_VIS_FREQ = new Int8Array(10);

const POPCOUNT_10 = new Uint8Array(1024);
for (let m = 1; m < 1024; m++) {
  POPCOUNT_10[m] = POPCOUNT_10[m >> 1] + (m & 1);
}

function computeMask(digits) {
  let mask = 0;
  for (let i = 0; i < digits.length; i++) {
    mask |= 1 << digits[i];
  }
  return mask;
}

/**
 * Generate and memoize all codes of a given length (3 or 4).
 * Distinct digits by default (720 / 5,040), or with repeats when allowRepeats is true (1,000 / 10,000).
 */
export function getAllCodes(length, allowRepeats = false) {
  const cacheKey = `${length}-${allowRepeats ? 1 : 0}`;
  if (codeCache.has(cacheKey)) {
    return codeCache.get(cacheKey);
  }

  const codes = [];
  const masks = allowRepeats ? null : [];
  const used = allowRepeats ? null : new Uint8Array(10);
  const current = new Array(length);

  function backtrack(depth, mask) {
    if (depth === length) {
      codes.push(current.slice());
      if (masks) masks.push(mask);
      return;
    }
    for (let d = 0; d <= 9; d++) {
      if (used && used[d]) continue;
      if (used) used[d] = 1;
      current[depth] = d;
      backtrack(depth + 1, mask | (1 << d));
      if (used) used[d] = 0;
    }
  }

  backtrack(0, 0);
  codeCache.set(cacheKey, codes);
  if (masks) {
    maskCache.set(length, new Uint16Array(masks));
  }
  return codes;
}

function getCodeMasks(length) {
  if (!maskCache.has(length)) {
    getAllCodes(length, false);
  }
  return maskCache.get(length);
}

function getDigitMasks(length, allowRepeats) {
  if (!allowRepeats) return getCodeMasks(length);
  if (!digitMaskCache.has(length)) {
    const codes = getAllCodes(length, true);
    const masks = new Uint16Array(codes.length);
    for (let i = 0; i < codes.length; i++) masks[i] = computeMask(codes[i]);
    digitMaskCache.set(length, masks);
  }
  return digitMaskCache.get(length);
}

function evaluateDistinctPacked(a, maskA, b, maskB) {
  let placed = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) placed++;
  }
  const total = POPCOUNT_10[maskA & maskB];
  return (placed << 4) | (total - placed);
}

function evaluatePacked(secret, guess) {
  SECRET_FREQ.fill(0);
  GUESS_FREQ.fill(0);
  let placed = 0;
  for (let i = 0; i < secret.length; i++) {
    const s = secret[i];
    const g = guess[i];
    if (s === g) {
      placed++;
    } else {
      SECRET_FREQ[s]++;
      GUESS_FREQ[g]++;
    }
  }
  let wrongPos = 0;
  for (let d = 0; d < 10; d++) {
    const s = SECRET_FREQ[d];
    const g = GUESS_FREQ[d];
    wrongPos += s < g ? s : g;
  }
  return (placed << 4) | wrongPos;
}

function fillCandFreq(cand) {
  CAND_FREQ.fill(0);
  for (let i = 0; i < cand.length; i++) {
    CAND_FREQ[cand[i]]++;
  }
}

/**
 * Evaluate `code` against `cand` whose digit frequencies are already in `CAND_FREQ`,
 * avoiding any 10-element buffer clear per candidate check.
 */
function evaluateWithCandFreqPacked(code, cand) {
  let placed = 0;
  let total = 0;
  for (let i = 0; i < code.length; i++) {
    const d = code[i];
    if (d === cand[i]) placed++;
    let seen = 0;
    for (let j = 0; j < i; j++) {
      if (code[j] === d) seen++;
    }
    if (CAND_FREQ[d] > seen) total++;
  }
  return (placed << 4) | (total - placed);
}

/**
 * Evaluate a guess against a secret code.
 * Counts exact position matches (`placed`) and correct digits in wrong positions (`wrongPos`).
 * Uses reusable Int8Array(10) frequency buffers with zero per-call allocations.
 */
export function evaluateGuess(secret, guess) {
  if (secret.length !== guess.length) {
    throw new Error(`Length mismatch: secret=${secret.length}, guess=${guess.length}`);
  }
  const packed = evaluatePacked(secret, guess);
  return { placed: packed >> 4, wrongPos: packed & 15 };
}

function clueMatchesFeedback(placed, wrongPos, clue) {
  if (clue.ambiguous) {
    const target = clue.total ?? clue.placed + clue.wrongPos;
    return placed + wrongPos === target;
  }
  return placed === clue.placed && wrongPos === clue.wrongPos;
}

export function getRedactedIndices(clue) {
  if (Array.isArray(clue?.redactedIndices) && clue.redactedIndices.length > 0) {
    return clue.redactedIndices;
  }
  return Number.isInteger(clue?.redactedIndex) ? [clue.redactedIndex] : [];
}

/**
 * Check whether a candidate code satisfies a single clue (normal, ambiguous, or redacted).
 */
export function clueMatchesCode(code, clue, allowRepeats = false) {
  const rIndices = getRedactedIndices(clue);
  if (rIndices.length === 0) {
    const packed = evaluatePacked(code, clue.digits);
    return clueMatchesFeedback(packed >> 4, packed & 15, clue);
  }

  const len = code.length;
  const targetP = clue.placed;
  const targetW = clue.wrongPos;
  const targetT = clue.total ?? targetP + targetW;
  const amb = Boolean(clue.ambiguous);

  const r0 = rIndices[0];
  const r1 = rIndices.length > 1 ? rIndices[1] : -1;

  let basePlaced = 0;
  REDACT_CODE_FREQ.fill(0);
  REDACT_VIS_FREQ.fill(0);
  for (let i = 0; i < len; i++) {
    REDACT_CODE_FREQ[code[i]]++;
    if (i !== r0 && i !== r1) {
      const g = clue.digits[i];
      REDACT_VIS_FREQ[g]++;
      if (code[i] === g) basePlaced++;
    }
  }

  let baseTotal = 0;
  for (let d = 0; d < 10; d++) {
    const a = REDACT_CODE_FREQ[d];
    const b = REDACT_VIS_FREQ[d];
    baseTotal += a < b ? a : b;
  }

  if (rIndices.length === 2) {
    if (targetT < baseTotal || targetT > baseTotal + 2) return false;
    if (!amb && (targetP < basePlaced || targetP > basePlaced + 2)) return false;

    for (let d0 = 0; d0 < 10; d0++) {
      if (!allowRepeats && REDACT_VIS_FREQ[d0] > 0) continue;
      const p0 = basePlaced + (d0 === code[r0] ? 1 : 0);
      const t0 = baseTotal + (REDACT_VIS_FREQ[d0] < REDACT_CODE_FREQ[d0] ? 1 : 0);
      for (let d1 = 0; d1 < 10; d1++) {
        if (!allowRepeats && (d1 === d0 || REDACT_VIS_FREQ[d1] > 0)) continue;
        const p1 = p0 + (d1 === code[r1] ? 1 : 0);
        const vis1 = REDACT_VIS_FREQ[d1] + (d1 === d0 ? 1 : 0);
        const t1 = t0 + (vis1 < REDACT_CODE_FREQ[d1] ? 1 : 0);
        if (amb ? t1 === targetT : p1 === targetP && t1 - p1 === targetW) {
          return true;
        }
      }
    }
    return false;
  }

  const rIdx = r0;

  // Replacing '?' can only increase placed or total by 0 or 1
  if (targetT < baseTotal || targetT > baseTotal + 1) return false;
  if (!amb && (targetP < basePlaced || targetP > basePlaced + 1)) return false;

  const rDigit = code[rIdx];
  const canUseRDigit = allowRepeats || REDACT_VIS_FREQ[rDigit] === 0;
  if (canUseRDigit) {
    const p1 = basePlaced + 1;
    const t1 = baseTotal + (REDACT_VIS_FREQ[rDigit] < REDACT_CODE_FREQ[rDigit] ? 1 : 0);
    if (amb ? t1 === targetT : p1 === targetP && t1 - p1 === targetW) {
      return true;
    }
  }

  const needGain = amb
    ? baseTotal + 1 === targetT
    : basePlaced === targetP && baseTotal + 1 - basePlaced === targetW;
  if (needGain) {
    for (let d = 0; d < 10; d++) {
      if (d !== rDigit && REDACT_VIS_FREQ[d] < REDACT_CODE_FREQ[d] && (allowRepeats || REDACT_VIS_FREQ[d] === 0)) {
        return true;
      }
    }
  }

  const needSame = amb
    ? baseTotal === targetT
    : basePlaced === targetP && baseTotal - basePlaced === targetW;
  if (needSame) {
    for (let d = 0; d < 10; d++) {
      if (d !== rDigit && REDACT_VIS_FREQ[d] >= REDACT_CODE_FREQ[d] && (allowRepeats || REDACT_VIS_FREQ[d] === 0)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Format clue feedback to match the padlock UI wording.
 */
export function formatClueFeedback(clue) {
  if (clue.ambiguous) {
    const total = clue.total ?? clue.placed + clue.wrongPos;
    return total === 0 ? 'None right' : `${total} right`;
  }
  if (clue.placed === 0 && clue.wrongPos === 0) {
    return 'None right';
  }
  return `${clue.placed} placed, ${clue.wrongPos} wrong pos`;
}

/**
 * Format the true feedback of a clue (used to reveal a lying clue at round end).
 */
export function formatTrueClueFeedback(clue) {
  const placed = clue.truePlaced ?? clue.placed;
  const wrongPos = clue.trueWrongPos ?? clue.wrongPos;
  return formatClueFeedback({
    placed,
    wrongPos,
    total: placed + wrongPos,
    ambiguous: clue.ambiguous,
  });
}

/**
 * Format feedback for a wrong unlock attempt based on difficulty and mode.
 * Hard, Nightmare, and Ultimate hide digit-match counts.
 */
export function formatAttemptFeedback(result, difficulty = 'medium', mode = 'classic') {
  if (difficulty === 'hard' || difficulty === 'nightmare' || mode === 'ultimate') {
    return 'Wrong';
  }
  return formatClueFeedback(result);
}

function prepareCluesForSolver(clues, length, allowRepeats) {
  return clues.map((clue) => ({
    clue,
    isSimple: !clue.ambiguous && getRedactedIndices(clue).length === 0,
    isDistinct: !allowRepeats && new Set(clue.digits).size === length,
    mask: !allowRepeats ? computeMask(clue.digits) : 0,
  }));
}

function matchPreparedClue(candidate, candMask, entry, allowRepeats) {
  const { clue, isSimple, isDistinct, mask } = entry;
  if (isSimple) {
    const packed = isDistinct && candMask >= 0
      ? evaluateDistinctPacked(candidate, candMask, clue.digits, mask)
      : evaluatePacked(candidate, clue.digits);
    return (packed >> 4) === clue.placed && (packed & 15) === clue.wrongPos;
  }
  return clueMatchesCode(candidate, clue, allowRepeats);
}

/**
 * Find all codes of `length` matching exactly `clues.length - liarCount` clues.
 */
export function findSolutions(clues, length, options = {}) {
  const { allowRepeats = false, liarCount = 0, candidatePool = null } = options;
  const allCodes = candidatePool ?? getAllCodes(length, allowRepeats);
  const allMasks = !allowRepeats && !candidatePool ? getCodeMasks(length) : null;
  const prepared = prepareCluesForSolver(clues, length, allowRepeats);
  const targetMatches = clues.length - liarCount;
  const matches = [];

  for (let i = 0; i < allCodes.length; i++) {
    const candidate = allCodes[i];
    const candMask = allMasks ? allMasks[i] : -1;
    let matched = 0;
    let possible = true;

    for (let j = 0; j < prepared.length; j++) {
      if (matchPreparedClue(candidate, candMask, prepared[j], allowRepeats)) {
        matched++;
      }
      const remaining = prepared.length - j - 1;
      if (matched > targetMatches || matched + remaining < targetMatches) {
        possible = false;
        break;
      }
    }

    if (possible && matched === targetMatches) {
      matches.push(candidate);
    }
  }

  return matches;
}

export function hasUniqueSolution(clues, length, allowRepeats = false, candidatePool = null) {
  const allCodes = candidatePool ?? getAllCodes(length, allowRepeats);
  const allMasks = !allowRepeats && !candidatePool ? getCodeMasks(length) : null;
  const prepared = prepareCluesForSolver(clues, length, allowRepeats);
  let count = 0;

  for (let i = 0; i < allCodes.length; i++) {
    const candidate = allCodes[i];
    const candMask = allMasks ? allMasks[i] : -1;
    let ok = true;
    for (let j = 0; j < prepared.length; j++) {
      if (!matchPreparedClue(candidate, candMask, prepared[j], allowRepeats)) {
        ok = false;
        break;
      }
    }
    if (ok && ++count > 1) {
      return false;
    }
  }
  return count === 1;
}

/**
 * Deterministic human-deduction propagation pass over clues.
 * Returns contradiction state, solved flag, and narrowed candidate sets.
 */
function runDirectPropagation(
  clues,
  length,
  initPossible,
  initDefinite,
  initPosAllowed,
  initKnownPos,
  usePairwise = false
) {
  const possible = new Set(initPossible ?? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const definite = new Set(initDefinite ?? []);
  const posAllowed = initPosAllowed
    ? initPosAllowed.map((s) => new Set(s))
    : Array.from({ length }, () => new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
  const knownPos = initKnownPos ? initKnownPos.slice() : new Array(length).fill(null);

  function eliminateDigit(d) {
    let changed = false;
    if (possible.delete(d)) changed = true;
    for (let i = 0; i < length; i++) {
      if (posAllowed[i].delete(d)) changed = true;
    }
    return changed;
  }

  function setKnown(pos, d) {
    let changed = false;
    if (!possible.has(d) || !posAllowed[pos].has(d)) {
      return { changed: false, contradiction: true };
    }
    if (knownPos[pos] !== null && knownPos[pos] !== d) {
      return { changed: false, contradiction: true };
    }
    if (knownPos[pos] !== d) {
      knownPos[pos] = d;
      changed = true;
    }
    if (!definite.has(d)) {
      definite.add(d);
      changed = true;
    }
    for (const x of [...posAllowed[pos]]) {
      if (x !== d) {
        posAllowed[pos].delete(x);
        changed = true;
      }
    }
    for (let i = 0; i < length; i++) {
      if (i !== pos && posAllowed[i].delete(d)) {
        changed = true;
      }
    }
    return { changed, contradiction: false };
  }

  let rounds = 0;
  let changed = true;

  while (changed && rounds < 25) {
    changed = false;
    rounds++;

    for (const c of clues) {
      const total = c.placed + c.wrongPos;
      if (total === 0) {
        for (const d of c.digits) {
          if (definite.has(d)) return { contradiction: true };
          if (eliminateDigit(d)) changed = true;
        }
        continue;
      }

      const liveDigits = c.digits.filter((d) => possible.has(d));
      const defDigits = c.digits.filter((d) => definite.has(d));
      if (liveDigits.length < total || defDigits.length > total) {
        return { contradiction: true };
      }
      if (liveDigits.length === total) {
        for (const d of liveDigits) {
          if (!definite.has(d)) {
            definite.add(d);
            changed = true;
          }
        }
      }
      if (defDigits.length === total) {
        for (const d of c.digits) {
          if (!definite.has(d) && eliminateDigit(d)) {
            changed = true;
          }
        }
      }

      let knownPlaced = 0;
      const canPlaceIdx = [];
      for (let i = 0; i < length; i++) {
        const d = c.digits[i];
        if (knownPos[i] === d) {
          knownPlaced++;
        } else if (knownPos[i] === null && posAllowed[i].has(d)) {
          canPlaceIdx.push(i);
        }
      }

      const remPlaced = c.placed - knownPlaced;
      if (remPlaced < 0 || canPlaceIdx.length < remPlaced) {
        return { contradiction: true };
      }

      if (remPlaced === 0) {
        for (const i of canPlaceIdx) {
          if (posAllowed[i].delete(c.digits[i])) changed = true;
        }
      } else if (canPlaceIdx.length === remPlaced) {
        for (const i of canPlaceIdx) {
          const res = setKnown(i, c.digits[i]);
          if (res.contradiction) return { contradiction: true };
          if (res.changed) changed = true;
        }
      }

      // With distinct digits, 0 wrongPos means no clue digit can sit in any other slot
      if (c.wrongPos === 0) {
        for (let i = 0; i < length; i++) {
          const d = c.digits[i];
          for (let j = 0; j < length; j++) {
            if (j !== i && posAllowed[j].delete(d)) {
              changed = true;
            }
          }
        }
      }
    }

    if (usePairwise) {
      const clueSummary = (clue) => {
        const undecided = clue.digits.filter((d) => possible.has(d) && !definite.has(d));
        const remHits =
          clue.placed + clue.wrongPos - clue.digits.filter((d) => definite.has(d)).length;
        return { undecided, remHits, set: new Set(undecided) };
      };
      const commitPairDiff = (inDigits, outDigits) => {
        let mutated = false;
        for (const d of inDigits) {
          if (!definite.has(d)) {
            definite.add(d);
            mutated = true;
          }
        }
        for (const d of outDigits) {
          if (eliminateDigit(d)) mutated = true;
        }
        return mutated;
      };

      for (let a = 0; a < clues.length; a++) {
        let infoA = clueSummary(clues[a]);
        if (infoA.remHits < 0 || infoA.remHits > infoA.undecided.length) {
          return { contradiction: true };
        }

        for (let b = a + 1; b < clues.length; b++) {
          const infoB = clueSummary(clues[b]);
          if (infoB.remHits < 0 || infoB.remHits > infoB.undecided.length) {
            return { contradiction: true };
          }

          const onlyA = infoA.undecided.filter((d) => !infoB.set.has(d));
          const onlyB = infoB.undecided.filter((d) => !infoA.set.has(d));
          const interCount = infoA.undecided.length - onlyA.length;
          const remNeeded = length - definite.size;
          let pairMutated = false;

          if (interCount === 0) {
            if (infoA.remHits + infoB.remHits > remNeeded) return { contradiction: true };
            if (infoA.remHits + infoB.remHits === remNeeded) {
              for (const d of [...possible]) {
                if (!definite.has(d) && !infoA.set.has(d) && !infoB.set.has(d) && eliminateDigit(d)) {
                  pairMutated = true;
                }
              }
            }
          }

          if (infoA.remHits - infoB.remHits > onlyA.length || infoB.remHits - infoA.remHits > onlyB.length) {
            return { contradiction: true };
          }
          if (infoA.remHits - infoB.remHits === onlyA.length && commitPairDiff(onlyA, onlyB)) {
            pairMutated = true;
          }
          if (infoB.remHits - infoA.remHits === onlyB.length && commitPairDiff(onlyB, onlyA)) {
            pairMutated = true;
          }

          if (pairMutated) {
            changed = true;
            infoA = clueSummary(clues[a]);
            if (infoA.remHits < 0 || infoA.remHits > infoA.undecided.length) {
              return { contradiction: true };
            }
          }
        }
      }
    }

    for (const d of [...possible]) {
      let anywhere = false;
      for (let i = 0; i < length; i++) {
        if (posAllowed[i].has(d)) {
          anywhere = true;
          break;
        }
      }
      if (!anywhere) {
        if (definite.has(d)) return { contradiction: true };
        if (eliminateDigit(d)) changed = true;
      }
    }

    if (definite.size > length || possible.size < length) {
      return { contradiction: true };
    }
    if (definite.size === length) {
      for (const d of [...possible]) {
        if (!definite.has(d) && eliminateDigit(d)) changed = true;
      }
    }
    if (possible.size === length) {
      for (const d of possible) {
        if (!definite.has(d)) {
          definite.add(d);
          changed = true;
        }
      }
    }

    for (let i = 0; i < length; i++) {
      if (posAllowed[i].size === 0) return { contradiction: true };
      if (knownPos[i] === null && posAllowed[i].size === 1) {
        const [d] = posAllowed[i];
        const res = setKnown(i, d);
        if (res.contradiction) return { contradiction: true };
        if (res.changed) changed = true;
      }
    }

    for (const d of definite) {
      const spots = [];
      for (let i = 0; i < length; i++) {
        if (posAllowed[i].has(d)) spots.push(i);
      }
      if (spots.length === 0) return { contradiction: true };
      if (spots.length === 1 && knownPos[spots[0]] !== d) {
        const res = setKnown(spots[0], d);
        if (res.contradiction) return { contradiction: true };
        if (res.changed) changed = true;
      }
    }
  }

  return {
    contradiction: false,
    solved: knownPos.every((v) => v !== null),
    rounds,
    possible,
    definite,
    posAllowed,
    knownPos,
  };
}

/**
 * Grade a puzzle's human-deduction difficulty for classic unique-digit non-liar puzzles:
 * - tier 1: solved directly by deterministic rule propagation (hypotheses = 0)
 * - tier 2: solved via iterative 1-step contradiction probes
 * - tier 3: requires deeper multi-way branching
 */
export function gradePuzzle(clues, length) {
  let state = runDirectPropagation(clues, length);
  if (state.contradiction) {
    return { tier: 3, directRounds: 0, hypotheses: 0 };
  }
  if (state.solved) {
    return { tier: 1, directRounds: state.rounds, hypotheses: 0 };
  }

  let hypotheses = 0;
  let progress = true;
  while (!state.solved && progress && hypotheses < 25) {
    progress = false;
    for (let i = 0; i < length && !progress; i++) {
      if (state.knownPos[i] !== null) continue;
      for (const d of [...state.posAllowed[i]]) {
        const testAllowed = state.posAllowed.map((s) => new Set(s));
        testAllowed[i] = new Set([d]);
        const testDef = new Set(state.definite);
        testDef.add(d);
        const testKnown = state.knownPos.slice();
        testKnown[i] = d;
        for (let j = 0; j < length; j++) {
          if (j !== i) testAllowed[j].delete(d);
        }

        const probe = runDirectPropagation(
          clues,
          length,
          state.possible,
          testDef,
          testAllowed,
          testKnown
        );
        if (probe.contradiction) {
          state.posAllowed[i].delete(d);
          hypotheses++;
          state = runDirectPropagation(
            clues,
            length,
            state.possible,
            state.definite,
            state.posAllowed,
            state.knownPos
          );
          if (state.contradiction) {
            return { tier: 3, directRounds: state.rounds, hypotheses };
          }
          progress = true;
          break;
        }
      }
    }
  }

  if (state.solved) {
    return { tier: 2, directRounds: state.rounds, hypotheses };
  }
  return { tier: 3, directRounds: state.rounds, hypotheses };
}

function hasMoveOneDisjointSum(clues, length) {
  for (let a = 0; a < clues.length; a++) {
    const setA = new Set(clues[a].digits);
    const tA = clues[a].placed + clues[a].wrongPos;
    for (let b = a + 1; b < clues.length; b++) {
      const tB = clues[b].placed + clues[b].wrongPos;
      if (tA + tB !== length) continue;
      let shared = false;
      for (const d of clues[b].digits) {
        if (setA.has(d)) {
          shared = true;
          break;
        }
      }
      if (!shared) return true;
    }
  }
  return false;
}

function hasMultipleDigitSets(clues, length) {
  const clueSpecs = clues.map((c) => {
    let mask = 0;
    for (const d of c.digits) mask |= 1 << d;
    return { mask, total: c.placed + c.wrongPos };
  });

  let count = 0;
  function dfs(start, depth, mask) {
    if (depth === length) {
      for (let i = 0; i < clueSpecs.length; i++) {
        if (POPCOUNT_10[mask & clueSpecs[i].mask] !== clueSpecs[i].total) return;
      }
      count++;
      return;
    }
    for (let d = start; d <= 9; d++) {
      dfs(d + 1, depth + 1, mask | (1 << d));
      if (count >= 2) return;
    }
  }

  dfs(0, 0, 0);
  return count >= 2;
}

/**
 * Inspect Classic Hard structural properties (pairwise collapse, digit/slot interplay, move-1 disjoint sum).
 */
export function analyzeClassicHardBoard(clues, length) {
  const pairState = runDirectPropagation(clues, length, null, null, null, null, true);
  const pairSolved = !pairState.contradiction && pairState.solved;
  const pairDigitsSolved = !pairState.contradiction && pairState.definite.size === length;
  const multipleDigitSets = hasMultipleDigitSets(clues, length);
  const hasDisjointSum = hasMoveOneDisjointSum(clues, length);
  const tightClues =
    clues.length <= (length === 3 ? 4 : 5) &&
    clues.filter((c) => c.placed === 1).length <= 1;

  const passesInterplay = !pairState.contradiction && !pairSolved && !pairDigitsSolved && multipleDigitSets;
  const passesStrict = passesInterplay && !hasDisjointSum && tightClues;
  const tier = passesStrict ? 'strict' : passesInterplay ? 'interplay' : 'classic';

  return {
    pairDigitsSolved,
    pairSolved,
    multipleDigitSets,
    hasDisjointSum,
    tightClues,
    tier,
  };
}

function passesClassicHardProfile(clues, length, profile) {
  if (profile === 'classic') return true;
  const analysis = analyzeClassicHardBoard(clues, length);
  if (profile === 'interplay') {
    return analysis.tier === 'interplay' || analysis.tier === 'strict';
  }
  if (profile === 'strict') {
    return analysis.tier === 'strict';
  }
  return true;
}

function shuffleInPlace(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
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

function allSecretDigitsShown(clues, secret) {
  const shown = new Set();
  for (const clue of clues) {
    for (const d of clue.digits) {
      shown.add(d);
    }
  }
  return secret.every((d) => shown.has(d));
}

function makeClue(digits, placed, wrongPos, opts = {}) {
  return {
    digits,
    placed,
    wrongPos,
    total: placed + wrongPos,
    ambiguous: Boolean(opts.ambiguous),
    redactedIndex: opts.redactedIndex ?? null,
    isLiar: Boolean(opts.isLiar),
    truePlaced: opts.truePlaced ?? placed,
    trueWrongPos: opts.trueWrongPos ?? wrongPos,
  };
}

/**
 * Prune redundant clues while maintaining a unique solution.
 * Normal clues are tested before ambiguous clues so ambiguous clues survive whenever informative.
 */
function pruneClues(clues, length, allowRepeats = false, rng = Math.random) {
  const kept = clues.slice();
  const normalItems = shuffleInPlace(kept.filter((c) => !c.ambiguous), rng);
  const ambiguousItems = shuffleInPlace(kept.filter((c) => c.ambiguous), rng);
  const candidatesToTest = [...normalItems, ...ambiguousItems];

  for (const clue of candidatesToTest) {
    if (kept.length <= 2) break;
    const without = kept.filter((c) => c !== clue);
    if (hasUniqueSolution(without, length, allowRepeats)) {
      const removeIdx = kept.indexOf(clue);
      if (removeIdx !== -1) {
        kept.splice(removeIdx, 1);
      }
    }
  }
  return kept;
}

function getDifficultyConfig(length, difficulty, useClassicGrade) {
  if (difficulty === 'easy') {
    return {
      anchorChance: 0.65,
      minAccepted: length === 3 ? 3 : 4,
      maxAccepted: length === 3 ? 5 : 6,
      idealMin: length === 3 ? 3 : 4,
      idealMax: length === 3 ? 4 : 5,
      maxBeforePrune: useClassicGrade ? 7 : 9,
      isAllowedClue(fb, hasNoneRight) {
        if (fb.placed === length) return false;
        if (fb.placed + fb.wrongPos === length && fb.wrongPos > 0) return false;
        if (hasNoneRight && fb.placed === 0 && fb.wrongPos === 0) return false;
        return true;
      },
      cluePenalty(fb, _preferIntermediate, clues) {
        const hasWrongPos = clues.some((c) => c.wrongPos >= 1);
        if (!hasWrongPos && fb.wrongPos === 1 && fb.placed <= 1) return -50;
        let penalty = 0;
        if (fb.placed === 0) penalty += 2500;
        if (fb.wrongPos > 1) penalty += 200;
        else if (fb.wrongPos === 1 && hasWrongPos) penalty += 80;
        return penalty;
      },
      isValidFinal(clues, secret, grade) {
        const hasPlaced = clues.some((c) => c.placed >= 1);
        const hasWrongPos = clues.some((c) => c.wrongPos >= 1);
        if (!hasPlaced || !hasWrongPos) return false;
        if (!useClassicGrade) return true;
        return allSecretDigitsShown(clues, secret) && grade.tier === 1;
      },
    };
  }

  if (difficulty === 'hard') {
    const minHyp = length === 3 ? 4 : 6;
    return {
      anchorChance: 0,
      minAccepted: length === 3 ? 3 : 4,
      maxAccepted: length === 3 ? 6 : 7,
      idealMin: length === 3 ? 4 : 5,
      idealMax: length === 3 ? 5 : 6,
      maxBeforePrune: useClassicGrade ? 8 : 10,
      isAllowedClue(fb) {
        if (fb.placed === 0 && fb.wrongPos === 0) return false;
        if (fb.placed >= 2) return false;
        if (fb.placed + fb.wrongPos === length) return false;
        return true;
      },
      cluePenalty(fb, preferIntermediate) {
        if (preferIntermediate && fb.placed === 1) return 300;
        return 0;
      },
      isValidFinal(clues, _secret, grade) {
        const validClues = clues.every(
          (c) => (c.placed > 0 || c.wrongPos > 0) && c.placed <= 1
        );
        if (!validClues) return false;
        if (!useClassicGrade) return true;
        return grade.tier >= 2 && grade.hypotheses >= minHyp;
      },
    };
  }

  // 'medium' (default)
  const maxHyp = length === 3 ? 4 : 6;
  return {
    anchorChance: 0,
    minAccepted: length === 3 ? 3 : 4,
    maxAccepted: length === 3 ? 5 : 6,
    idealMin: length === 3 ? 4 : 4,
    idealMax: length === 3 ? 4 : 5,
    maxBeforePrune: useClassicGrade ? (length === 3 ? 7 : 8) : 9,
    isAllowedClue(fb) {
      if (fb.placed === 0 && fb.wrongPos === 0) return false;
      if (fb.placed >= length - 1) return false;
      if (fb.placed === length || fb.placed + fb.wrongPos === length) return false;
      return true;
    },
    cluePenalty(fb, preferIntermediate, clues) {
      const hasPlaced = clues.some((c) => c.placed >= 1);
      if (!hasPlaced && fb.placed >= 1) return -40;
      if (preferIntermediate && fb.placed >= 1 && fb.wrongPos === 0) return 20;
      return 0;
    },
    isValidFinal(clues, secret, grade) {
      const noNoneRight = clues.every((c) => c.placed > 0 || c.wrongPos > 0);
      const hasPlaced = clues.some((c) => c.placed >= 1);
      const hasWrongPos = clues.some((c) => c.wrongPos >= 1);
      if (!noNoneRight || !hasPlaced || !hasWrongPos) return false;
      if (!useClassicGrade) return true;
      return allSecretDigitsShown(clues, secret) && grade.tier <= 2 && grade.hypotheses <= maxHyp;
    },
  };
}

function pickSecretIndex(allCodes, length, biasRepeats, rng) {
  let idx = Math.floor(rng() * allCodes.length);
  if (!biasRepeats) return idx;
  const wantRepeat = rng() < 0.65;
  for (let t = 0; t < 24 && (new Set(allCodes[idx]).size < length) !== wantRepeat; t++) {
    idx = Math.floor(rng() * allCodes.length);
  }
  return idx;
}

function applyRedactions(
  clues,
  length,
  allowRepeats,
  rng = Math.random,
  preferAmbiguous = false,
  secretForBias = null
) {
  const maxTarget = length === 4 ? 2 : 1;
  const secretSet = secretForBias ? new Set(secretForBias) : null;
  const nonAmb = shuffleInPlace(
    clues.map((c, i) => ({ c, i })).filter((x) => !x.c.ambiguous).map((x) => x.i),
    rng
  );
  const amb = shuffleInPlace(
    clues.map((c, i) => ({ c, i })).filter((x) => x.c.ambiguous).map((x) => x.i),
    rng
  );
  const order = preferAmbiguous ? [...amb, ...nonAmb] : [...nonAmb, ...amb];
  let redactedCount = 0;

  for (const idx of order) {
    if (redactedCount >= maxTarget) break;
    const clue = clues[idx];
    if (clue.isLiar) continue;

    let positions = shuffleInPlace(Array.from({ length }, (_, p) => p), rng);
    if (secretSet) {
      positions = [
        ...positions.filter((p) => secretSet.has(clue.digits[p])),
        ...positions.filter((p) => !secretSet.has(clue.digits[p])),
      ];
    }
    for (const pos of positions) {
      clue.redactedIndex = pos;
      if (hasUniqueSolution(clues, length, allowRepeats)) {
        redactedCount++;
        break;
      }
      clue.redactedIndex = null;
    }
  }

  return redactedCount >= 1;
}

function applyAmbiguousClues(clues, length, allowRepeats, rng = Math.random) {
  const order = shuffleInPlace(clues.map((_, i) => i), rng);
  let ambCount = clues.filter((c) => c.ambiguous).length;
  for (const idx of order) {
    if (ambCount >= 2) break;
    const clue = clues[idx];
    if (clue.ambiguous || clue.isLiar || (clue.placed === 0 && clue.wrongPos === 0)) continue;
    clue.ambiguous = true;
    if (hasUniqueSolution(clues, length, allowRepeats)) {
      ambCount++;
    } else {
      clue.ambiguous = false;
    }
  }
  return ambCount >= 1;
}

function evalCandAgainstCode(allCodes, allMasks, rIdx, candidate, candMask, allowRepeats) {
  if (!allowRepeats) {
    return evaluateDistinctPacked(allCodes[rIdx], allMasks[rIdx], candidate, candMask);
  }
  return evaluateWithCandFreqPacked(allCodes[rIdx], candidate);
}

function buildAnchorNoneRight(secret, length, rng = Math.random) {
  const secretSet = new Set(secret);
  const disjointDigits = [];
  for (let d = 0; d <= 9; d++) {
    if (!secretSet.has(d)) disjointDigits.push(d);
  }
  shuffleInPlace(disjointDigits, rng);
  return disjointDigits.slice(0, length);
}

function buildStandardClues(
  secret,
  secretMask,
  length,
  allowRepeats,
  config,
  allCodes,
  allMasks,
  rng = Math.random
) {
  const usedKeys = new Set([secret.join('')]);
  let remainingIndices = Array.from({ length: allCodes.length }, (_, idx) => idx);
  const clues = [];
  let hasNoneRight = false;

  if (rng() < config.anchorChance) {
    const anchorDigits = buildAnchorNoneRight(secret, length, rng);
    const anchorMask = allowRepeats ? 0 : computeMask(anchorDigits);
    usedKeys.add(anchorDigits.join(''));
    clues.push(makeClue(anchorDigits, 0, 0));
    hasNoneRight = true;
    if (allowRepeats) fillCandFreq(anchorDigits);
    remainingIndices = remainingIndices.filter(
      (rIdx) => evalCandAgainstCode(allCodes, allMasks, rIdx, anchorDigits, anchorMask, allowRepeats) === 0
    );
  }

  while (remainingIndices.length > 1 && clues.length < config.maxBeforePrune) {
    let bestCandidate = null;
    let bestMask = 0;
    let bestPacked = 0;
    let bestScore = Infinity;

    const baseSample = remainingIndices.length > 1500 ? 24 : remainingIndices.length > 300 ? 50 : 85;
    const sampleSize = allowRepeats ? Math.min(baseSample, 20) : baseSample;
    const preferIntermediate = clues.length < config.idealMin - 1;
    const targetRemaining = Math.max(2, Math.round(remainingIndices.length * 0.25));

    const considerCandidate = (candIdx, useIntermediate) => {
      const candidate = allCodes[candIdx];
      const key = candidate.join('');
      if (usedKeys.has(key)) return false;

      const candMask = allMasks ? allMasks[candIdx] : 0;
      const fbPacked = allowRepeats
        ? evaluatePacked(secret, candidate)
        : evaluateDistinctPacked(secret, secretMask, candidate, candMask);
      const fb = { placed: fbPacked >> 4, wrongPos: fbPacked & 15 };
      if (!config.isAllowedClue(fb, hasNoneRight)) return false;

      if (allowRepeats) fillCandFreq(candidate);
      let matchCount = 0;
      for (let r = 0; r < remainingIndices.length; r++) {
        if (
          evalCandAgainstCode(allCodes, allMasks, remainingIndices[r], candidate, candMask, allowRepeats) ===
          fbPacked
        ) {
          matchCount++;
        }
      }

      if (matchCount === 0 || matchCount >= remainingIndices.length) return false;

      const baseScore = useIntermediate
        ? matchCount > 1
          ? Math.abs(matchCount - targetRemaining)
          : 10000 + matchCount
        : matchCount === 1
          ? 0
          : matchCount;
      const score = baseScore + config.cluePenalty(fb, useIntermediate, clues);

      if (score < bestScore) {
        bestScore = score;
        bestCandidate = candidate;
        bestMask = candMask;
        bestPacked = fbPacked;
        if (!useIntermediate && matchCount === 1 && score <= 0) return true;
      }
      return false;
    };

    for (let s = 0; s < sampleSize; s++) {
      if (considerCandidate(Math.floor(rng() * allCodes.length), preferIntermediate)) {
        break;
      }
    }

    if (!bestCandidate) {
      for (let i = 0; i < allCodes.length; i++) {
        if (considerCandidate(i, false)) break;
      }
    }

    if (!bestCandidate) break;

    usedKeys.add(bestCandidate.join(''));
    const placed = bestPacked >> 4;
    const wrongPos = bestPacked & 15;
    if (placed === 0 && wrongPos === 0) hasNoneRight = true;
    clues.push(makeClue(bestCandidate.slice(), placed, wrongPos));

    if (allowRepeats) fillCandFreq(bestCandidate);
    remainingIndices = remainingIndices.filter(
      (rIdx) =>
        evalCandAgainstCode(allCodes, allMasks, rIdx, bestCandidate, bestMask, allowRepeats) === bestPacked
    );
  }

  return { clues, remainingIndices };
}

function hasSingleContradiction(liarBits, hBits) {
  for (let j = 0; j < hBits.length; j++) {
    const hb = hBits[j];
    let any = false;
    for (let w = 0; w < liarBits.length; w++) {
      if (liarBits[w] & hb[w]) {
        any = true;
        break;
      }
    }
    if (!any) return true;
  }
  return false;
}

function hasPairContradiction(liarBits, hBits) {
  for (let a = 0; a < hBits.length; a++) {
    const ha = hBits[a];
    for (let b = a + 1; b < hBits.length; b++) {
      const hb = hBits[b];
      let any = false;
      for (let w = 0; w < liarBits.length; w++) {
        if (liarBits[w] & ha[w] & hb[w]) {
          any = true;
          break;
        }
      }
      if (!any) return true;
    }
  }
  return false;
}

function generateNightmarePuzzle(
  length,
  mode,
  allowRepeats,
  needsRedacted,
  allCodes,
  allMasks,
  rng = Math.random,
  allowAmbiguous = true
) {
  const falseOptions = [];
  for (let p = 0; p <= 1; p++) {
    for (let w = 0; p + w < length; w++) {
      if (p + w > 0) falseOptions.push([p, w]);
    }
  }

  const wordCount = (allCodes.length + 31) >>> 5;
  const liarBits = new Uint32Array(wordCount);
  const biasRepeats = allowRepeats && (length === 3 || mode === 'repeats');
  const totalAmbiguous = allowAmbiguous ? 2 : 0;
  const prefer3dAmbLiar = totalAmbiguous > 0 && length === 3 && rng() < 0.25;

  for (let attempt = 0; attempt < 120; attempt++) {
    const strictHonest = attempt < 10;
    const strictLiar = attempt < 80;
    const wantAmbiguousLiar =
      totalAmbiguous > 0 && attempt < 60 && (length === 4 ? rng() < 0.3 : prefer3dAmbLiar);
    const targetHonestAmb = totalAmbiguous === 0 ? 0 : wantAmbiguousLiar ? 1 : 2;

    const secretIdx = pickSecretIndex(allCodes, length, biasRepeats, rng);
    const secret = allCodes[secretIdx].slice();
    const secretMask = allMasks ? allMasks[secretIdx] : 0;
    const usedKeys = new Set([secret.join('')]);

    let remainingIndices = Array.from({ length: allCodes.length }, (_, idx) => idx);
    let honest = [];

    // Seed ambiguous honest clues first so they survive pruning as informative constraints
    for (let a = 0; a < targetHonestAmb; a++) {
      let bestCand = null;
      let bestMask = 0;
      let bestPlaced = 0;
      let bestWrong = 0;
      let bestRemaining = null;
      let bestScore = Infinity;

      const target = Math.max(2, Math.round(remainingIndices.length * 0.35));
      for (let s = 0; s < 24; s++) {
        const candIdx = Math.floor(rng() * allCodes.length);
        const candidate = allCodes[candIdx];
        const key = candidate.join('');
        if (usedKeys.has(key)) continue;

        const candMask = allMasks ? allMasks[candIdx] : 0;
        const fbPacked = allowRepeats
          ? evaluatePacked(secret, candidate)
          : evaluateDistinctPacked(secret, secretMask, candidate, candMask);
        const placed = fbPacked >> 4;
        const wrongPos = fbPacked & 15;
        const total = placed + wrongPos;
        if (placed > 1 || total === 0 || total >= length) continue;

        if (allowRepeats) fillCandFreq(candidate);
        const nextRem = [];
        for (let r = 0; r < remainingIndices.length; r++) {
          const rIdx = remainingIndices[r];
          const testPacked = evalCandAgainstCode(allCodes, allMasks, rIdx, candidate, candMask, allowRepeats);
          if ((testPacked >> 4) + (testPacked & 15) === total) {
            nextRem.push(rIdx);
          }
        }
        if (nextRem.length === 0 || nextRem.length >= remainingIndices.length) continue;

        const score = Math.abs(nextRem.length - target);
        if (score < bestScore) {
          bestScore = score;
          bestCand = candidate;
          bestMask = candMask;
          bestPlaced = placed;
          bestWrong = wrongPos;
          bestRemaining = nextRem;
        }
      }

      if (!bestCand) break;
      usedKeys.add(bestCand.join(''));
      honest.push(makeClue(bestCand.slice(), bestPlaced, bestWrong, { ambiguous: true }));
      remainingIndices = bestRemaining;
    }

    if (honest.length < targetHonestAmb) continue;

    // Narrow remaining candidates to [secret] with standard honest clues (paced like Classic Hard)
    while (remainingIndices.length > 1 && honest.length < 9) {
      let bestCand = null;
      let bestPacked = 0;
      let bestRemaining = null;
      let bestScore = Infinity;

      const preferIntermediate = honest.length < targetHonestAmb + 1;
      const applyPlacedPenalty = honest.length < targetHonestAmb + (length === 4 ? 2 : 1);
      const targetRem = Math.max(2, Math.round(remainingIndices.length * 0.25));
      const placedPenalty = strictHonest ? 300 : 120;
      const sampleSize = remainingIndices.length > 1000 ? 20 : 45;

      for (let s = 0; s < sampleSize; s++) {
        const candIdx = Math.floor(rng() * allCodes.length);
        const candidate = allCodes[candIdx];
        const key = candidate.join('');
        if (usedKeys.has(key)) continue;

        const candMask = allMasks ? allMasks[candIdx] : 0;
        const fbPacked = allowRepeats
          ? evaluatePacked(secret, candidate)
          : evaluateDistinctPacked(secret, secretMask, candidate, candMask);
        const placed = fbPacked >> 4;
        const wrongPos = fbPacked & 15;
        if (placed > 1 || placed + wrongPos === 0 || placed + wrongPos >= length) continue;

        if (allowRepeats) fillCandFreq(candidate);
        const nextRem = [];
        for (let r = 0; r < remainingIndices.length; r++) {
          const rIdx = remainingIndices[r];
          if (evalCandAgainstCode(allCodes, allMasks, rIdx, candidate, candMask, allowRepeats) === fbPacked) {
            nextRem.push(rIdx);
          }
        }
        if (nextRem.length === 0 || nextRem.length >= remainingIndices.length) continue;

        const baseScore = preferIntermediate
          ? (nextRem.length > 1 ? Math.abs(nextRem.length - targetRem) : 10000)
          : nextRem.length;
        const score = baseScore + (placed === 1 && applyPlacedPenalty ? placedPenalty : 0);

        if (score < bestScore) {
          bestScore = score;
          bestCand = candidate;
          bestPacked = fbPacked;
          bestRemaining = nextRem;
          if (!preferIntermediate && nextRem.length === 1 && score <= 1) break;
        }
      }

      if (!bestCand) break;
      usedKeys.add(bestCand.join(''));
      honest.push(makeClue(bestCand.slice(), bestPacked >> 4, bestPacked & 15));
      remainingIndices = bestRemaining;
    }

    if (remainingIndices.length !== 1 || !codesEqual(allCodes[remainingIndices[0]], secret)) {
      continue;
    }

    honest = pruneClues(honest, length, allowRepeats, rng);

    // Ensure targetHonestAmb ambiguous clues survive; convert non-ambiguous clues if needed
    let ambCount = honest.filter((c) => c.ambiguous).length;
    if (ambCount < targetHonestAmb) {
      for (const c of honest) {
        if (ambCount >= targetHonestAmb) break;
        if (c.ambiguous) continue;
        c.ambiguous = true;
        if (hasUniqueSolution(honest, length, allowRepeats)) {
          ambCount++;
        } else {
          c.ambiguous = false;
        }
      }
    }
    if (ambCount !== targetHonestAmb) continue;

    const redSecretBias = mode === 'redacted' && rng() < 0.65 ? secret : null;
    if (needsRedacted && !applyRedactions(honest, length, allowRepeats, rng, true, redSecretBias)) {
      continue;
    }

    // Single pass: pack honest clue bitsets and collect H.length - 1 near-miss codes
    const prepared = prepareCluesForSolver(honest, length, allowRepeats);
    const hBits = honest.map(() => new Uint32Array(wordCount));
    const badIndices = [];
    for (let i = 0; i < allCodes.length; i++) {
      const code = allCodes[i];
      const mask = allMasks ? allMasks[i] : -1;
      const w = i >>> 5;
      const bit = 1 << (i & 31);
      let matched = 0;
      for (let j = 0; j < prepared.length; j++) {
        if (matchPreparedClue(code, mask, prepared[j], allowRepeats)) {
          hBits[j][w] |= bit;
          matched++;
        }
      }
      if (matched === honest.length - 1) {
        badIndices.push(i);
      }
    }

    // shortcut: pairwise forced-digit cap only on 4d repeat boards (<10 attempts, <=4 forced digits); relax on fallback to keep <50ms
    if (strictHonest && length === 4 && allowRepeats) {
      const digitMasks = getDigitMasks(length, allowRepeats);
      let tooForced = false;
      for (let a = 0; a < hBits.length && !tooForced; a++) {
        for (let b = a + 1; b < hBits.length && !tooForced; b++) {
          let alwaysIn = 0x3ff;
          let anyIn = 0;
          for (let w = 0; w < wordCount; w++) {
            let bits = hBits[a][w] & hBits[b][w];
            while (bits) {
              const lsb = bits & -bits;
              const idx = (w << 5) + 31 - Math.clz32(lsb);
              alwaysIn &= digitMasks[idx];
              anyIn |= digitMasks[idx];
              bits ^= lsb;
            }
          }
          if (POPCOUNT_10[alwaysIn] + POPCOUNT_10[0x3ff & ~anyIn] > 4) {
            tooForced = true;
          }
        }
      }
      if (tooForced) continue;
    }

    let bestLiar = null;
    let bestRank = Infinity;
    const liarSamples = length === 3 && wantAmbiguousLiar ? 180 : 50;
    for (let s = 0; s < liarSamples; s++) {
      const candIdx = Math.floor(rng() * allCodes.length);
      const candidate = allCodes[candIdx];
      const key = candidate.join('');
      if (usedKeys.has(key)) continue;

      const candMask = allMasks ? allMasks[candIdx] : 0;
      const truePacked = allowRepeats
        ? evaluatePacked(secret, candidate)
        : evaluateDistinctPacked(secret, secretMask, candidate, candMask);
      const truePlaced = truePacked >> 4;
      const trueWrongPos = truePacked & 15;
      const trueTotal = truePlaced + trueWrongPos;
      if (truePlaced > 1 || trueTotal === 0 || trueTotal >= length) {
        continue;
      }

      if (allowRepeats) fillCandFreq(candidate);

      if (wantAmbiguousLiar) {
        const falseTotals = [];
        for (let t = 1; t < length; t++) {
          if (t !== trueTotal) falseTotals.push(t);
        }
        shuffleInPlace(falseTotals, rng);
        falseTotals.sort((a, b) => Math.abs(a - trueTotal) - Math.abs(b - trueTotal));

        for (const ft of falseTotals) {
          const rank = Math.abs(ft - trueTotal);
          if (rank >= bestRank) break;
          let collides = false;
          for (let b = 0; b < badIndices.length; b++) {
            const bPacked = evalCandAgainstCode(allCodes, allMasks, badIndices[b], candidate, candMask, allowRepeats);
            if ((bPacked >> 4) + (bPacked & 15) === ft) {
              collides = true;
              break;
            }
          }
          if (collides) continue;

          if (strictLiar) {
            liarBits.fill(0);
            for (let i = 0; i < allCodes.length; i++) {
              const cPacked = evalCandAgainstCode(allCodes, allMasks, i, candidate, candMask, allowRepeats);
              if ((cPacked >> 4) + (cPacked & 15) === ft) {
                liarBits[i >>> 5] |= 1 << (i & 31);
              }
            }
            if (hasSingleContradiction(liarBits, hBits) || !hasPairContradiction(liarBits, hBits)) {
              continue;
            }
          }

          bestLiar = makeClue(candidate.slice(), 0, ft, {
            ambiguous: true,
            isLiar: true,
            truePlaced,
            trueWrongPos,
          });
          bestRank = rank;
          break;
        }
        if (bestRank <= 1) break;
      } else {
        const liarRank = (fp, fw) => (length === 4 && fp + fw === 3 ? 4 : 0) + Math.abs(fp + fw - trueTotal);
        const sortedOpts = shuffleInPlace(falseOptions, rng)
          .slice()
          .sort((a, b) => liarRank(a[0], a[1]) - liarRank(b[0], b[1]));

        for (const [fp, fw] of sortedOpts) {
          if (fp === truePlaced && fw === trueWrongPos) continue;
          const rank = liarRank(fp, fw);
          if (rank >= bestRank) break;

          const falsePacked = (fp << 4) | fw;
          let collides = false;
          for (let b = 0; b < badIndices.length; b++) {
            const bPacked = evalCandAgainstCode(allCodes, allMasks, badIndices[b], candidate, candMask, allowRepeats);
            if (bPacked === falsePacked) {
              collides = true;
              break;
            }
          }
          if (collides) continue;

          if (strictLiar) {
            liarBits.fill(0);
            for (let i = 0; i < allCodes.length; i++) {
              if (evalCandAgainstCode(allCodes, allMasks, i, candidate, candMask, allowRepeats) === falsePacked) {
                liarBits[i >>> 5] |= 1 << (i & 31);
              }
            }
            if (hasSingleContradiction(liarBits, hBits) || !hasPairContradiction(liarBits, hBits)) {
              continue;
            }
          }

          bestLiar = makeClue(candidate.slice(), fp, fw, {
            isLiar: true,
            truePlaced,
            trueWrongPos,
          });
          bestRank = rank;
          break;
        }
        if (bestRank <= 2) break;
      }
    }

    const liarClue = bestLiar;
    if (!liarClue) continue;

    shuffleInPlace(honest, rng);
    const liarIndex = Math.floor(rng() * (honest.length + 1));
    const clues = honest.slice();
    clues.splice(liarIndex, 0, liarClue);

    if (findSolutions(clues, length, { allowRepeats, liarCount: 0 }).length !== 0) {
      continue;
    }
    const sols = findSolutions(clues, length, { allowRepeats, liarCount: 1 });
    if (sols.length !== 1 || !codesEqual(sols[0], secret)) {
      continue;
    }

    return {
      length,
      mode,
      difficulty: 'nightmare',
      allowRepeats,
      hasLiar: true,
      oneShot: true,
      secret,
      liarIndex,
      grade: { tier: 3, directRounds: 0, hypotheses: 0 },
      clues,
    };
  }

  throw new Error(`Failed to generate a valid ${length}-digit ${mode} nightmare puzzle`);
}

/**
 * Generate a puzzle of length 3 or 4 with a guaranteed unique solution and non-redundant clues.
 */
export function generatePuzzle(length = 3, difficulty = 'medium', mode = 'classic', options = {}) {
  if (length !== 3 && length !== 4) {
    throw new Error(`Unsupported padlock length: ${length}. Expected 3 or 4.`);
  }
  if (!DIFFICULTIES.includes(difficulty)) {
    throw new Error(`Unsupported difficulty: ${difficulty}. Expected ${DIFFICULTIES.join(', ')}.`);
  }
  if (!MODES.includes(mode)) {
    throw new Error(`Unsupported mode: ${mode}. Expected ${MODES.join(', ')}.`);
  }

  const rng = options.rng ?? Math.random;
  const forceAmbiguous = Boolean(options.forceAmbiguous);
  const effectiveDifficulty = mode === 'ultimate' ? 'nightmare' : difficulty;
  const allowRepeats = allowsRepeatedDigits(mode);
  const oneShot = isOneShotMode(effectiveDifficulty, mode);
  const hasLiar = hasLiarClue(effectiveDifficulty, mode);
  const needsRedacted = mode === 'redacted' || mode === 'ultimate';

  const allCodes = getAllCodes(length, allowRepeats);
  const allMasks = allowRepeats ? null : getCodeMasks(length);

  if (oneShot) {
    const allowAmbiguous = options.allowAmbiguous !== false;
    return generateNightmarePuzzle(
      length,
      mode,
      allowRepeats,
      needsRedacted,
      allCodes,
      allMasks,
      rng,
      allowAmbiguous
    );
  }

  const useClassicGrade = !allowRepeats;
  const config = getDifficultyConfig(length, effectiveDifficulty, useClassicGrade);
  const isClassicHard = mode === 'classic' && effectiveDifficulty === 'hard';
  let hardProfile = 'classic';
  if (isClassicHard) {
    const requestedProfile = options.hardProfile;
    if (
      requestedProfile === 'classic' ||
      requestedProfile === 'interplay' ||
      requestedProfile === 'strict'
    ) {
      hardProfile = requestedProfile;
    } else {
      const r = rng();
      hardProfile = r < 0.30 ? 'classic' : r < 0.75 ? 'interplay' : 'strict';
    }
  }

  const maxAttempts =
    isClassicHard && hardProfile === 'strict'
      ? 180
      : isClassicHard && hardProfile === 'interplay'
        ? 140
        : 100;
  const wantSecretHide = needsRedacted && rng() < 0.55;
  let fallbackPuzzle = null;
  let interplayFallback = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const secretIdx = pickSecretIndex(allCodes, length, allowRepeats, rng);
    const secret = allCodes[secretIdx].slice();
    // Repdigit secrets ([d,d,d]) have 0 wrongPos for every clue, so skip early when wrongPos >= 1 is required
    if (allowRepeats && effectiveDifficulty !== 'hard' && new Set(secret).size === 1) {
      continue;
    }
    const secretMask = allMasks ? allMasks[secretIdx] : 0;

    const built = buildStandardClues(secret, secretMask, length, allowRepeats, config, allCodes, allMasks, rng);
    if (built.remainingIndices.length !== 1 || !codesEqual(allCodes[built.remainingIndices[0]], secret)) {
      continue;
    }

    let clues = pruneClues(built.clues, length, allowRepeats, rng);

    // Order clues: shuffle informative clues, place any "None right" clue at the bottom
    const nonZero = clues.filter((c) => c.placed > 0 || c.wrongPos > 0);
    const noneRight = clues.filter((c) => c.placed === 0 && c.wrongPos === 0);
    shuffleInPlace(nonZero, rng);
    clues = [...nonZero, ...noneRight];

    const grade = useClassicGrade
      ? gradePuzzle(clues, length)
      : { tier: 1, directRounds: 0, hypotheses: 0 };

    if (!config.isValidFinal(clues, secret, grade)) {
      continue;
    }

    if (forceAmbiguous && !applyAmbiguousClues(clues, length, allowRepeats, rng)) {
      continue;
    }

    if (
      needsRedacted &&
      !applyRedactions(clues, length, allowRepeats, rng, false, wantSecretHide ? secret : null)
    ) {
      continue;
    }

    const solutions = findSolutions(clues, length, { allowRepeats });
    if (solutions.length !== 1 || !codesEqual(solutions[0], secret)) {
      continue;
    }

    const puzzle = {
      length,
      mode,
      difficulty: effectiveDifficulty,
      allowRepeats,
      hasLiar,
      oneShot,
      secret,
      liarIndex: null,
      grade,
      clues,
    };

    const inAcceptedRange = clues.length >= config.minAccepted && clues.length <= config.maxAccepted;
    if (!fallbackPuzzle && inAcceptedRange) {
      fallbackPuzzle = puzzle;
    }

    if (
      wantSecretHide &&
      attempt < 25 &&
      !clues.some((c) => c.redactedIndex !== null && secret.includes(c.digits[c.redactedIndex]))
    ) {
      continue;
    }

    if (isClassicHard && hardProfile !== 'classic') {
      if (
        hardProfile === 'strict' &&
        !interplayFallback &&
        inAcceptedRange &&
        passesClassicHardProfile(clues, length, 'interplay')
      ) {
        interplayFallback = puzzle;
      }
      if (!passesClassicHardProfile(clues, length, hardProfile)) {
        continue;
      }
      if (hardProfile === 'strict' && inAcceptedRange) {
        return puzzle;
      }
      const strictMatch = clues.length >= config.idealMin && clues.length <= config.idealMax;
      if ((attempt < 45 && strictMatch) || (attempt >= 45 && inAcceptedRange)) {
        return puzzle;
      }
      continue;
    }

    const strictMatch = clues.length >= config.idealMin && clues.length <= config.idealMax;
    if (attempt < 30 && strictMatch) {
      return puzzle;
    }
    if (attempt >= 30 && inAcceptedRange) {
      return puzzle;
    }
  }

  if (interplayFallback) {
    return interplayFallback;
  }
  if (fallbackPuzzle) {
    return fallbackPuzzle;
  }

  throw new Error(`Failed to generate a valid ${length}-digit ${effectiveDifficulty} ${mode} puzzle`);
}

/**
 * Return the next helpful digit hint for an unrevealed position,
 * or null if all positions are revealed or the hint limit is reached.
 */
export function getHint(secret, currentGuess, revealedIndices = [], maxHints = MAX_HINTS_PER_CODE) {
  if (revealedIndices.length >= maxHints) {
    return null;
  }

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
