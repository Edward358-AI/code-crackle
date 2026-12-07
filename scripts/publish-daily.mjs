import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DAILY_EPOCH,
  DAILY_SEED_VERSION,
  DAILY_TIME_ZONE,
  findDailySolutions,
  formatPacificDateKey,
  generateDailyPuzzle,
  getNextDateKey,
  getPreviousDateKey,
  matchesVaultRule,
  parseDateKeyUtcMs,
} from '../src/daily.js';
import { evaluateGuess } from '../src/puzzle.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'public', 'data', 'dailies.json');

function parseArgs(argv) {
  let explicitDate = null;
  let tomorrow = false;
  let force = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tomorrow') {
      tomorrow = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg === '--date') {
      explicitDate = argv[++i];
      if (!explicitDate) throw new Error('Missing value for --date YYYY-MM-DD');
    } else if (arg.startsWith('--date=')) {
      explicitDate = arg.slice('--date='.length);
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  let targetDateKey = explicitDate ?? formatPacificDateKey(new Date());
  parseDateKeyUtcMs(targetDateKey);
  if (!explicitDate && tomorrow) {
    targetDateKey = getNextDateKey(targetDateKey);
  }
  return { targetDateKey, force };
}

function assertValidDaily(daily) {
  const { dateKey, puzzle, rule, bonusClues } = daily;
  if (!matchesVaultRule(puzzle.secret, rule)) {
    throw new Error(`Vault ${dateKey} secret failed rule ${rule.summary}`);
  }
  const baseSolutions = findDailySolutions(puzzle);
  if (
    baseSolutions.length !== 1 ||
    baseSolutions[0].join('') !== puzzle.secret.join('')
  ) {
    throw new Error(`Vault ${dateKey} failed uniqueness check`);
  }
  if (!Array.isArray(bonusClues) || bonusClues.length !== 4) {
    throw new Error(`Vault ${dateKey} missing 4 bonus clues`);
  }
  for (const b of bonusClues) {
    const fb = evaluateGuess(puzzle.secret, b.digits);
    if (b.placed !== fb.placed || b.wrongPos !== fb.wrongPos || b.isLiar) {
      throw new Error(`Vault ${dateKey} has dishonest bonus clue`);
    }
  }
}

async function readManifest() {
  try {
    const raw = await fs.readFile(MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.vaults === 'object' && parsed.vaults !== null) {
      return parsed;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return {
    version: DAILY_SEED_VERSION,
    timeZone: DAILY_TIME_ZONE,
    epoch: DAILY_EPOCH,
    latestDateKey: null,
    updatedAt: null,
    vaults: {},
  };
}

async function main() {
  const { targetDateKey, force } = parseArgs(process.argv.slice(2));
  if (parseDateKeyUtcMs(targetDateKey) < parseDateKeyUtcMs(DAILY_EPOCH)) {
    throw new Error(`Target date ${targetDateKey} is before epoch ${DAILY_EPOCH}`);
  }

  const seedSalt = process.env.DAILY_SEED_SALT || '';
  const manifest = await readManifest();
  const vaults = { ...manifest.vaults };
  const added = [];
  let cursor = DAILY_EPOCH;

  while (parseDateKeyUtcMs(cursor) <= parseDateKeyUtcMs(targetDateKey)) {
    const shouldGenerate = !vaults[cursor] || (force && cursor === targetDateKey);
    if (shouldGenerate) {
      const prevStars = vaults[getPreviousDateKey(cursor)]?.stars ?? 0;
      const daily = generateDailyPuzzle(cursor, {
        seedSalt,
        blockFiveStar: prevStars === 5,
      });
      assertValidDaily(daily);
      vaults[cursor] = daily;
      added.push(`${cursor} (#${daily.vaultNumber} ${daily.schedule.title} ${daily.stars}*)`);
    }
    cursor = getNextDateKey(cursor);
  }

  if (added.length === 0) {
    console.log(`Already published through ${targetDateKey}; no changes needed.`);
    return;
  }

  const sortedKeys = Object.keys(vaults).sort();
  const sortedVaults = {};
  for (const key of sortedKeys) {
    sortedVaults[key] = vaults[key];
  }

  const nextManifest = {
    version: DAILY_SEED_VERSION,
    timeZone: DAILY_TIME_ZONE,
    epoch: DAILY_EPOCH,
    latestDateKey: sortedKeys[sortedKeys.length - 1] ?? null,
    updatedAt: new Date().toISOString(),
    vaults: sortedVaults,
  };

  await fs.mkdir(path.dirname(MANIFEST_PATH), { recursive: true });
  await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf8');
  console.log(`Published ${added.length} vault(s): ${added.join(', ')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
