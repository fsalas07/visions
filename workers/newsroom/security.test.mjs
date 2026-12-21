import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import worker from './index.js';
import { deliver, reminders } from './mail.js';
import { issueLink } from './passwords.js';
import { bootstrapLocalDatabase } from './local-setup.mjs';

crypto.subtle.timingSafeEqual ??= timingSafeEqual;

const ORIGIN = 'https://newsroom.thepanthervision.com';
const sha256 = s => createHash('sha256').update(s).digest('hex');

function makeD1(db) {
  return {
    batch(items) {
      return items.map(item => item.run());
    },
    prepare(sql) {
      const stmt = db.prepare(sql);
      let args = [];
      return {
        bind(...values) { args = values.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v); return this; },
        all() { return { results: stmt.all(...args) }; },
        first() { return stmt.get(...args); },
        run() { return { meta: stmt.run(...args) }; }
      };
    }
  };
}

function makeFixture() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['schema.sql', 'photos.sql', 'announcements.sql', 'passwords.sql']) {
    db.exec(readFileSync(new URL(file, import.meta.url), 'utf8'));
  }
  const now = Math.floor(Date.now() / 1000);
  db.exec(`
    INSERT INTO staff(id,email,name,role,desk,manager,active,credential,expires,joined,epoch) VALUES
      (1,'admin@example.test','Admin User','Administrator','news',NULL,1,'cred-1',NULL,${now},0),
      (2,'advisor@example.test','Advisor User','Advisor','news',1,1,'cred-2',NULL,${now},0),
      (3,'eic@example.test','EiC User','Editor-in-Chief','news',2,1,'cred-3',NULL,${now},0),
      (4,'sec-news@example.test','News Editor','Section Editor','news',3,1,'cred-4',NULL,${now},0),
      (5,'sec-sports@example.test','Sports Editor','Section Editor','sports',3,1,'cred-5',NULL,${now},0),
      (6,'writer@example.test','Writer User','Writer','news',4,1,'cred-6',NULL,${now},0);
  `);
  const tokens = {};
  for (const [id, len] of [[1, 64], [2, 64], [3, 64], [4, 64], [5, 64], [6, 40]]) {
    const sessionTok = (id.toString(16)).repeat(len);
    tokens[id] = sessionTok;
    db.prepare('INSERT INTO sessions(digest,person,epoch,expires) VALUES(?,?,0,?)').run(sha256(sessionTok), id, now + 3600);
  }
  const limiter = { limit: async () => ({ success: true }) };
  const env = {
    PASSWORD_PEPPER: 'test-pepper-value',
    AUTH_LIMIT: limiter,
    RESET_LIMIT: limiter,
    DB: makeD1(db),
    ASSETS: { fetch: async () => new Response('ok', { status: 200 }) }
  };
  const post = (body, { cookie = '', headers = {}, rawBody, contentType = 'application/json' } = {}) => {
    const h = { Origin: ORIGIN, 'Content-Type': contentType, ...headers };
    if (cookie) h.Cookie = '__Host-newsroom=' + cookie;
    const payload = rawBody !== undefined ? rawBody : JSON.stringify(body);
    return worker.fetch(new Request(ORIGIN + '/api', { method: 'POST', headers: h, body: payload }), env, { waitUntil() {} });
  };
  return { db, env, tokens, post };
}

function makeWebp(fourCC = 'VP8 ', extra = 8, overrideChunkSize = null) {
  const bytes = new Uint8Array(16 + extra);
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  new DataView(bytes.buffer).setUint32(4, overrideChunkSize ?? (bytes.byteLength - 8), true);
  bytes.set(new TextEncoder().encode('WEBP'), 8);
  bytes.set(new TextEncoder().encode(fourCC), 12);
  return bytes;
}

