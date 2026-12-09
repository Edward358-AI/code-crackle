import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

try {
  process.loadEnvFile?.('.env.local');
} catch {
  // .env.local optional when DATABASE_URL is already set in env
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Missing DATABASE_URL. Run `vercel env pull .env.local` or set DATABASE_URL.');
  process.exit(1);
}

const schema = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
const sql = neon(url);
for (const stmt of schema.split(';').map((s) => s.trim()).filter(Boolean)) {
  await sql.query(stmt);
}
console.log('Initialized user_saves and daily_vaults schemas in Neon.');
