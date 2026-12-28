// The engine needs synchronous place reads and Express serves files by path.
// A disposable cache keeps that interface. PostgreSQL owns the durable copy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { Database } from './db.js';
import { restore } from './backup.js';
import { seed } from './seed/seed.js';

const folders = ['places', 'thumbs', 'appeals'];

async function transaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function cacheFile(dir, name, bytes) {
  if (name !== 'db.json' && !/^(places|thumbs|appeals)\/[\w-]+\.[\w]+$/.test(name)) {
    throw new Error('Unexpected Robis file name');
  }
  if (name.startsWith('places/')) JSON.parse(bytes.toString());
  fs.writeFileSync(path.join(dir, name), bytes);
}

async function bootstrap(client, dir, source, backup, allowFresh) {
  if (!fs.existsSync(path.join(source, 'db.json'))) {
    if (folders.some(f => fs.existsSync(path.join(source, f)) && fs.readdirSync(path.join(source, f)).length)) {
      throw new Error('Missing db.json alongside legacy files');
    }
    if (backup) {
      if (!await restore(backup, dir) || !fs.existsSync(path.join(dir, 'db.json'))) throw new Error('Missing backup');
    } else {
      if (!allowFresh) throw new Error('Robis migration source required');
      seed(new Database(dir));
    }
    source = dir;
  }
  const names = ['db.json'];
  for (const folder of folders) {
    const base = path.join(source, folder);
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isFile()) throw new Error('Unexpected legacy file');
      names.push(folder + '/' + entry.name);
    }
  }
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(source, name));
    cacheFile(dir, name, bytes);
    await client.query('INSERT INTO robis.files(name, body) VALUES ($1, $2)', [name, bytes]);
  }
}

export async function openPostgres(connectionString, source, { backup, allowFresh = false, onFailure } = {}) {
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error('Invalid DATABASE_URL');
  if (/\.supabase\.(com|co)$/.test(url.hostname)) url.searchParams.set('sslmode', 'verify-full');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robis-cache-'));
  const pool = new pg.Pool({ connectionString: url.href, max: 1, connectionTimeoutMillis: 10000, query_timeout: 30000 });
  pool.on('error', () => console.error('[db] idle connection lost'));
  try {
    for (const f of folders) fs.mkdirSync(path.join(dir, f));
    return await transaction(pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(190019)');
      await client.query('CREATE SCHEMA IF NOT EXISTS robis');
      await client.query(`CREATE TABLE IF NOT EXISTS robis.files (
        name text PRIMARY KEY, body bytea NOT NULL, revision bigint NOT NULL DEFAULT 1
      )`);
      // Lock the root while reading assets. All writers update this row first.
      const root = await client.query("SELECT revision, body FROM robis.files WHERE name='db.json' FOR UPDATE");
      if (!root.rowCount) {
        if ((await client.query('SELECT 1 FROM robis.files LIMIT 1')).rowCount) throw new Error('Incomplete Robis database');
        await bootstrap(client, dir, source, backup, allowFresh);
      } else {
        cacheFile(dir, 'db.json', root.rows[0].body);
        await client.query("DECLARE assets CURSOR FOR SELECT name, body FROM robis.files WHERE name <> 'db.json'");
        for (;;) {
          const batch = await client.query('FETCH 10 FROM assets');
          if (!batch.rowCount) break;
          for (const row of batch.rows) cacheFile(dir, row.name, row.body);
        }
      }
      return new PostgresDatabase(dir, pool, root.rows[0]?.revision ?? '1', onFailure);
    });
  } catch (error) {
    await pool.end();
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

class PostgresDatabase extends Database {
  constructor(dir, pool, revision, onFailure) {
    super(dir);
    for (const id of [...Object.keys(this.data.games), ...Object.keys(this.data.places || {})]) {
      if (!fs.existsSync(this.placePath(id))) throw new Error('Incomplete Robis places');
    }
    // Never replay historical fee, prize or showcase resets during a storage migration.
    this.preserveLegacy = true;
    this.pool = pool;
    this.revision = revision;
    this.changed = new Set();
    this.pending = Promise.resolve();
    this.onFailure = onFailure;
  }

  markFile(file) {
    this.changed.add(path.relative(this.dir, file).split(path.sep).join('/'));
    this.save();
  }
  writePlace(id, place) {
    super.writePlace(id, place);
    this.markFile(this.placePath(id));
  }
  writeThumb(kind, id, data) {
    super.writeThumb(kind, id, data);
    this.markFile(this.thumbPath(kind, id));
  }
  removeThumb(kind, id) {
    super.removeThumb(kind, id);
    this.markFile(this.thumbPath(kind, id));
  }

  // Coalesce writes during a transaction. A request waits for the batch
  // containing its changes before returning a successful JSON response.
  sync() { return this._timer ? this.flush() : this.pending; }

  flush() {
    clearTimeout(this._timer);
    this._timer = null;
    if (this.queued || this.failed) return this.pending;
    this.queued = true;
    this.pending = this.pending.then(async () => {
      this.queued = false;
      const body = Buffer.from(JSON.stringify(this.data));
      const files = Array.from(this.changed, name => {
        const file = path.join(this.dir, name);
        return [name, fs.existsSync(file) ? fs.readFileSync(file) : null];
      });
      this.changed.clear();
      this.revision = await transaction(this.pool, async client => {
        const result = await client.query(`UPDATE robis.files SET body=$1, revision=revision+1
          WHERE name='db.json' AND revision=$2 RETURNING revision`, [body, this.revision]);
        if (!result.rowCount) throw new Error('Stale Robis writer');
        for (const [name, bytes] of files) {
          if (!bytes) await client.query('DELETE FROM robis.files WHERE name=$1', [name]);
          else await client.query(`INSERT INTO robis.files(name,body) VALUES($1,$2)
            ON CONFLICT(name) DO UPDATE SET body=EXCLUDED.body`, [name, bytes]);
        }
        return result.rows[0].revision;
      });
    });
    this.pending.catch(() => {
      if (!this.failed) {
        this.failed = true;
        this.onFailure?.();
      }
    });
    return this.pending;
  }

  async close({ readOnly = false } = {}) {
    try { if (!readOnly) await this.flush(); }
    finally {
      await this.pool.end();
      fs.rmSync(this.dir, { recursive: true, force: true });
    }
  }
}