test('security headers include CSP img-src blob:, HSTS, framing/COOP/CORP, and handle 304/204 ASSETS', async () => {
  const { db, env, post } = makeFixture();
  try {
    const res = await post({ action: 'dashboard' });
    assert.equal(res.status, 401);
    const csp = res.headers.get('Content-Security-Policy');
    assert.match(csp, /img-src 'self' blob:/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(res.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains');
    assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
    assert.equal(res.headers.get('Permissions-Policy'), 'camera=(), microphone=(), geolocation=()');
    assert.equal(res.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
    assert.equal(res.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(res.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');

    env.ASSETS.fetch = async () => new Response('<html></html>', {headers:{'Content-Type':'text/html; charset=utf-8'}});
    const home = await worker.fetch(new Request(ORIGIN + '/'), env, {waitUntil() {}});
    assert.equal(home.headers.get('Cache-Control'), 'no-store, no-transform');
    assert.equal(res.headers.get('Cache-Control'), 'no-store');

    for (const status of [204, 304]) {
      env.ASSETS.fetch = async () => new Response(null, { status });
      const assetRes = await worker.fetch(new Request(ORIGIN + '/desk.css'), env, { waitUntil() {} });
      assert.equal(assetRes.status, status);
      assert.match(assetRes.headers.get('Content-Security-Policy'), /img-src 'self' blob:/);
    }
  } finally {
    db.close();
  }
});

test('bounded body reader enforces 413 without Content-Length and rejects malformed inputs with 400', async () => {
  const { db, tokens, post } = makeFixture();
  try {
    // Streaming oversized JSON without Content-Length
    const bigStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"action":"dashboard","pad":"' + 'x'.repeat(170000) + '"}'));
        controller.close();
      }
    });
    const bigReq = new Request(ORIGIN + '/api', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: bigStream,
      duplex: 'half'
    });
    assert.equal(bigReq.headers.get('Content-Length'), null);
    const bigRes = await worker.fetch(bigReq, { ...makeFixture().env, DB: makeD1(db) }, { waitUntil() {} });
    assert.equal(bigRes.status, 413);

    // Malformed JSON, null, array, bad X-Photo, bad id, non-string field, control char email
    assert.equal((await post(null, { rawBody: '{broken' })).status, 400);
    assert.equal((await post(null, { rawBody: 'null' })).status, 400);
    assert.equal((await post(null, { rawBody: '[]' })).status, 400);
    assert.equal((await post(null, { contentType: 'image/webp', rawBody: makeWebp() })).status, 400);
    assert.equal((await post(null, { contentType: 'image/webp', headers: { 'X-Photo': '%E0%A4%A' }, rawBody: makeWebp() })).status, 400);
    assert.equal((await post({ action: 'open', id: 1.5 }, { cookie: tokens[1] })).status, 400);
    assert.equal((await post({ action: 'open', id: -2 }, { cookie: tokens[1] })).status, 400);
    assert.equal((await post({ action: 'forgot', email: ['a@example.test'] })).status, 400);
    assert.equal((await post({ action: 'forgot', email: 'a\u0007@example.test' })).status, 400);

    // Invalid calendar date rollover rejected; leap day accepted
    const baseAssign = { action: 'assign', title: 'Test', desk: 'news', term: 'Spring 2026', writer: 6, editor: 4, note: 'Go' };
    assert.equal((await post({ ...baseAssign, due: '2026-02-31' }, { cookie: tokens[4] })).status, 400);
    assert.equal((await post({ ...baseAssign, due: '2026-02-29' }, { cookie: tokens[4] })).status, 400);
    assert.equal((await post({ ...baseAssign, due: '2024-02-29' }, { cookie: tokens[4] })).status, 200);

    // Legacy 40-hex session token continues working
    assert.equal((await post({ action: 'dashboard' }, { cookie: tokens[6] })).status, 200);
  } finally {
    db.close();
  }
});

test('WebP upload validates header/size/FourCC and rejects oversized stream without Content-Length', async () => {
  const { db, tokens, post } = makeFixture();
  try {
    db.prepare("INSERT INTO stories(id,title,desk,term,writer,editor,due,stage,version,modified) VALUES(1,'Photo Story','news','Spring 2026',6,4,'2026-12-30','Assigned',1,0)").run();
    const meta = encodeURIComponent(JSON.stringify({ id: 1, version: 1, caption: 'Cap', credit: 'Cred' }));

    // Forged 8-byte RIFFWEBP
    const forged = await post(null, { cookie: tokens[6], contentType: 'image/webp', headers: { 'X-Photo': meta }, rawBody: new TextEncoder().encode('RIFFWEBP') });
    assert.equal(forged.status, 400);
    assert.match((await forged.json()).error, /valid WebP/i);

    // Wrong chunk size and wrong FourCC
    assert.equal((await post(null, { cookie: tokens[6], contentType: 'image/webp', headers: { 'X-Photo': meta }, rawBody: makeWebp('VP8 ', 8, 999) })).status, 400);
    assert.equal((await post(null, { cookie: tokens[6], contentType: 'image/webp', headers: { 'X-Photo': meta }, rawBody: makeWebp('XXXX', 8) })).status, 400);

    // Oversized streaming WebP without Content-Length
    const bigPhoto = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(810000));
        controller.close();
      }
    });
    const bigPhotoRes = await worker.fetch(new Request(ORIGIN + '/api', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'image/webp', 'X-Photo': meta, Cookie: '__Host-newsroom=' + tokens[6] },
      body: bigPhoto,
      duplex: 'half'
    }), { ...makeFixture().env, DB: makeD1(db) }, { waitUntil() {} });
    assert.equal(bigPhotoRes.status, 413);

    // Valid WebP accepted and served
    const valid = await post(null, { cookie: tokens[6], contentType: 'image/webp', headers: { 'X-Photo': meta }, rawBody: makeWebp('VP8L', 10) });
    assert.equal(valid.status, 200);
    const imgRes = await post({ action: 'image', id: 1 }, { cookie: tokens[6] });
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('Content-Type'), 'image/webp');
  } finally {
    db.close();
  }
});

