import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SQL_FILES = ['schema.sql', 'photos.sql', 'announcements.sql', 'passwords.sql', 'indexes.sql'];
const DESKS = new Set([
  'news', 'sports', 'features', 'opinion', 'arts-culture',
  'off-campus', 'multimedia', 'data', 'campus-announcements'
]);

function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

function validateOrigin(rawOrigin) {
  const url = new URL(rawOrigin);
  if (url.protocol !== 'https:' || !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('Local setup only supports https://localhost or https://127.0.0.1 origins.');
  }
  return url.origin + '/';
}

function validateSyntheticEmail(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) || email.length > 254) {
    throw new Error('Enter one valid synthetic email address.');
  }
  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (domain === 'pccc.edu' || domain.endsWith('.pccc.edu') || domain === 'thepanthervision.com' || domain.endsWith('.thepanthervision.com')) {
    throw new Error('Use a synthetic email address (for example admin@example.test) for local setup.');
  }
  return email;
}

export function findLocalD1File(persistDir) {
  const d1Dir = join(persistDir, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  if (!existsSync(d1Dir)) {
    throw new Error(`No local D1 directory found at ${d1Dir}. Run wrangler d1 execute --local first.`);
  }
  const files = readdirSync(d1Dir).filter(f => f.endsWith('.sqlite'));
  if (files.length !== 1) {
    throw new Error(`Expected 1 local D1 sqlite file in ${d1Dir}, found ${files.length}. Pass --db explicitly.`);
  }
  return join(d1Dir, files[0]);
}

export function bootstrapLocalDatabase({
  dbPath,
  origin = 'https://localhost:8787',
  email = 'admin@example.test',
  name = 'Local Admin',
  desk = 'news',
  ttlSeconds = 900
}) {
  if (!dbPath) throw new Error('Pass --db <sqlite-path> or --persist-to <dir>.');
  const baseUrl = validateOrigin(origin);
  const cleanEmail = validateSyntheticEmail(email);
  const cleanName = String(name || '').trim();
  if (!cleanName || cleanName.length > 90) throw new Error('Enter a valid administrator name (1-90 chars).');
  if (!DESKS.has(desk)) throw new Error('Unknown desk: ' + desk);
  const ttl = Number(ttlSeconds);
  if (!Number.isInteger(ttl) || ttl < 60 || ttl > 1800) {
    throw new Error('TTL must be an integer between 60 and 1800 seconds.');
  }

  const db = new DatabaseSync(dbPath);
  try {
    for (const file of SQL_FILES) {
      db.exec(readFileSync(new URL(file, import.meta.url), 'utf8'));
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare('SELECT count(*) AS n FROM staff').get();
      if (existing.n > 0) {
        throw new Error('Refusing to overwrite an initialized staff roster.');
      }

      const token = randomBytes(32).toString('hex');
      const linkDigest = sha256Hex(token);
      const placeholderCredential = sha256Hex(randomBytes(32));

      const inserted = db.prepare(`
        INSERT INTO staff(email, name, role, desk, manager, active, credential, expires, joined, epoch)
        VALUES(?, ?, 'Administrator', ?, NULL, 1, ?, unixepoch() + ?, NULL, 0)
      `).run(cleanEmail, cleanName, desk, placeholderCredential, ttl);

      db.prepare(`
        INSERT INTO password_links(digest, person, epoch, created, expires)
        VALUES(?, ?, 0, unixepoch(), unixepoch() + ?)
      `).run(linkDigest, inserted.lastInsertRowid, ttl);

      db.exec('COMMIT');
      return {
        email: cleanEmail,
        setupUrl: `${baseUrl}#password=${token}`,
        ttlSeconds: ttl
      };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  } finally {
    db.close();
  }
}

const ALLOWED_FLAGS = new Set(['db', 'persist-to', 'origin', 'email', 'name', 'desk', 'ttl']);

function parseArgs(argv) {
  const opts = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error('Unexpected argument: ' + arg);
    const key = arg.slice(2);
    if (!ALLOWED_FLAGS.has(key)) throw new Error('Unknown option: --' + key);
    const val = argv[++i];
    if (val === undefined) throw new Error('Missing value for --' + key);
    opts[key] = val;
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const dbPath = args.db || (args['persist-to'] ? findLocalD1File(args['persist-to']) : '');
    const result = bootstrapLocalDatabase({
      dbPath,
      origin: args.origin,
      email: args.email,
      name: args.name,
      desk: args.desk,
      ttlSeconds: args.ttl ? Number(args.ttl) : undefined
    });
    console.log(`Initialized synthetic local administrator: ${result.email}`);
    console.log(`Open this single-use local setup link within ${Math.round(result.ttlSeconds / 60)} minutes:`);
    console.log(result.setupUrl);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
