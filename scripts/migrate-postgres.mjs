// Run against a stopped, complete source. No game logic or seed on import.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupConfig } from '../server/backup.js';
import { openPostgres } from '../server/postgres.js';

try {
  const dir = process.env.ROBIS_DATA || fileURLToPath(new URL('../data', import.meta.url));
  const db = await openPostgres(process.env.DATABASE_URL, path.resolve(dir), { backup: backupConfig() });
  const { users, games, sessions } = db.data;
  console.log('PostgreSQL verified. Existing snapshots take priority.', {
    users: Object.keys(users).length, games: Object.keys(games).length, sessions: Object.keys(sessions).length,
  });
  await db.close({ readOnly: true });
} catch {
  console.error('Migration failed. Check DATABASE_URL, schema permissions and the complete source or encrypted backup.');
  process.exitCode = 1;
}
