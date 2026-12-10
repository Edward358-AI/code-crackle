import { readFileSync } from 'node:fs';
import {
  DAILY_EPOCH,
  DAILY_SEED_VERSION,
  DAILY_TIME_ZONE,
  findDailySolutions,
  formatPacificDateKey,
  generateDailyPuzzle,
  getNextDateKey,
  getPreviousDateKey,
  getSecondsUntilPacificMidnight,
  matchesVaultRule,
  parseDateKeyUtcMs,
} from '../src/daily.js';
import { evaluateGuess } from '../src/puzzle.js';
import { getSql, jsonResponse } from './_lib/server.js';

let cachedSeed = null;

function loadStaticSeed() {
  if (cachedSeed) return cachedSeed;
  try {
    const raw = readFileSync(new URL('../public/data/dailies.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw);
    cachedSeed = parsed?.vaults && typeof parsed.vaults === 'object' ? parsed.vaults : {};
  } catch {
    cachedSeed = {};
  }
  return cachedSeed;
}

function assertValidDaily(daily) {
  const { dateKey, puzzle, rule, bonusClues } = daily;
  if (!matchesVaultRule(puzzle.secret, rule)) {
    throw new Error(`Vault ${dateKey} secret failed rule ${rule?.summary ?? 'unknown'}`);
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

function isStaleLiarVault(dateKey, entry) {
  return (
    dateKey >= '2026-12-10' &&
    entry?.schedule?.id === 'liar' &&
    Array.isArray(entry?.puzzle?.clues) &&
    entry.puzzle.clues.some((c) => c.ambiguous)
  );
}

function buildVaultsFromSeed(seedVaults, todayKey, seedSalt) {
  const vaults = {};
  let cursor = DAILY_EPOCH;
  while (parseDateKeyUtcMs(cursor) <= parseDateKeyUtcMs(todayKey)) {
    const seeded = seedVaults[cursor];
    if (seeded && seeded.puzzle) {
      vaults[cursor] = seeded;
    } else {
      const prevStars = vaults[getPreviousDateKey(cursor)]?.stars ?? 0;
      const daily = generateDailyPuzzle(cursor, {
        seedSalt,
        blockFiveStar: prevStars === 5,
      });
      assertValidDaily(daily);
      vaults[cursor] = daily;
    }
    cursor = getNextDateKey(cursor);
  }
  return vaults;
}

function buildManifestPayload(vaults, nowDate) {
  const sortedKeys = Object.keys(vaults).sort();
  const sortedVaults = {};
  for (const key of sortedKeys) {
    sortedVaults[key] = vaults[key];
  }
  return {
    version: DAILY_SEED_VERSION,
    timeZone: DAILY_TIME_ZONE,
    epoch: DAILY_EPOCH,
    latestDateKey: sortedKeys[sortedKeys.length - 1] ?? null,
    updatedAt: nowDate.toISOString(),
    vaults: sortedVaults,
  };
}

export function createDailiesHandler(deps = {}) {
  const {
    getSql: resolveSql = getSql,
    hasDatabase = () => Boolean(process.env.DATABASE_URL),
    getSeedSalt = () => process.env.DAILY_SEED_SALT || '',
    now = () => new Date(),
    loadSeed = loadStaticSeed,
  } = deps;

  let tableReady = null;
  function ensureTable(sql) {
    if (!tableReady) {
      tableReady = sql`
        CREATE TABLE IF NOT EXISTS daily_vaults (
          date_key   TEXT PRIMARY KEY,
          payload    JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `.catch((err) => {
        tableReady = null;
        throw err;
      });
    }
    return tableReady;
  }

  async function GET() {
    const currentDate = now();
    const todayKey = formatPacificDateKey(currentDate);
    const ttl = Math.max(1, getSecondsUntilPacificMidnight(currentDate));
    const seedVaults = loadSeed();
    const seedSalt = getSeedSalt();

    let vaults;
    let cacheControl = `public, max-age=0, s-maxage=${ttl}, must-revalidate`;

    if (hasDatabase()) {
      try {
        const sql = resolveSql();
        await ensureTable(sql);

        const initialRows = await sql`
          SELECT date_key, payload
          FROM daily_vaults
          WHERE date_key <= ${todayKey}
          ORDER BY date_key ASC
        `;

        vaults = {};
        const staleKeys = new Set();
        for (const row of initialRows) {
          const parsed = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
          if (parsed && parsed.puzzle) {
            if (isStaleLiarVault(row.date_key, parsed)) {
              staleKeys.add(row.date_key);
              continue;
            }
            vaults[row.date_key] = parsed;
          }
        }

        let inserted = false;
        let cursor = DAILY_EPOCH;
        while (parseDateKeyUtcMs(cursor) <= parseDateKeyUtcMs(todayKey)) {
          if (!vaults[cursor]) {
            const seeded = seedVaults[cursor];
            const daily =
              seeded && seeded.puzzle
                ? seeded
                : generateDailyPuzzle(cursor, {
                    seedSalt,
                    blockFiveStar: (vaults[getPreviousDateKey(cursor)]?.stars ?? 0) === 5,
                  });
            if (!seeded || !seeded.puzzle) {
              assertValidDaily(daily);
            }
            const payloadJson = JSON.stringify(daily);
            if (staleKeys.has(cursor)) {
              await sql`
                INSERT INTO daily_vaults (date_key, payload)
                VALUES (${cursor}, ${payloadJson}::jsonb)
                ON CONFLICT (date_key) DO UPDATE SET payload = EXCLUDED.payload
              `;
            } else {
              await sql`
                INSERT INTO daily_vaults (date_key, payload)
                VALUES (${cursor}, ${payloadJson}::jsonb)
                ON CONFLICT (date_key) DO NOTHING
              `;
            }
            vaults[cursor] = daily;
            inserted = true;
          }
          cursor = getNextDateKey(cursor);
        }

        if (inserted) {
          const finalRows = await sql`
            SELECT date_key, payload
            FROM daily_vaults
            WHERE date_key <= ${todayKey}
            ORDER BY date_key ASC
          `;
          vaults = {};
          for (const row of finalRows) {
            const parsed = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
            if (parsed && parsed.puzzle) {
              vaults[row.date_key] = parsed;
            }
          }
        }
      } catch (err) {
        console.error('Failed to serve daily_vaults from Neon, falling back to static/in-memory generation:', err);
        vaults = buildVaultsFromSeed(seedVaults, todayKey, seedSalt);
        cacheControl = 'no-store';
      }
    } else {
      vaults = buildVaultsFromSeed(seedVaults, todayKey, seedSalt);
    }

    return jsonResponse(buildManifestPayload(vaults, currentDate), 200, {
      'Cache-Control': cacheControl,
    });
  }

  return { GET };
}

export const { GET } = createDailiesHandler();
