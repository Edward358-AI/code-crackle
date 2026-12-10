import {
  analyzeClassicHardBoard,
  evaluateGuess,
  findSolutions,
  generatePuzzle,
  getAllCodes,
  getRedactedIndices,
  gradePuzzle,
  hasUniqueSolution,
} from './puzzle.js';

export const DAILY_SEED_VERSION = 2;
export const DAILY_EPOCH = '2026-12-06';
export const DAILY_STAR_CALIBRATION_START = '2026-12-10';
export const DAILY_TIME_ZONE = 'America/Los_Angeles';
export const MAX_DAILY_ATTEMPTS = 5;
export const BONUS_CLUE_COSTS = [100, 150, 200, 250];

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WILDCARD_IDS = ['checksum', 'zerolock', 'twin', 'blackout', 'blindfold'];

export const DAILY_SPECIALTIES = {
  classic: {
    id: 'classic',
    title: 'Classic Vault',
    shortRule: 'Unique digits · Standard clues',
    isWildcard: false,
    mode: 'classic',
    allowRepeats: false,
    hasLiar: false,
  },
  repeats: {
    id: 'repeats',
    title: 'Repeats Vault',
    shortRule: 'Digits may repeat · Standard clues',
    isWildcard: false,
    mode: 'repeats',
    allowRepeats: true,
    hasLiar: false,
  },
  redacted: {
    id: 'redacted',
    title: 'Redacted Vault',
    shortRule: 'Unique digits · Redacted "?" tiles',
    isWildcard: false,
    mode: 'redacted',
    allowRepeats: false,
    hasLiar: false,
  },
  liar: {
    id: 'liar',
    title: 'Liar Vault',
    shortRule: 'Unique digits · 1 clue is lying',
    isWildcard: false,
    mode: 'classic',
    allowRepeats: false,
    hasLiar: true,
  },
  ultimate: {
    id: 'ultimate',
    title: 'Sunday Ultimate',
    shortRule: 'Repeats · Redacted "?" · Ambiguous · 1 liar',
    isWildcard: false,
    mode: 'ultimate',
    allowRepeats: true,
    hasLiar: true,
  },
  checksum: {
    id: 'checksum',
    title: 'Rule Lock',
    shortRule: 'Unique digits · Secret follows a stated vault rule',
    isWildcard: true,
    mode: 'classic',
    allowRepeats: false,
    hasLiar: false,
  },
  zerolock: {
    id: 'zerolock',
    title: 'Zero-Lock Vault',
    shortRule: 'Every starting clue has 0 placed · Unique digits',
    isWildcard: true,
    mode: 'classic',
    allowRepeats: false,
    hasLiar: false,
  },
  twin: {
    id: 'twin',
    title: 'Twin Lock',
    shortRule: 'Rule: Exactly 1 repeated digit (a pair)',
    isWildcard: true,
    mode: 'repeats',
    allowRepeats: true,
    hasLiar: false,
  },
  blackout: {
    id: 'blackout',
    title: 'Blackout Vault',
    shortRule: 'Unique digits · Heavy "?" blackout redactions',
    isWildcard: true,
    mode: 'redacted',
    allowRepeats: false,
    hasLiar: false,
  },
  blindfold: {
    id: 'blindfold',
    title: 'Blindfold Vault',
    shortRule: 'All clues show "X right" only · Strictly ascending (D1 < D2 < D3 < D4)',
    isWildcard: true,
    mode: 'classic',
    allowRepeats: false,
    hasLiar: false,
  },
};

export const ANCHOR_SCHEDULE = {
  0: 'ultimate',
  1: 'classic',
  2: 'repeats',
  3: 'redacted',
  4: 'liar',
};