test('published URL validation, writer-editor assign guard, stage preservation, and closeNotice override', async () => {
  const { db, tokens, post } = makeFixture();
  const realFetch = globalThis.fetch;
  try {
    db.prepare(`INSERT INTO stories(id,title,desk,term,writer,editor,due,stage,version,modified) VALUES
      (1,'Approved Story','news','Spring 2026',6,4,'2026-12-30','Approved',1,0),
      (2,'Submitted By Ed','news','Spring 2026',4,3,'2026-12-30','Submitted',1,0),
      (3,'In Progress Story','news','Spring 2026',6,4,'2026-12-30','In progress',1,0)`).run();

    globalThis.fetch = async url => {
      assert.equal(url, 'https://thepanthervision.com/news/approved-story');
      return new Response('<div id="article-body">Hello</div>', { status: 200 });
    };

    for (const bad of [
      'https://thepanthervision.com/news/',
      'https://thepanthervision.com/news/approved-story/',
      'https://thepanthervision.com/news/approved-story?ref=1',
      'https://thepanthervision.com/news/approved-story#top',
      'https://user@thepanthervision.com/news/approved-story',
      'https://thepanthervision.com/sports/approved-story',
      'https://evil.example/news/approved-story',
      'not a url'
    ]) {
      const r = await post({ action: 'published', id: 1, version: 1, link: bad }, { cookie: tokens[3] });
      assert.equal(r.status, 400, 'Expected 400 for ' + bad);
    }
    const okPub = await post({ action: 'published', id: 1, version: 1, link: 'https://thepanthervision.com/news/approved-story' }, { cookie: tokens[3] });
    assert.equal(okPub.status, 200);

    // Writer-editor cannot pull their own Submitted story back via assign
    const selfAssign = await post({ action: 'assign', id: 2, version: 1, title: 'Edited', desk: 'news', term: 'Spring 2026', writer: 6, editor: 3, due: '2026-12-31' }, { cookie: tokens[4] });
    assert.equal(selfAssign.status, 403);

    // Metadata edit on In progress story preserves In progress stage
    const metaEdit = await post({ action: 'assign', id: 3, version: 1, title: 'Updated Title', desk: 'news', term: 'Spring 2026', writer: 6, editor: 4, due: '2026-12-31' }, { cookie: tokens[4] });
    assert.equal(metaEdit.status, 200);
    assert.equal(db.prepare('SELECT stage FROM stories WHERE id=3').get().stage, 'In progress');

    // closeNotice: non-author Section Editor denied; Admin and Advisor can override
    db.prepare("INSERT INTO announcements(id,author,message,audience,created,requires_ack,emailed,closed) VALUES('n1',4,'Msg1','all',unixepoch(),0,0,NULL),('n2',4,'Msg2','all',unixepoch(),0,0,NULL)").run();
    assert.equal((await post({ action: 'closeNotice', noticeId: 'n1' }, { cookie: tokens[5] })).status, 403);
    assert.equal((await post({ action: 'closeNotice', noticeId: 'n1' }, { cookie: tokens[1] })).status, 200);
    assert.equal((await post({ action: 'closeNotice', noticeId: 'n2' }, { cookie: tokens[2] })).status, 200);
  } finally {
    globalThis.fetch = realFetch;
    db.close();
  }
});

