import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { Database } from '../server/db.js';
import { openPostgres } from '../server/postgres.js';
import { createServer } from '../server/index.js';
import { seed } from '../server/seed/seed.js';

test('unavailable PostgreSQL never falls back to local seed', async () => {
  await assert.rejects(openPostgres('postgres://localhost:1/invalid', '.', { allowFresh: true }));
});

test('PostgreSQL import, rollback, auth, durable assets and stale writer protection',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const url = new URL(process.env.TEST_DATABASE_URL);
    const admin = new pg.Client({ connectionString: url.href });
    await admin.connect();
    const name = 'robis_test_' + randomBytes(10).toString('hex');
    await admin.query('CREATE DATABASE ' + name);
    url.pathname = '/' + name;
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'robis-source-'));
    let srv;
    t.after(async () => {
      if (srv) await srv.close();
      await admin.query('DROP DATABASE ' + name);
      await admin.end();
      fs.rmSync(source, { recursive: true, force: true });
    });
    const open = () => openPostgres(url.href, source);
    await assert.rejects(open(), /source required/);
    const legacy = new Database(source);
    seed(legacy);
    legacy.data.settings = { closing: { on: true } };
    legacy.data.farewell = { on: true, wall: [], nextId: 1 };
    legacy.data.datastores = { 12: { score: { test: 42 } } };
    legacy.writeThumb('game', 555, 'AAEC/w==');
    legacy.flush();
    const original = fs.readFileSync(legacy.file);
    fs.writeFileSync(legacy.placePath(555), '{');
    await assert.rejects(open(), SyntaxError);
    legacy.writePlace(555, { version: 1 });
    const db = await open();
    assert.deepEqual(db.data, JSON.parse(original));
    assert.deepEqual(db.readPlace(555), { version: 1 });
    assert.equal(fs.readFileSync(db.thumbPath('game', 555), 'base64'), 'AAEC/w==');
    const start = async db => {
      srv = createServer({ db, quiet: true, adminCode: 'test-only' });
      await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
    };
    const auth = async (action, cookie = '') => {
      const response = await fetch('http://127.0.0.1:' + srv.server.address().port + '/api/auth/' + action, {
        method: cookie ? 'GET' : 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: cookie ? undefined : JSON.stringify({ username: 'RevivalTester', password: 'testing123' }),
      });
      assert.equal(response.status, 200);
      return { user: (await response.json()).user, cookie: response.headers.getSetCookie().map(s => s.split(';')[0]).join('; ') };
    };
    await start(db);
    assert.equal(db.data.settings.closing.on, false);
    assert.equal(db.data.farewell.on, false);
    const account = await auth('signup');
    const id = account.user.id;
    const stale = await open();
    assert.ok(stale.data.users[id]);
    db.data.users[id].robits = 987;
    db.data.inventory[id].push(12345);
    db.writePlace(555, { version: 2 });
    db.writeThumb('game', 555, 'AQID');
    await srv.close();
    srv = null;
    await assert.rejects(stale.close(), /Stale Robis writer/);
    assert.deepEqual(fs.readFileSync(legacy.file), original);
    fs.writeFileSync(legacy.file, 'invalid old copy');
    const reopened = await open();
    await start(reopened);
    assert.equal((await auth('me', account.cookie)).user.id, id);
    assert.equal((await auth('login')).user.id, id);
    assert.equal(reopened.data.users[id].robits, 987);
    assert.ok(reopened.data.inventory[id].includes(12345));
    assert.equal(reopened.data.datastores[12].score.test, 42);
    assert.deepEqual(reopened.readPlace(555), { version: 2 });
    assert.equal(fs.readFileSync(reopened.thumbPath('game', 555), 'base64'), 'AQID');
  });