export function formatLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateKeyUtcMs(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey));
  if (!match) {
    throw new Error(`Invalid date key: ${dateKey}`);
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function formatUtcDateKey(utcMs) {
  const dt = new Date(utcMs);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDayOfWeek(dateKey) {
  return new Date(parseDateKeyUtcMs(dateKey)).getUTCDay();
}

export function getVaultNumber(dateKey) {
  const diffDays = Math.floor(
    (parseDateKeyUtcMs(dateKey) - parseDateKeyUtcMs(DAILY_EPOCH)) / 86400000
  );
  return diffDays + 1;
}

const pacificDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: DAILY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const pacificDateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: DAILY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function getFormatterParts(formatter, date) {
  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  return parts;
}

export function formatPacificDateKey(date = new Date()) {
  const p = getFormatterParts(pacificDateFormatter, date);
  const y = String(p.year).padStart(4, '0');
  const m = String(p.month).padStart(2, '0');
  const d = String(p.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getSecondsUntilPacificMidnight(date = new Date()) {
  const nextKey = getNextDateKey(formatPacificDateKey(date));
  const [y, m, d] = nextKey.split('-').map(Number);
  const guessMs = Date.UTC(y, m - 1, d, 8, 0, 0);
  const p = getFormatterParts(pacificDateTimeFormatter, new Date(guessMs));
  const actualLocalAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  const desiredLocalAsUtc = Date.UTC(y, m - 1, d, 0, 0, 0);
  const midnightMs = guessMs - (actualLocalAsUtc - desiredLocalAsUtc);
  return Math.max(0, Math.floor((midnightMs - date.getTime()) / 1000));
}

export function getPreviousDateKey(dateKey) {
  return formatUtcDateKey(parseDateKeyUtcMs(dateKey) - 86400000);
}

export function getNextDateKey(dateKey) {
  return formatUtcDateKey(parseDateKeyUtcMs(dateKey) + 86400000);
}

/**
 * Return past Daily Vault date keys from yesterday down to DAILY_EPOCH.
 */
export function getArchiveDateKeys(todayKey) {
  const startMs = parseDateKeyUtcMs(DAILY_EPOCH);
  let curMs = parseDateKeyUtcMs(todayKey) - 86400000;
  const keys = [];
  while (curMs >= startMs) {
    keys.push(formatUtcDateKey(curMs));
    curMs -= 86400000;
  }
  return keys;
}

export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng(arr, rng) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Pick 2 distinct Daily-only Wildcard specialties for the ISO week (Mon..Sun) containing dateKey.
 */
export function getWeeklyWildcards(dateKey) {
  const dow = getDayOfWeek(dateKey);
  const mondayOffset = (dow + 6) % 7;
  const weekMondayKey = formatUtcDateKey(parseDateKeyUtcMs(dateKey) - mondayOffset * 86400000);
  const rng = mulberry32(hashSeed(`crack-the-code-daily-v2:week:${weekMondayKey}`));
  const picks = shuffleWithRng(WILDCARD_IDS, rng);
  return {
    weekMondayKey,
    fri: picks[0],
    sat: picks[1],
  };
}

export function getScheduleForDate(dateKey) {
  const dow = getDayOfWeek(dateKey);
  let id = ANCHOR_SCHEDULE[dow];
  if (!id) {
    const wildcards = getWeeklyWildcards(dateKey);
    id = dow === 5 ? wildcards.fri : wildcards.sat;
  }
  const spec = DAILY_SPECIALTIES[id];
  return {
    day: DAY_NAMES[dow],
    ...spec,
  };
}

export function rollRawStars(dateKey, seedSalt = '') {
  const seedStr = seedSalt
    ? `crack-the-code-daily-v2:stars:${dateKey}:${seedSalt}`
    : `crack-the-code-daily-v2:stars:${dateKey}`;
  const rng = mulberry32(hashSeed(seedStr));
  const r = rng();
  if (r < 0.10) return 1;
  if (r < 0.32) return 2;
  if (r < 0.66) return 3;
  if (r < 0.90) return 4;
  return 5;
}

export function getTargetDailyStars(dateKey, specialtyId = null, seedSalt = '') {
  let stars = rollRawStars(dateKey, seedSalt);
  if (stars === 5 && rollRawStars(getPreviousDateKey(dateKey), seedSalt) === 5) {
    stars = 4;
  }
  if (specialtyId === 'liar') stars = Math.max(2, stars);
  if (specialtyId === 'ultimate') stars = Math.max(3, stars);
  return stars;
}

export function formatStars(stars) {
  const clamped = Math.max(1, Math.min(5, Math.round(stars || 1)));
  return `${'★'.repeat(clamped)}${'☆'.repeat(5 - clamped)}`;
}

// Memoized pools for Twin Lock and Blindfold ascending codes
let cachedTwinPool = null;
let cachedAscendingPool = null;

function getTwinPool() {
  if (!cachedTwinPool) {
    cachedTwinPool = getAllCodes(4, true).filter((c) => new Set(c).size === 3);
  }
  return cachedTwinPool;
}

function getAscendingPool() {
  if (!cachedAscendingPool) {
    cachedAscendingPool = getAllCodes(4, false).filter(
      (c) => c[0] < c[1] && c[1] < c[2] && c[2] < c[3]
    );
  }
  return cachedAscendingPool;
}

export function matchesVaultRule(code, rule) {
  if (!rule || !rule.kind || rule.kind === 'none') return true;
  if (rule.kind === 'sum') {
    return code[0] + code[1] + code[2] + code[3] === rule.param;
  }
  if (rule.kind === 'parity') {
    let evens = 0;
    for (let i = 0; i < code.length; i++) {
      if (code[i] % 2 === 0) evens++;
    }
    return evens === 2;
  }
  if (rule.kind === 'bookends') {
    return code[0] + code[3] === rule.param;
  }
  if (rule.kind === 'noconsec') {
    for (let i = 0; i < code.length - 1; i++) {
      if (Math.abs(code[i] - code[i + 1]) === 1) return false;
    }
    return true;
  }
  if (rule.kind === 'splitbalance') {
    return code[0] + code[1] === code[2] + code[3];
  }
  if (rule.kind === 'div11') {
    return (code[0] * 1000 + code[1] * 100 + code[2] * 10 + code[3]) % 11 === 0;
  }
  if (rule.kind === 'div6') {
    return (code[0] * 1000 + code[1] * 100 + code[2] * 10 + code[3]) % 6 === 0;
  }
  if (rule.kind === 'span') {
    return (
      Math.max(code[0], code[1], code[2], code[3]) -
        Math.min(code[0], code[1], code[2], code[3]) ===
      rule.param
    );
  }
  if (rule.kind === 'twin') {
    return new Set(code).size === 3;
  }
  if (rule.kind === 'ascending') {
    return code[0] < code[1] && code[1] < code[2] && code[2] < code[3];
  }
  return true;
}

export function getRulePool(rule, allowRepeats = false) {
  if (rule?.kind === 'twin') return getTwinPool();
  if (rule?.kind === 'ascending') return getAscendingPool();
  const base = getAllCodes(4, allowRepeats);
  if (!rule || !rule.kind || rule.kind === 'none') return base;
  return base.filter((c) => matchesVaultRule(c, rule));
}

export function findDailySolutions(puzzle) {
  const allowRepeats = Boolean(puzzle.allowRepeats);
  const liarCount = puzzle.hasLiar ? 1 : 0;
  const candidatePool = puzzle.dailyRule ? getRulePool(puzzle.dailyRule, allowRepeats) : null;
  return findSolutions(puzzle.clues, puzzle.length ?? 4, {
    allowRepeats,
    liarCount,
    candidatePool,
  });
}

function buildClueObj(digits, placed, wrongPos, opts = {}) {
  return {
    digits: digits.slice(),
    placed,
    wrongPos,
    total: placed + wrongPos,
    ambiguous: Boolean(opts.ambiguous),
    redactedIndex: opts.redactedIndex ?? null,
    redactedIndices: Array.isArray(opts.redactedIndices) ? opts.redactedIndices.slice() : null,
    isLiar: Boolean(opts.isLiar),
    truePlaced: opts.truePlaced ?? placed,
    trueWrongPos: opts.trueWrongPos ?? wrongPos,
  };
}

function countTotalRedactions(clues) {
  let n = 0;
  for (const c of clues) {
    n += getRedactedIndices(c).length;
  }
  return n;
}

function pickChecksumRule(rng, calibrated = false) {
  const kindRoll = Math.floor(rng() * (calibrated ? 8 : 4));
  if (kindRoll === 0) {
    const targetSum = 15 + Math.floor(rng() * 8); // 15..22
    return {
      id: 'checksum',
      kind: 'sum',
      param: targetSum,
      summary: `Rule: Digits sum to ${targetSum} · Unique digits`,
    };
  }
  if (kindRoll === 1) {
    return {
      id: 'checksum',
      kind: 'parity',
      param: null,
      summary: 'Rule: 2 even, 2 odd digits · Unique digits',
    };
  }
  if (kindRoll === 2) {
    const sum = 6 + Math.floor(rng() * 7); // 6..12
    return {
      id: 'checksum',
      kind: 'bookends',
      param: sum,
      summary: `Rule: First + last digit = ${sum} · Unique digits`,
    };
  }
  if (kindRoll === 3) {
    return {
      id: 'checksum',
      kind: 'noconsec',
      param: null,
      summary: 'Rule: No adjacent consecutive digits · Unique digits',
    };
  }
  if (kindRoll === 4) {
    return {
      id: 'checksum',
      kind: 'splitbalance',
      param: null,
      summary: 'Rule: First two digits sum = last two digits sum · Unique digits',
    };
  }
  if (kindRoll === 5) {
    return {
      id: 'checksum',
      kind: 'div11',
      param: null,
      summary: 'Rule: 4-digit code is divisible by 11 · Unique digits',
    };
  }
  if (kindRoll === 6) {
    return {
      id: 'checksum',
      kind: 'div6',
      param: null,
      summary: 'Rule: 4-digit code is divisible by 6 · Unique digits',
    };
  }
  const span = 5 + Math.floor(rng() * 3); // 5..7
  return {
    id: 'checksum',
    kind: 'span',
    param: span,
    summary: `Rule: Largest − smallest digit = ${span} · Unique digits`,
  };
}

function applySingleSlotRedactions(
  clues,
  length,
  allowRepeats,
  pool,
  targetCount,
  rng,
  secretForBias = null
) {
  const secretSet = secretForBias ? new Set(secretForBias) : null;
  const order = shuffleWithRng(
    clues.map((_, i) => i),
    rng
  );
  let count = countTotalRedactions(clues);
  for (const idx of order) {
    if (count >= targetCount) break;
    const clue = clues[idx];
    if (clue.isLiar || getRedactedIndices(clue).length > 0) continue;
    let positions = shuffleWithRng([0, 1, 2, 3], rng);
    if (secretSet) {
      positions = [
        ...positions.filter((p) => secretSet.has(clue.digits[p])),
        ...positions.filter((p) => !secretSet.has(clue.digits[p])),
      ];
    }
    for (const pos of positions) {
      clue.redactedIndex = pos;
      clue.redactedIndices = null;
      if (hasUniqueSolution(clues, length, allowRepeats, pool)) {
        count++;
        break;
      }
      clue.redactedIndex = null;
    }
  }
  return count;
}

function applyBlackoutRedactions(
  clues,
  length,
  allowRepeats,
  pool,
  targetStars,
  rng,
  secretForBias = null,
  calibrated = false
) {
  if (calibrated) {
    const wantTotal = targetStars <= 2 ? 5 : targetStars === 3 ? 7 : targetStars === 4 ? 8 : 9;
    const minDouble = targetStars <= 2 ? 1 : 2;
    const maxDoubleRows = targetStars <= 2 ? 1 : targetStars <= 4 ? 2 : 3;
    const secretSet = secretForBias ? new Set(secretForBias) : null;

    // Pass 1: put 1 '?' on as many rows as possible while reserving headroom for minDouble upgrades
    let total = applySingleSlotRedactions(
      clues,
      length,
      allowRepeats,
      pool,
      Math.min(clues.length, Math.max(1, wantTotal - minDouble)),
      rng,
      secretForBias
    );

    // Pass 2: upgrade rows to double-'?' up to maxDoubleRows while staying <= wantTotal
    let doubled = 0;
    const order = shuffleWithRng(
      clues.map((_, i) => i),
      rng
    );
    for (const idx of order) {
      if (doubled >= maxDoubleRows || total >= wantTotal) break;
      const clue = clues[idx];
      const existing = getRedactedIndices(clue);
      if (existing.length >= 2) continue;
      if (existing.length === 0 && total + 2 > wantTotal) continue;

      const prevSingle = clue.redactedIndex;
      let candidatePositions = shuffleWithRng([0, 1, 2, 3], rng);
      if (secretSet) {
        candidatePositions = [
          ...candidatePositions.filter((p) => secretSet.has(clue.digits[p])),
          ...candidatePositions.filter((p) => !secretSet.has(clue.digits[p])),
        ];
      }

      let upgraded = false;
      if (existing.length === 1) {
        const firstPos = existing[0];
        for (const secondPos of candidatePositions) {
          if (secondPos === firstPos) continue;
          clue.redactedIndex = null;
          clue.redactedIndices = [firstPos, secondPos].sort((a, b) => a - b);
          if (hasUniqueSolution(clues, length, allowRepeats, pool)) {
            total += 1;
            doubled++;
            upgraded = true;
            break;
          }
        }
      } else {
        for (let i = 0; i < candidatePositions.length && !upgraded; i++) {
          for (let j = i + 1; j < candidatePositions.length; j++) {
            clue.redactedIndex = null;
            clue.redactedIndices = [candidatePositions[i], candidatePositions[j]].sort((a, b) => a - b);
            if (hasUniqueSolution(clues, length, allowRepeats, pool)) {
              total += 2;
              doubled++;
              upgraded = true;
              break;
            }
          }
        }
      }

      if (!upgraded) {
        clue.redactedIndices = null;
        clue.redactedIndex = prevSingle;
      }
    }

    return total;
  }

  const wantTotal = targetStars <= 2 ? 2 : targetStars === 3 ? 3 : targetStars === 4 ? 4 : 5;
  let total = applySingleSlotRedactions(
    clues,
    length,
    allowRepeats,
    pool,
    wantTotal,
    rng,
    secretForBias
  );

  // On 4-star and 5-star Blackout vaults, attempt upgrading 1-2 clues to double-'?' rows
  if (targetStars >= 4) {
    const maxDoubleRows = targetStars === 5 ? 2 : 1;
    let doubled = 0;
    const order = shuffleWithRng(
      clues.map((_, i) => i),
      rng
    );
    for (const idx of order) {
      if (doubled >= maxDoubleRows && total >= wantTotal) break;
      const clue = clues[idx];
      const existing = getRedactedIndices(clue);
      if (existing.length >= 2) continue;
      const prevSingle = clue.redactedIndex;
      const firstPos = existing.length === 1 ? existing[0] : Math.floor(rng() * 4);
      const seconds = shuffleWithRng(
        [0, 1, 2, 3].filter((p) => p !== firstPos),
        rng
      );
      let upgraded = false;
      for (const secondPos of seconds) {
        clue.redactedIndex = null;
        clue.redactedIndices = [firstPos, secondPos].sort((a, b) => a - b);
        if (hasUniqueSolution(clues, length, allowRepeats, pool)) {
          total += 2 - existing.length;
          doubled++;
          upgraded = true;
          break;
        }
      }
      if (!upgraded) {
        clue.redactedIndices = null;
        clue.redactedIndex = prevSingle;
      }
    }
  }

  return total;
}

function selectCluesForPool({
  secret,
  pool,
  guessSpace,
  allowRepeats,
  targetStars,
  rule,
  specialtyId,
  rng,
  relaxedMode = false,
  calibrated = false,
}) {
  const isZeroLock = specialtyId === 'zerolock';
  const isBlindfold = specialtyId === 'blindfold';
  const isRuleSpecialty = specialtyId === 'checksum' || specialtyId === 'twin';
  const minClues = relaxedMode
    ? 2
    : isBlindfold
      ? calibrated
        ? targetStars >= 4
          ? 5
          : 4
        : 3
      : calibrated && isRuleSpecialty
        ? specialtyId === 'checksum' && targetStars >= 4
          ? 4
          : 3
        : 4;
  const maxBeforePrune = relaxedMode ? 10 : 8;

  const isAllowedFb = (fb, currentClues, relaxed) => {
    if (fb.placed === 4) return false;
    if (fb.placed + fb.wrongPos === 4 && fb.wrongPos > 0 && !isBlindfold) return false;
    if (isZeroLock && fb.placed !== 0) return false;
    if (calibrated && !relaxedMode && specialtyId === 'checksum' && targetStars >= 4 && fb.placed !== 0) {
      return false;
    }
    if (!relaxed && targetStars >= 2 && fb.placed === 0 && fb.wrongPos === 0 && !isZeroLock) {
      return false;
    }
    if (!relaxed && targetStars >= 3 && fb.placed >= 2) return false;
    if (isZeroLock && !relaxed && targetStars >= 3 && fb.placed === 0 && fb.wrongPos === 0) {
      return false;
    }
    if (calibrated && !relaxed) {
      const total = fb.placed + fb.wrongPos;
      if (isBlindfold && total === 4) return false;
      const blockThreeHits = isBlindfold ? targetStars >= 3 : targetStars >= 4;
      const capOneThreeHit = isBlindfold ? targetStars <= 2 : targetStars === 3;
      if (blockThreeHits && total >= 3) return false;
      if (
        capOneThreeHit &&
        total >= 3 &&
        currentClues.some((c) => c.placed + c.wrongPos >= 3)
      ) {
        return false;
      }
    }
    // Avoid trivial duplicate clues
    return !currentClues.some((c) => c.digits.every((d, i) => d === fb.digits[i]));
  };

  let remaining = pool.slice();
  const clues = [];

  // 1-star vaults may start with an optional None-right anchor for clean digit elimination
  const allowAnchor =
    (targetStars === 1 || (isZeroLock && targetStars <= 2)) &&
    !allowRepeats &&
    rng() < 0.75;
  if (allowAnchor) {
    const secretSet = new Set(secret);
    const disjoint = shuffleWithRng(
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !secretSet.has(d)),
      rng
    ).slice(0, 4);
    const anchorClue = buildClueObj(disjoint, 0, 0, { ambiguous: isBlindfold });
    clues.push(anchorClue);
    remaining = remaining.filter((c) => {
      const cfb = evaluateGuess(c, disjoint);
      return cfb.placed + cfb.wrongPos === 0;
    });
  }

  while (remaining.length > 1 && clues.length < maxBeforePrune) {
    let bestClue = null;
    let bestRemaining = null;
    let bestScore = Infinity;
    const sampleSize = Math.min(36, guessSpace.length);

    // Prevent 2-clue insta-solves by keeping early clues moderately broad
    const minRemAfterStep =
      calibrated && isBlindfold && targetStars >= 4 && clues.length < 3
        ? Math.max(4, Math.floor(remaining.length * 0.35))
        : calibrated && specialtyId === 'checksum' && targetStars >= 4 && clues.length < 3
          ? clues.length === 0 ? Math.max(12, Math.floor(remaining.length * 0.25))
          : clues.length === 1 ? Math.max(4, Math.floor(remaining.length * 0.20))
          : Math.max(2, Math.floor(remaining.length * 0.15))
        : clues.length === 0 ? Math.min(24, Math.floor(remaining.length * 0.12))
        : clues.length === 1 ? Math.min(6, Math.floor(remaining.length * 0.08))
        : clues.length === 2 ? Math.min(2, Math.floor(remaining.length * 0.05))
        : 1;

    for (let s = 0; s < sampleSize; s++) {
      const guess = guessSpace[Math.floor(rng() * guessSpace.length)];
      const fb = evaluateGuess(secret, guess);
      fb.digits = guess;
      if (!isAllowedFb(fb, clues, relaxedMode || clues.length >= 5)) continue;

      const candidateClue = buildClueObj(guess, fb.placed, fb.wrongPos, {
        ambiguous: isBlindfold,
      });

      const nextRem = [];
      for (let r = 0; r < remaining.length; r++) {
        const cand = remaining[r];
        const cfb = evaluateGuess(cand, guess);
        const match = isBlindfold
          ? cfb.placed + cfb.wrongPos === fb.placed + fb.wrongPos
          : cfb.placed === fb.placed && cfb.wrongPos === fb.wrongPos;
        if (match) nextRem.push(cand);
      }

      const eliminated = remaining.length - nextRem.length;
      if (eliminated <= 0) continue;

      // 4-axis preference weighting based on targetStars
      let penalty = nextRem.length;
      if (nextRem.length < minRemAfterStep && nextRem.length === 1 && clues.length < minClues - 1) {
        penalty += 5000;
      } else if (nextRem.length < minRemAfterStep) {
        penalty += (minRemAfterStep - nextRem.length) * 18;
      }
      if (targetStars >= 4 && fb.placed === 1 && !isZeroLock && !isBlindfold) {
        // Favor positional starvation (placed = 0) on high-star days
        penalty += remaining.length * 0.22;
      } else if (targetStars === 1 && fb.placed >= 1) {
        penalty -= 6;
      }

      if (penalty < bestScore) {
        bestScore = penalty;
        bestClue = candidateClue;
        bestRemaining = nextRem;
      }
    }

    if (!bestClue) break;
    clues.push(bestClue);
    remaining = bestRemaining;
  }

  if (
    remaining.length !== 1 ||
    clues.length < (relaxedMode ? 2 : 3) ||
    !remaining[0].every((d, i) => d === secret[i])
  ) {
    return null;
  }

  const pruneUniqueClues = (list) => {
    const pruneOrder = shuffleWithRng(
      list.map((_, i) => i),
      rng
    );
    const removed = new Set();
    for (const idx of pruneOrder) {
      if (list.length - removed.size <= minClues) break;
      const candidate = list.filter((_, i) => i !== idx && !removed.has(i));
      if (hasUniqueSolution(candidate, 4, allowRepeats, pool)) {
        removed.add(idx);
      }
    }
    return list.filter((_, i) => !removed.has(i));
  };

  const redSecretBias = calibrated && (targetStars >= 3 || specialtyId === 'blackout') ? secret : null;
  let pruned;

  if (calibrated && specialtyId === 'blackout' && !relaxedMode) {
    // Top up supporting clues before redacting so 5–9 '?' blackout redactions stay uniquely solvable and fair
    const baseClueTarget = targetStars <= 3 ? 6 : 7;
    for (let s = 0; s < 64 && clues.length < baseClueTarget; s++) {
      const guess = guessSpace[Math.floor(rng() * guessSpace.length)];
      const fb = evaluateGuess(secret, guess);
      fb.digits = guess;
      if (!isAllowedFb(fb, clues, false)) continue;
      clues.push(buildClueObj(guess, fb.placed, fb.wrongPos));
    }

    applyBlackoutRedactions(clues, 4, allowRepeats, pool, targetStars, rng, redSecretBias, true);
    pruned = pruneUniqueClues(clues);

    const totalQ = countTotalRedactions(pruned);
    const doubleRows = pruned.filter((c) => getRedactedIndices(c).length >= 2).length;
    const minQ = targetStars <= 2 ? 5 : targetStars === 3 ? 6 : targetStars === 4 ? 7 : 8;
    const minDouble = targetStars <= 2 ? 1 : 2;
    if (totalQ < minQ || doubleRows < minDouble || pruned.length > 7) {
      return null;
    }
  } else {
    pruned = pruneUniqueClues(clues);

    if (specialtyId === 'redacted') {
      const targetQ = targetStars <= 2 ? 1 : targetStars <= 4 ? 2 : 3;
      const got = applySingleSlotRedactions(pruned, 4, allowRepeats, pool, targetQ, rng, redSecretBias);
      if (got < 1) return null;
    } else if (specialtyId === 'blackout') {
      const got = applyBlackoutRedactions(pruned, 4, allowRepeats, pool, targetStars, rng, redSecretBias, false);
      if (got < 2) return null;
    }
  }

  if (!hasUniqueSolution(pruned, 4, allowRepeats, pool)) {
    return null;
  }
  // Ensure Rule Lock and Twin Lock actually depend on their stated specialty rule to resolve uniquely
  if (calibrated && !relaxedMode && isRuleSpecialty) {
    if (specialtyId === 'checksum' && targetStars >= 4) {
      if (pruned.length < 4) return null;
      const unconstrainedSols = findSolutions(pruned, 4, { allowRepeats });
      const minUnconstrained = pool.length <= 1200 ? 6 : 3;
      const digitSets = new Set(unconstrainedSols.map((c) => [...c].sort().join(''))).size;
      if (
        unconstrainedSols.length < minUnconstrained ||
        unconstrainedSols.length > 30 ||
        digitSets > 4
      ) {
        return null;
      }
    } else if (hasUniqueSolution(pruned, 4, allowRepeats)) {
      return null;
    }
  }

  // Grade for classic non-liar distinct pools (ignoring redaction when calibrated so stars reflect true deduction depth)
  const hasAnyRedacted = countTotalRedactions(pruned) > 0;
  const hasAnyAmb = pruned.some((c) => c.ambiguous);
  const canClassicGrade = !allowRepeats && (!rule?.kind || rule.kind === 'none') && !hasAnyAmb;
  const grade =
    canClassicGrade && (calibrated || !hasAnyRedacted)
      ? gradePuzzle(pruned, 4)
      : { tier: targetStars >= 4 ? 3 : targetStars >= 2 ? 2 : 1, directRounds: 0, hypotheses: 0 };

  return {
    length: 4,
    mode: DAILY_SPECIALTIES[specialtyId].mode,
    difficulty: `daily-${targetStars}`,
    allowRepeats,
    hasLiar: false,
    liarIndex: -1,
    secret,
    clues: pruned,
    grade,
    dailyRule: rule,
  };
}

function measureDailyComplexity({
  puzzle,
  poolSize,
  targetStars,
  specialtyId,
  allowBackToBack5 = true,
  calibrated = false,
  hardAnalysis = null,
}) {
  const clues = puzzle.clues;
  const starvationCount = clues.filter((c) => c.placed === 0 || c.ambiguous).length;
  const starvationRatio = clues.length > 0 ? starvationCount / clues.length : 0;
  const redactedCount = countTotalRedactions(clues);
  const ambCount = clues.filter((c) => c.ambiguous).length;

  let deductionPts = 18;
  if (puzzle.grade?.tier === 3 || puzzle.grade?.hypotheses >= 6) deductionPts = 42;
  else if (puzzle.grade?.tier === 2) deductionPts = 24 + Math.min(14, (puzzle.grade.hypotheses || 1) * 2);
  else if (puzzle.grade?.tier === 1) deductionPts = 12;

  if (calibrated && hardAnalysis) {
    if (hardAnalysis.pairDigitsSolved) {
      deductionPts = Math.min(deductionPts, 20);
    } else if (hardAnalysis.tier === 'strict' && targetStars >= 4) {
      deductionPts = Math.max(deductionPts, 38);
    }
  }

  const minimalismPts = Math.max(0, (6 - clues.length) * 4);
  const starvationPts = Math.round(starvationRatio * 16);
  const specialtyPts =
    (puzzle.hasLiar ? 14 : 0) +
    redactedCount * 4 +
    ambCount * 3 +
    (specialtyId === 'blindfold' || specialtyId === 'zerolock' ? 8 : 0) +
    (poolSize > 6000 ? 4 : 0);

  const rawScore = Math.max(10, Math.min(100, deductionPts + minimalismPts + starvationPts + specialtyPts));

  // Blend around targetStars without promoting 4 -> 5 so the anti-back-to-back 5* guard holds strictly
  let stars = targetStars;
  if (rawScore >= 86 && targetStars < 4) {
    stars = targetStars + 1;
  } else if (rawScore <= 30 && targetStars > 1) {
    stars = Math.max(1, targetStars - 1);
  }
  if (calibrated && hardAnalysis?.pairDigitsSolved && stars >= 4) {
    stars = 3;
  }
  if (!allowBackToBack5 && stars === 5) stars = 4;
  if (specialtyId === 'liar') stars = Math.max(2, stars);
  if (specialtyId === 'ultimate') stars = Math.max(3, stars);

  return { complexityScore: rawScore, stars };
}

function hasSecretRedaction(puzzle) {
  const secretSet = new Set(puzzle.secret);
  return puzzle.clues.some((c) => getRedactedIndices(c).some((pos) => secretSet.has(c.digits[pos])));
}

function blindfoldPairSolved(clues) {
  const possible = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const definite = new Set();

  const summary = (c) => {
    const undecided = c.digits.filter((d) => possible.has(d) && !definite.has(d));
    const remHits = (c.total ?? c.placed + c.wrongPos) - c.digits.filter((d) => definite.has(d)).length;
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
      if (possible.delete(d)) mutated = true;
    }
    return mutated;
  };

  let changed = true;
  let rounds = 0;
  while (changed && rounds < 25) {
    changed = false;
    rounds++;

    for (const c of clues) {
      const total = c.total ?? c.placed + c.wrongPos;
      const live = c.digits.filter((d) => possible.has(d));
      const def = c.digits.filter((d) => definite.has(d));
      if (live.length < total || def.length > total) return false;
      if (live.length === total) {
        for (const d of live) {
          if (!definite.has(d)) {
            definite.add(d);
            changed = true;
          }
        }
      }
      if (def.length === total) {
        for (const d of c.digits) {
          if (!definite.has(d) && possible.delete(d)) changed = true;
        }
      }
    }

    for (let a = 0; a < clues.length; a++) {
      let infoA = summary(clues[a]);
      if (infoA.remHits < 0 || infoA.remHits > infoA.undecided.length) return false;
      for (let b = a + 1; b < clues.length; b++) {
        const infoB = summary(clues[b]);
        if (infoB.remHits < 0 || infoB.remHits > infoB.undecided.length) return false;

        const onlyA = infoA.undecided.filter((d) => !infoB.set.has(d));
        const onlyB = infoB.undecided.filter((d) => !infoA.set.has(d));
        const interCount = infoA.undecided.length - onlyA.length;
        const remNeeded = 4 - definite.size;
        let pairMutated = false;

        if (interCount === 0 && infoA.remHits + infoB.remHits === remNeeded) {
          for (const d of [...possible]) {
            if (!definite.has(d) && !infoA.set.has(d) && !infoB.set.has(d) && possible.delete(d)) {
              pairMutated = true;
            }
          }
        }
        if (infoA.remHits - infoB.remHits === onlyA.length && commitPairDiff(onlyA, onlyB)) {
          pairMutated = true;
        }
        if (infoB.remHits - infoA.remHits === onlyB.length && commitPairDiff(onlyB, onlyA)) {
          pairMutated = true;
        }
        if (pairMutated) {
          changed = true;
          infoA = summary(clues[a]);
          if (infoA.remHits < 0 || infoA.remHits > infoA.undecided.length) return false;
        }
      }
    }

    if (definite.size > 4 || possible.size < 4) return false;
    if (definite.size === 4) {
      for (const d of [...possible]) {
        if (!definite.has(d) && possible.delete(d)) changed = true;
      }
    }
    if (possible.size === 4) {
      for (const d of possible) {
        if (!definite.has(d)) {
          definite.add(d);
          changed = true;
        }
      }
    }
  }

  return definite.size === 4;
}

function buildCustomDailyPuzzle({ schedule, targetStars, rng, calibrated = false }) {
  const specialtyId = schedule.id;
  const allowRepeats = schedule.allowRepeats;
  const distinctCodes = getAllCodes(4, false);
  const repeatCodes = allowRepeats ? getAllCodes(4, true) : distinctCodes;

  // Liar (Thu) & Ultimate (Sun) reuse nightmare generator with Daily star-level selection
  if (specialtyId === 'liar' || specialtyId === 'ultimate') {
    const mode = specialtyId === 'ultimate' ? 'ultimate' : 'classic';
    const rule = { id: specialtyId, kind: 'none', param: null, summary: schedule.shortRule };
    const filterUlt3Hits = calibrated && specialtyId === 'ultimate' && targetStars >= 4;
    const samples = filterUlt3Hits ? 4 : targetStars >= 4 ? 2 : 1;
    let chosen = null;
    let chosenThreeHits = Infinity;
    for (let s = 0; s < samples; s++) {
      const p = generatePuzzle(4, 'nightmare', mode, {
        rng,
        allowAmbiguous: specialtyId !== 'liar',
      });
      p.difficulty = `daily-${targetStars}`;
      p.dailyRule = rule;
      if (filterUlt3Hits) {
        const honestThreeHits = p.clues.filter(
          (c) => !c.isLiar && (c.total ?? c.placed + c.wrongPos) >= 3
        ).length;
        const pZeros = p.clues.filter((c) => c.placed === 0).length;
        const cZeros = chosen ? chosen.clues.filter((c) => c.placed === 0).length : -1;
        if (
          !chosen ||
          honestThreeHits < chosenThreeHits ||
          (honestThreeHits === chosenThreeHits && pZeros > cZeros)
        ) {
          chosen = p;
          chosenThreeHits = honestThreeHits;
        }
        if (chosenThreeHits === 0) break;
      } else if (
        !chosen ||
        (targetStars >= 4 &&
          p.clues.filter((c) => c.placed === 0).length >
            chosen.clues.filter((c) => c.placed === 0).length)
      ) {
        chosen = p;
      }
    }
    return { puzzle: chosen, rule, poolSize: repeatCodes.length, hardAnalysis: null };
  }

  let rule;
  let pool;
  if (specialtyId === 'checksum') {
    rule = pickChecksumRule(rng, calibrated);
    pool = getRulePool(rule, false);
  } else if (specialtyId === 'twin') {
    rule = { id: 'twin', kind: 'twin', param: null, summary: schedule.shortRule };
    pool = getRulePool(rule, true);
  } else if (specialtyId === 'blindfold') {
    rule = { id: 'blindfold', kind: 'ascending', param: null, summary: schedule.shortRule };
    pool = getRulePool(rule, false);
  } else {
    rule = { id: specialtyId, kind: 'none', param: null, summary: schedule.shortRule };
    pool = repeatCodes;
  }

  // Guess space: distinct codes keep clues crisp; repeats/twin allow occasional repeat guesses
  const guessSpace =
    specialtyId === 'repeats' || specialtyId === 'twin' ? repeatCodes : distinctCodes;
  const checkHardProfile =
    calibrated &&
    (specialtyId === 'classic' ||
      specialtyId === 'zerolock' ||
      specialtyId === 'redacted');
  const checkBlindfoldProfile = calibrated && specialtyId === 'blindfold';
  const getHardAnalysis = (candidate) => {
    if (checkHardProfile) return analyzeClassicHardBoard(candidate.clues, 4);
    if (checkBlindfoldProfile) {
      const collapsed = blindfoldPairSolved(candidate.clues);
      return { pairDigitsSolved: collapsed, tier: collapsed ? 'classic' : 'strict' };
    }
    return null;
  };

  let bestPuzzle = null;
  let bestAnalysis = null;
  let bestGap = Infinity;
  const maxAttempts =
    calibrated && specialtyId === 'checksum' && targetStars >= 4
      ? 24
      : calibrated && (specialtyId === 'blackout' || specialtyId === 'checksum' || specialtyId === 'twin')
        ? 16
        : checkBlindfoldProfile
          ? targetStars >= 4
            ? 16
            : 10
          : calibrated && targetStars >= 4
            ? 12
            : 6;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let secret = pool[Math.floor(rng() * pool.length)];
    if (specialtyId === 'repeats' && attempt < 4 && new Set(secret).size === 4) {
      // Strongly prefer secrets that actually contain at least one repeated digit on Repeats Vault
      secret = pool[Math.floor(rng() * pool.length)];
    }

    const candidate = selectCluesForPool({
      secret,
      pool,
      guessSpace,
      allowRepeats,
      targetStars,
      rule,
      specialtyId,
      rng,
      calibrated,
    });
    if (!candidate) continue;

    const analysis = getHardAnalysis(candidate);

    // Score closeness to targetStars deduction depth
    let gap = 0;
    if (checkHardProfile) {
      const tier = candidate.grade?.tier ?? 1;
      const hyp = candidate.grade?.hypotheses ?? 0;
      const desiredTier = targetStars === 1 ? 1 : targetStars <= 3 ? 2 : 3;
      gap = Math.abs(tier - desiredTier) * 10;
      if (targetStars >= 4) {
        if (analysis.pairDigitsSolved) gap += 25;
        if (!analysis.multipleDigitSets) gap += 12;
        if (analysis.hasDisjointSum) gap += 8;
        if (tier < 2) gap += 10;
        gap += Math.max(0, 8 - hyp);
      }
      if (specialtyId === 'redacted' && targetStars >= 3 && !hasSecretRedaction(candidate)) {
        gap += 6;
      }
    } else if (checkBlindfoldProfile) {
      const threeHits = candidate.clues.filter((c) => c.placed + c.wrongPos >= 3).length;
      if (targetStars >= 4) {
        gap =
          (analysis.pairDigitsSolved ? 25 : 0) +
          threeHits * 20 +
          (candidate.clues.length < 5 ? 8 : 0) +
          (candidate.clues.length > 6 ? 4 : 0);
      } else if (targetStars === 3) {
        gap = threeHits * 15 + (candidate.clues.length < 4 ? 6 : 0);
      }
    } else if (calibrated && specialtyId === 'blackout') {
      const qCount = countTotalRedactions(candidate.clues);
      const desiredQ = targetStars <= 2 ? 5 : targetStars === 3 ? 7 : targetStars === 4 ? 8 : 9;
      gap =
        Math.abs(desiredQ - qCount) * 4 +
        (candidate.clues.length > 7 ? 4 : 0) +
        (hasSecretRedaction(candidate) ? 0 : 4);
    } else if (calibrated && specialtyId === 'checksum' && targetStars >= 4) {
      const unconstrainedSols = findSolutions(candidate.clues, 4, { allowRepeats: false });
      const unconstrained = unconstrainedSols.length;
      const digitSets = new Set(unconstrainedSols.map((c) => [...c].sort().join(''))).size;
      const nonZeroPlaced = candidate.clues.filter((c) => c.placed > 0).length;
      const idealMin = pool.length <= 1200 ? 8 : 4;
      const idealMax = pool.length <= 1200 ? 20 : 14;
      gap =
        nonZeroPlaced * 20 +
        Math.max(0, 4 - candidate.clues.length) * 15 +
        Math.max(0, candidate.clues.length - 5) * 4 +
        Math.max(0, digitSets - 3) * 6 +
        Math.max(0, idealMin - unconstrained) * 2 +
        Math.max(0, unconstrained - idealMax);
    } else if (!allowRepeats && specialtyId === 'classic') {
      const tier = candidate.grade?.tier ?? 1;
      const hyp = candidate.grade?.hypotheses ?? 0;
      const desiredTier = targetStars === 1 ? 1 : targetStars <= 3 ? 2 : 3;
      gap = Math.abs(tier - desiredTier) * 10 + (targetStars >= 4 ? Math.max(0, 5 - hyp) : 0);
    } else if (targetStars >= 4) {
      const zeroCount = candidate.clues.filter((c) => c.placed === 0).length;
      gap = Math.max(0, candidate.clues.length - 4) + Math.max(0, 3 - zeroCount);
    }

    if (gap < bestGap) {
      bestGap = gap;
      bestPuzzle = candidate;
      bestAnalysis = analysis;
      if (gap <= (calibrated && targetStars >= 4 ? 2 : 4)) break;
    }
  }

  if (bestPuzzle) {
    return { puzzle: bestPuzzle, rule, poolSize: pool.length, hardAnalysis: bestAnalysis };
  }

  // Relaxed retry pass still strictly enforcing specialty pool, rules, and uniqueness
  for (let retry = 0; retry < 24; retry++) {
    const secret = pool[Math.floor(rng() * pool.length)];
    const candidate = selectCluesForPool({
      secret,
      pool,
      guessSpace,
      allowRepeats,
      targetStars,
      rule,
      specialtyId,
      rng,
      relaxedMode: true,
      calibrated,
    });
    if (candidate) {
      return { puzzle: candidate, rule, poolSize: pool.length, hardAnalysis: getHardAnalysis(candidate) };
    }
  }

  throw new Error(`Failed to generate rule-valid Daily Vault for ${specialtyId}`);
}

function makeBonusClue(digits, placed, wrongPos, bonusIndex) {
  return {
    digits,
    placed,
    wrongPos,
    total: placed + wrongPos,
    ambiguous: false,
    redactedIndex: null,
    redactedIndices: null,
    isLiar: false,
    truePlaced: placed,
    trueWrongPos: wrongPos,
    isBonus: true,
    bonusIndex,
  };
}

function buildBonusClues(puzzle, rng) {
  const { secret, clues } = puzzle;
  const secretSet = new Set(secret);
  const disjoint = [];
  for (let d = 0; d <= 9; d++) {
    if (!secretSet.has(d)) disjoint.push(d);
  }

  const used = new Set([secret.join(''), ...clues.map((c) => c.digits.join(''))]);

  const pickUnique = (buildCandidate, targetPlaced, targetWrongPos) => {
    for (let t = 0; t < 120; t++) {
      const digits = buildCandidate();
      if (!digits) continue;
      const key = digits.join('');
      if (used.has(key)) continue;
      const fb = evaluateGuess(secret, digits);
      if (fb.placed === targetPlaced && fb.wrongPos === targetWrongPos) {
        used.add(key);
        return { digits, placed: fb.placed, wrongPos: fb.wrongPos };
      }
    }
    return null;
  };

  let b1 = pickUnique(() => {
    const slots = shuffleWithRng([0, 1, 2, 3], rng);
    const dis = shuffleWithRng(disjoint, rng);
    const out = [dis[0], dis[1], dis[2], dis[3]];
    out[slots[0]] = secret[slots[0]];
    out[slots[1]] = secret[slots[2]];
    return out;
  }, 1, 1);

  if (!b1) {
    b1 = pickUnique(() => {
      const slots = shuffleWithRng([0, 1, 2, 3], rng);
      const dis = shuffleWithRng(disjoint, rng);
      const out = [dis[0], dis[1], dis[2], dis[3]];
      out[slots[0]] = secret[slots[0]];
      return out;
    }, 1, 0);
  }

  const b2 = pickUnique(() => shuffleWithRng(disjoint, rng).slice(0, 4), 0, 0);

  const b3 = pickUnique(() => {
    const slots = shuffleWithRng([0, 1, 2, 3], rng);
    const dis = shuffleWithRng(disjoint, rng);
    const out = secret.slice();
    out[slots[0]] = dis[0];
    out[slots[1]] = dis[1];
    return out;
  }, 2, 0);

  const b4 = pickUnique(() => {
    const slots = shuffleWithRng([0, 1, 2, 3], rng);
    const dis = shuffleWithRng(disjoint, rng);
    const out = secret.slice();
    out[slots[0]] = dis[0];
    return out;
  }, 3, 0);

  return [b1, b2, b3, b4].map((entry, idx) =>
    makeBonusClue(entry.digits, entry.placed, entry.wrongPos, idx)
  );
}

/**
 * Deterministically generate the 4-digit Daily Vault for a YYYY-MM-DD date key.
 */
export function generateDailyPuzzle(dateKey, options = {}) {
  const { seedSalt = '', blockFiveStar = false } = options;
  const schedule = getScheduleForDate(dateKey);
  const targetStars = getTargetDailyStars(dateKey, schedule.id, seedSalt);
  const backToBack5Blocked =
    blockFiveStar ||
    (rollRawStars(dateKey, seedSalt) === 5 &&
      rollRawStars(getPreviousDateKey(dateKey), seedSalt) === 5);
  const seedStr = seedSalt
    ? `crack-the-code-daily-v2:${dateKey}:${seedSalt}`
    : `crack-the-code-daily-v2:${dateKey}`;
  const rng = mulberry32(hashSeed(seedStr));

  const calibrated = dateKey >= DAILY_STAR_CALIBRATION_START;
  const { puzzle, rule, poolSize, hardAnalysis } = buildCustomDailyPuzzle({
    schedule,
    targetStars,
    rng,
    calibrated,
  });

  const { complexityScore, stars } = measureDailyComplexity({
    puzzle,
    poolSize,
    targetStars,
    specialtyId: schedule.id,
    allowBackToBack5: !backToBack5Blocked,
    calibrated,
    hardAnalysis,
  });

  const bonusClues = buildBonusClues(puzzle, rng);

  return {
    dateKey,
    vaultNumber: getVaultNumber(dateKey),
    seedVersion: DAILY_SEED_VERSION,
    schedule,
    rule,
    stars: blockFiveStar && stars === 5 ? 4 : stars,
    targetStars,
    complexityScore,
    puzzle,
    bonusClues,
  };
}

export function computeDailyScore({ solved, bonusRevealed = 0, wrongAttempts = 0 }) {
  if (!solved) {
    return { score: 0, rank: 'Locked Out' };
  }
  let bonusPenalty = 0;
  for (let i = 0; i < bonusRevealed && i < BONUS_CLUE_COSTS.length; i++) {
    bonusPenalty += BONUS_CLUE_COSTS[i];
  }
  const score = Math.max(50, 1000 - bonusPenalty - 100 * wrongAttempts);

  let rank = 'Cracked';
  if (score === 1000) rank = 'Grandmaster';
  else if (score >= 850) rank = 'Master';
  else if (score >= 650) rank = 'Expert';
  else if (score >= 450) rank = 'Sharp';

  return { score, rank };
}

export function formatElapsed(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatShareText({
  vaultNumber,
  schedule,
  stars = 3,
  score,
  rank,
  bonusRevealed = 0,
  attempts = 0,
  solved = false,
  elapsedSeconds = 0,
  includeTimer = true,
  streak = 0,
  isArchive = false,
}) {
  const grid = BONUS_CLUE_COSTS.map((_, i) => (i < bonusRevealed ? '🟨' : '⬜')).join('');
  const tryLabel = `${attempts} ${attempts === 1 ? 'try' : 'tries'}`;
  const header = `Code Crackle Daily #${vaultNumber} · ${schedule.day} (${schedule.title} · ${formatStars(stars)})${isArchive ? ' [Archive]' : ''}`;
  const timeSuffix = includeTimer ? ` · ${formatElapsed(elapsedSeconds)}` : '';
  const outcome = solved
    ? `Score: ${score}/1000 (${rank}) · ${tryLabel}${timeSuffix}`
    : `Vault Lockdown (0/1000) · ${tryLabel}${timeSuffix}`;

  const lines = [header, outcome, `Bonus clues: ${grid} (${bonusRevealed}/4)`];
  if (!isArchive) {
    lines.push(`Streak: ${streak}`);
  }
  lines.push('https://codecrackle.app');
  return lines.join('\n');
}
