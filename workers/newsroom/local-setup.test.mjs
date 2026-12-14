import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import worker from './index.js';
import { bootstrapLocalDatabase } from './local-setup.mjs';

crypto.subtle.timingSafeEqual ??= timingSafeEqual;

async function derive(password, salt) {
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('panther-password-v1:' + salt), iterations: 600000 },
    material,
    256
  );
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}

function makeD1Adapter(db) {
  return {
    batch(items) {
      return items.map(item => item.run());
    },
    prepare(sql) {
      const stmt = db.prepare(sql);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        all() { return { results: stmt.all(...args) }; },
        first() { return stmt.get(...args); },
        run() { return { meta: stmt.run(...args) }; }
      };
    }
  };
}

test('local setup initializes fresh isolated DB, refuses reruns, and completes first sign-in with mail disabled', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'newsroom-local-'));
  const dbPath = join(dir, 'local.sqlite');
  const scriptPath = fileURLToPath(new URL('./local-setup.mjs', import.meta.url));

  try {
    // Run CLI helper on fresh isolated DB
    const stdout = execFileSync(process.execPath, [scriptPath, '--db', dbPath], { encoding: 'utf8' });
    const match = stdout.match(/^https:\/\/localhost:8787\/#password=([a-f0-9]{64})$/m);
    assert(match, 'Expected single-use https://localhost:8787/#password= setup URL');
    const token = match[1];

    // Verify safe rerun refuses to overwrite initialized roster
    assert.throws(
      () => execFileSync(process.execPath, [scriptPath, '--db', dbPath], { encoding: 'utf8', stdio: 'pipe' }),
      err => /Refusing to overwrite an initialized staff roster/.test(String(err.stderr))
    );

    // Verify safety guards for non-local origins and live org domains
    assert.throws(
      () => bootstrapLocalDatabase({ dbPath: join(dir, 'other.sqlite'), origin: 'http://localhost:8787' }),
      /https:\/\/localhost/
    );
    assert.throws(
      () => bootstrapLocalDatabase({ dbPath: join(dir, 'other2.sqlite'), email: 'person@pccc.edu' }),
      /synthetic email/
    );

    // Exercise actual Worker fetch() flow with mail disabled and separate local PASSWORD_PEPPER
    const db = new DatabaseSync(dbPath);
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
      for (const expected of ['staff', 'sessions', 'stories', 'activity', 'mail', 'photos', 'announcements', 'recipients', 'password_links']) {
        assert(tables.includes(expected), `Missing table ${expected}`);
      }

      const limiter = { limit: async () => ({ success: true }) };
      const env = {
        PASSWORD_PEPPER: 'local-only-pepper-' + crypto.randomUUID(),
        AUTH_LIMIT: limiter,
        RESET_LIMIT: limiter,
        DB: makeD1Adapter(db),
        ASSETS: { fetch: async () => new Response('ok') }
      };

      const postApi = async (body, cookie = '') => {
        const headers = {
          'Origin': 'https://localhost:8787',
          'Content-Type': 'application/json'
        };
        if (cookie) headers['Cookie'] = cookie;
        return worker.fetch(
          new Request('https://localhost:8787/api', { method: 'POST', headers, body: JSON.stringify(body) }),
          env,
          { waitUntil() {} }
        );
      };

      // Unauthenticated dashboard is rejected
      assert.equal((await postApi({ action: 'dashboard' })).status, 401);

      // Redeem local setup link
      const linkRes = await postApi({ action: 'link', token });
      assert.equal(linkRes.status, 200);
      const { email, salt } = await linkRes.json();
      assert.equal(email, 'admin@example.test');

      // Set personal password via PBKDF2-SHA256 proof
      const chosenPassword = 'correct horse battery staple local';
      const proof = await derive(chosenPassword, salt);
      const setRes = await postApi({ action: 'setPassword', token, proof });
      assert.equal(setRes.status, 200);
      assert.deepEqual(await setRes.json(), { saved: true });

      // Single-use link cannot be replayed
      assert.equal((await postApi({ action: 'setPassword', token, proof })).status, 400);

      // Sign in with newly created password
      const saltRes = await postApi({ action: 'salt', email });
      assert.equal(saltRes.status, 200);
      const { salt: loginSalt } = await saltRes.json();
      const loginProof = await derive(chosenPassword, loginSalt);
      const loginRes = await postApi({ action: 'login', email, proof: loginProof });
      assert.equal(loginRes.status, 200);

      const setCookie = loginRes.headers.get('Set-Cookie');
      assert(setCookie && setCookie.startsWith('__Host-newsroom='), 'Expected __Host-newsroom session cookie');
      const cookiePair = setCookie.split(';')[0];

      // Authenticated dashboard works with mail disabled
      const dashRes = await postApi({ action: 'dashboard' }, cookiePair);
      assert.equal(dashRes.status, 200);
      const dash = await dashRes.json();
      assert.equal(dash.me.role, 'Administrator');
      assert.equal(dash.me.email, 'admin@example.test');
      assert.equal(dash.mail, false);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