test('password link deletion on 4xx vs retention on 5xx, and mail -1 recovery + persist-before-sleep', async () => {
  const { db, env } = makeFixture();
  env.MAIL_ENABLED = 'true';
  env.RESEND_API_KEY = 'fake-key';
  const realFetch = globalThis.fetch;
  try {
    // Definite 4xx deletes password_links row so quota is not burned
    globalThis.fetch = async () => Response.json({ name: 'validation_error' }, { status: 422 });
    assert.equal((await issueLink(env, 'writer@example.test')).accepted, false);
    assert.equal(db.prepare('SELECT count(*) AS n FROM password_links').get().n, 0);

    // Retryable 500 retains password_links row
    globalThis.fetch = async () => Response.json({ name: 'internal_error' }, { status: 500 });
    assert.equal((await issueLink(env, 'writer@example.test')).accepted, false);
    assert.equal(db.prepare('SELECT count(*) AS n FROM password_links').get().n, 1);

    // Exhausted (attempts>=4) and expired (started < unixepoch()-72000) sent=-1 rows transition to -3
    db.prepare("INSERT INTO mail(id,person,reason,dedup,sent) VALUES(10,6,'A','d1',-1),(11,6,'B','d2',-1),(12,6,'C','d3',NULL),(13,6,'D','d4',NULL)").run();
    db.prepare('INSERT INTO mail_attempts(mail_id,attempts,started) VALUES(10,4,unixepoch()),(11,1,unixepoch()-80000)').run();

    // Verify sent=unixepoch() persisted BEFORE the 550ms sleep
    globalThis.fetch = async () => Response.json({ id: 'ok' }, { status: 200 });
    const realSetTimeout = globalThis.setTimeout;
    let sentDuringSleep = null;
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms === 550 && sentDuringSleep === null) {
        sentDuringSleep = db.prepare('SELECT sent FROM mail WHERE id=12').get().sent;
      }
      return realSetTimeout(fn, 0, ...args);
    };
    try {
      await deliver(env);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    assert.equal(db.prepare('SELECT sent FROM mail WHERE id=10').get().sent, -3);
    assert.equal(db.prepare('SELECT sent FROM mail WHERE id=11').get().sent, -3);
    assert(sentDuringSleep > 0, 'Expected mail row 12 to be persisted before 550ms sleep');

    // Empty due='' stories are skipped by deadline reminders (independent of Monday bulletins)
    db.prepare("INSERT INTO stories(id,title,desk,term,writer,editor,due,stage,version,modified) VALUES(9,'No Due','news','Spring 2026',6,4,'','Assigned',1,0)").run();
    await reminders(env);
    assert.equal(db.prepare("SELECT count(*) AS n FROM mail WHERE dedup LIKE '9-%'").get().n, 0);
  } finally {
    globalThis.fetch = realFetch;
    db.close();
  }
});

