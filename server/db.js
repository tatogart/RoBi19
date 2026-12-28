// Tiny JSON-file database. Everything lives in memory and is flushed to
// data/db.json shortly after each change. Places and thumbnails are stored as
// separate files so the main database stays small.
import fs from 'node:fs';
import path from 'node:path';

const EMPTY = () => ({
  meta: { version: 1, nextIds: { user: 1, game: 1, item: 1, message: 1 } },
  users: {},
  sessions: {},
  games: {},
  items: {},
  inventory: {}, // userId -> [itemId]
  friends: {}, // userId -> [userId]
  friendRequests: [], // {from, to, created}
  favorites: {}, // userId -> [gameId]
  votes: {}, // `${gameId}:${userId}` -> 1 | -1
  datastores: {}, // gameId -> storeName -> key -> value
  messages: [], // {id, from, to, subject, body, created, read}
  badges: {}, // userId -> [{gameId, name, awarded}]
  transactions: [],
});

export class Database {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'db.json');
    fs.mkdirSync(path.join(dir, 'places'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'thumbs'), { recursive: true });
    this.data = EMPTY();
    this.fresh = !fs.existsSync(this.file);
    if (!this.fresh) {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      // Early JSON versions omitted unused collections.
      for (const field of ['users', 'games', 'items', 'sessions', 'inventory']) {
        if (field !== 'users' && data?.[field] === undefined) continue;
        if (!data?.[field] || typeof data[field] !== 'object' || Array.isArray(data[field])) {
          throw new Error('Invalid Robis database');
        }
      }
      for (const kind of ['user', 'game', 'item']) {
        const next = data.meta?.nextIds?.[kind];
        if (!Number.isSafeInteger(next) || next < 1 || Object.keys(data[kind + 's'] || {}).some(id => +id >= next)) {
          throw new Error('Invalid Robis ID counters');
        }
      }
      this.data = { ...EMPTY(), ...data };
    }
    this._timer = null;
  }

  get isEmpty() { return Object.keys(this.data.users).length === 0; }

  nextId(kind) {
    const n = this.data.meta.nextIds;
    const id = n[kind] || 1;
    n[kind] = id + 1;
    return id;
  }

  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => this.flush(), 250);
  }

  flush() {
    clearTimeout(this._timer);
    this._timer = null;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  // ---- places ----
  placePath(gameId) { return path.join(this.dir, 'places', `${+gameId}.json`); }
  readPlace(gameId) {
    const p = this.placePath(gameId);
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  }
  writePlace(gameId, place) { fs.writeFileSync(this.placePath(gameId), JSON.stringify(place)); }

  // ---- thumbnails ----
  thumbPath(kind, id) { return path.join(this.dir, 'thumbs', `${kind}-${+id}.png`); }
  hasThumb(kind, id) { return fs.existsSync(this.thumbPath(kind, id)); }
  removeThumb(kind, id) { try { fs.rmSync(this.thumbPath(kind, id), { force: true }); } catch { /* not there */ } }
  writeThumb(kind, id, base64) { fs.writeFileSync(this.thumbPath(kind, id), Buffer.from(base64, 'base64')); }
}