test('local-setup rejects org subdomains and unknown CLI flags', () => {
  const dir = mkdtempSync(join(tmpdir(), 'newsroom-sec-'));
  const scriptPath = fileURLToPath(new URL('./local-setup.mjs', import.meta.url));
  try {
    for (const email of ['a@student.pccc.edu', 'b@mail.thepanthervision.com']) {
      assert.throws(
        () => bootstrapLocalDatabase({ dbPath: join(dir, 'x.sqlite'), email }),
        /synthetic email/
      );
    }
    assert.throws(
      () => execFileSync(process.execPath, [scriptPath, '--__proto__', 'polluted'], { encoding: 'utf8', stdio: 'pipe' }),
      err => /Unknown option/.test(String(err.stderr))
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('desk.js escapes helper attrs, screens decap fields, parses bad snapshots safely, and sorts empty due last', () => {
  const src = readFileSync(new URL('./public/desk.js', import.meta.url), 'utf8');
  assert.match(src, /const link=\(text,path\)=>`<a target="_blank" rel="noopener noreferrer" href="\$\{esc\(site\+path\)\}">\$\{esc\(text\)\} ↗<\/a>`/);
  assert.match(src, /data-cmd="\$\{esc\(cmd\)\}" data-id="\$\{esc\(id\)\}"/);
  assert.match(src, /data-view="\$\{esc\(v\)\}"/);
  assert.match(src, /javascript:\|data:\|vbscript:/i);
  assert.match(src, /if\(action==='notice'\)view='Announcements'/);
  assert.match(src, /const byDue=\(a,b\)=>\(a\.due\|\|'9999-99-99'\)\.localeCompare\(b\.due\|\|'9999-99-99'\)/);
  assert.match(src, /function snapshotHtml\(raw\)[\s\S]*?catch\{/);
  assert.match(src, /img\.width\*img\.height>40000000/);
  assert.match(src, /if\(!blob\)throw Error/);
  assert.match(src, /function revokePhoto\(\)/);
});

function staffRequest(fixture, person, path, body) {
  const headers = { Origin: ORIGIN, 'Content-Type': 'application/json' };
  if (person) headers.Cookie = '__Host-newsroom=' + fixture.tokens[person];
  const init = body ? {method:'POST', body:JSON.stringify(body), headers} : {headers};
  return worker.fetch(new Request(ORIGIN + path, init), fixture.env, {waitUntil() {}});
}

test('newsroom indexes are additive and idempotent', t => {
  const {db} = makeFixture();
  t.after(() => db.close());
  const sql = readFileSync(new URL('indexes.sql', import.meta.url), 'utf8');
  const count = () => db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='index'").get().n;
  const before = count();
  db.exec(sql);
  db.exec(sql);
  assert.equal(count(), before + 6);
  assert.equal(db.prepare('SELECT count(*) AS n FROM staff').get().n, 6);
});

test('only administrators can change a different staff email and revoke sessions and reset links', async t => {
  const f = makeFixture(), {db, post, tokens} = f;
  t.after(() => db.close());
  const change = (person, email, id=6) => staffRequest(f, person, '/api/staff/email', {id,email});
  const address = 'Updated@example.test';
  assert.equal((await change(null,address)).status,401);
  for (const id of [2,3,4,6]) assert.equal((await change(id,address)).status,403);
  assert.equal((await change(1,address,1)).status,403);
  assert.equal((await change(1,'ADMIN@example.test')).status,409);
  assert.equal((await change(1,'bad\n@example.test')).status,400);
  db.exec("INSERT INTO password_links VALUES ('private',6,0,1,2)");
  assert.equal((await post({action:'dashboard'},{cookie:tokens[6]})).status,200);
  assert.equal((await change(1,address)).status,200);
  const target = db.prepare('SELECT email,epoch FROM staff WHERE id=6').get();
  assert.equal(target.email,'updated@example.test');
  assert.equal(target.epoch,1);
  assert.equal(db.prepare('SELECT * FROM password_links WHERE person=6').get(),undefined);
  assert.equal((await post({action:'dashboard'},{cookie:tokens[6]})).status,401);
  assert.equal((await post({action:'dashboard'},{cookie:tokens[2]})).status,200);
  const audit = await (await staffRequest(f,2,'/api/audit')).json();
  assert.equal(audit.events[0].action,'Staff email updated');
  assert(!JSON.stringify(audit).includes('@example.test'));
});

test('audit is restricted, redacted and paginates mixed events exactly once', async t => {
  const f=makeFixture(), {db}=f;
  t.after(() => db.close());
  db.exec(`
    UPDATE staff SET role='Contributor' WHERE id=6;
    INSERT INTO activity(actor,action,note,created,snapshot) VALUES
      (4,'Comment','private comment',30,'private copy'),(6,'Submitted','',20,NULL);
    INSERT INTO mail(person,reason,dedup,sent) VALUES
      (6,'private body','private token',40),(4,'private body','private key',30),
      (6,'another private body','private id',NULL);
    INSERT INTO mail_attempts VALUES (1,2,30);
  `);
  const get=(person,q='')=>staffRequest(f,person,'/api/audit?'+q);
  assert.equal((await get(null)).status,401);
  for(const person of [3,4,6])assert.equal((await get(person)).status,403);
  for(const q of ['type=other','limit=-1','before=bad'])assert.equal((await get(1,q)).status,400);
  const response=await get(2,'limit=500');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  const all=await response.json();
  assert.equal(all.limit,100);
  assert.equal(all.events.length,5);
  assert.equal(all.events[0].attempts,2);
  assert.doesNotMatch(JSON.stringify(all),/private|writer@example|cred-|test-pepper/);
  for(const type of ['all','story','mail']){
    const rows=[];
    let before='';
    do {
      const page=await (await get(1,new URLSearchParams({type,limit:1,...(before?{before}:{})}))).json();
      assert.equal(page.events.length,1);
      rows.push(...page.events);
      assert(rows.length<=5);
      before=page.nextBefore;
    } while(before);
    assert.deepEqual(rows,all.events.filter(e=>type==='all'||e.source===type));
  }
});
