// -- visions-api Worker --
// Fetches article data from the fsalas07/visions GitHub repo and returns
// clean, pre-parsed JSON. Frontmatter parsing happens here (server-side)
// instead of in the browser, so the client never touches raw YAML.
//
// Modes:
//   ?section=X           every article in one section (full body)
//   ?section=X&slug=Y    one article
// Options for the section listing:
//   &fields=list         leave out each article's body (listings, homepage)
//   &limit=N             only the N newest articles (1-100)

// -- FRONTMATTER PARSER --
// Dependency-free parser tailored to Decap CMS's YAML output. Handles:
//   - single-line values, with or without a trailing `# comment`
//   - quoted values wrapped across multiple lines ('' and \ escapes)
//   - unquoted plain values wrapped across multiple lines
//   - block scalars (`>`, `|`, with chomping indicators)
// Checked field by field against a real YAML parser on every article in the repo.

// Single-character escapes allowed inside YAML double-quoted scalars.
const YAML_ESCAPES = {
  '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r',
  e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\',
  N: '\u0085', _: '\u00a0', L: '\u2028', P: '\u2029'
};

// Index of the closing quote in `s`, or -1 if the value continues on the next line.
// Double quotes escape with backslash; single quotes escape by doubling ('').
function findClosingQuote(s, quoteChar) {
  for (let j = 0; j < s.length; j++) {
    if (quoteChar === '"' && s[j] === '\\') { j++; continue; }
    if (s[j] === quoteChar) {
      if (quoteChar === "'" && s[j + 1] === "'") { j++; continue; }
      return j;
    }
  }
  return -1;
}

function endsWithOddBackslashes(s) {
  let n = 0;
  for (let j = s.length - 1; j >= 0 && s[j] === '\\'; j--) n++;
  return n % 2 === 1;
}

// Reads a quoted scalar starting at `rest` (which begins with the quote).
// Anything after the closing quote (whitespace, a comment) is ignored.
// Returns { value, next } where next is the index of the first unread line.
function readQuoted(lines, i, rest) {
  const quoteChar = rest[0];
  const segs = [];
  let line = rest.slice(1);
  while (true) {
    const close = findClosingQuote(line, quoteChar);
    if (close >= 0) { segs.push(line.slice(0, close)); break; }
    segs.push(line);
    if (i >= lines.length) break;
    line = lines[i++];
  }

  // YAML line folding: a single line break becomes a space, each blank line a
  // newline, and (double quotes only) a line ending in an odd number of
  // backslashes is an escaped line break that joins with nothing.
  const last = segs.length - 1;
  let value = '';
  let blankLines = 0;
  let joinTight = false;
  segs.forEach((seg, k) => {
    let s = k > 0 ? seg.trimStart() : seg;
    if (k < last) s = s.trimEnd();
    if (k > 0 && k < last && s === '') { blankLines++; return; }
    if (k > 0) value += joinTight ? '' : (blankLines ? '\n'.repeat(blankLines) : ' ');
    blankLines = 0;
    joinTight = quoteChar === '"' && k < last && endsWithOddBackslashes(s);
    value += joinTight ? s.slice(0, -1) : s;
  });

  if (quoteChar === '"') {
    value = value.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[\s\S])/g, (m, c) => {
      if (c.length > 1) return String.fromCodePoint(parseInt(c.slice(1), 16));
      return YAML_ESCAPES[c] ?? m;
    });
  } else {
    value = value.replace(/''/g, "'");
  }
  return { value: value.trim(), next: i };
}

// A plain (unquoted) value ends at " #" - YAML treats the rest as a comment.
function stripComment(s) {
  return s.replace(/(^|\s)#.*$/, '').trim();
}

function parseFrontmatterBlock(rawBlock) {
  const lines = rawBlock.split('\n');
  const data = Object.create(null);
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }

    const keyMatch = line.match(/^([A-Za-z_][\w-]*):[ \t]?(.*)$/);
    if (!keyMatch) { i++; continue; }

    const key = keyMatch[1];
    const rest = keyMatch[2];
    i++;

    // Block scalar: e.g. "summary: >+", "body: |-", "x: >2 # comment"
    const blockScalarMatch = rest.match(/^([>|])[+-]?\d?[+-]?\s*(#.*)?$/);
    if (blockScalarMatch) {
      const isFolded = blockScalarMatch[1] === '>';
      const bodyLines = [];
      while (i < lines.length && (/^\s*$/.test(lines[i]) || /^\s+\S/.test(lines[i]))) {
        bodyLines.push(lines[i]);
        i++;
      }
      const firstText = bodyLines.find(l => /\S/.test(l));
      const indent = firstText ? firstText.match(/^\s*/)[0].length : 0;
      const dedented = bodyLines.map(l => l.slice(Math.min(indent, l.match(/^\s*/)[0].length)));
      let value;
      if (isFolded) {
        // A single line break folds to a space; each blank line is one newline.
        value = '';
        let blankLines = 0;
        for (const l of dedented) {
          if (!/\S/.test(l)) { if (value) blankLines++; continue; }
          if (value) value += blankLines ? '\n'.repeat(blankLines) : ' ';
          value += l.trim();
          blankLines = 0;
        }
      } else {
        value = dedented.join('\n').replace(/\s+$/, '');
      }
      data[key] = value;
      continue;
    }

    // Quoted scalar, possibly spanning multiple lines.
    if (rest.startsWith('"') || rest.startsWith("'")) {
      const { value, next } = readQuoted(lines, i, rest);
      data[key] = value;
      i = next;
      continue;
    }

    // Plain unquoted scalar, possibly wrapped across lines.
    const valueLines = [stripComment(rest)];
    while (i < lines.length) {
      const nextLine = lines[i];
      const isContinuation =
        /^\s+\S/.test(nextLine) &&
        !/^\s*[A-Za-z_][\w-]*:[ \t]/.test(nextLine) &&
        !/^\s*[A-Za-z_][\w-]*:\s*$/.test(nextLine);
      if (!isContinuation) break;
      valueLines.push(stripComment(nextLine));
      i++;
    }
    data[key] = valueLines.filter(Boolean).join(' ');
  }

  return data;
}

// Public story permalinks use the section and the original file slug.
function articleLink(section, slug) {
  return `/${encodeURIComponent(section)}/${encodeURIComponent(slug)}`;
}

function parseArticleFile(text, section, slug) {
  // Tolerate a byte-order mark, Windows line endings, and a file that ends
  // right after the closing `---`.
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n([\s\S]*))?$/);
  if (!match) return null;
  const data = parseFrontmatterBlock(match[1]);
  return {
    title: data.title || '',
    author: data.author || '',
    author_role: data.author_role || '',
    date: data.date || '',
    summary: data.summary || '',
    image: data.image || '',
    homepage_title: data.homepage_title || '',
    ticker_title: data.ticker_title || '',
    image_credit: data.image_credit || '',
    image_caption: data.image_caption || '',
    homepage_priority: data.homepage_priority || 'Normal',
    correction: data.correction || '',
    tags: (data.tags || '').split(',').map(t => t.trim()).filter(Boolean),
    section,
    slug,
    url: articleLink(section, slug),
    body: match[2] || ''
  };
}

// Newest first; articles with a missing or invalid date go last.
function byDateDesc(a, b) {
  const t = s => { const n = Date.parse(s); return isNaN(n) ? 0 : n; };
  return t(b.date) - t(a.date);
}

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'X-Content-Type-Options': 'nosniff'
};

function jsonResponse(body, status, cacheSeconds) {
  const headers = { ...CORS_HEADERS };
  if (cacheSeconds) headers['Cache-Control'] = `public, max-age=${cacheSeconds}`;
  return new Response(JSON.stringify(body), { status, headers });
}

// -- IN-MEMORY CACHE --
// workers.dev has no edge cache, so successful GitHub results are kept in the
// isolate's memory for a minute. Section listings, single articles, and 404s
// use separate maps so rotating nonexistent slugs cannot evict hot listings.
const CACHE_TTL_MS = 60 * 1000;
const SECTION_CACHE_MAX = 20;
const ARTICLE_CACHE_MAX = 400;
const NEGATIVE_CACHE_MAX = 500;
const FETCH_TIMEOUT_MS = 5000;

const sectionCache = new Map();
const articleCache = new Map();
const negativeCache = new Map();

function cacheGet(map, key) {
  const hit = map.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(map, maxEntries, key, value) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= maxEntries) map.delete(map.keys().next().value);
  map.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
}

// Successes go into the caller's positive cache; 404s go into negativeCache.
// Transient errors (rate limit, outage) are retried next time.
async function cached(posMap, posMax, key, load) {
  const hit = cacheGet(posMap, key);
  if (hit) return hit;
  const neg = cacheGet(negativeCache, key);
  if (neg) return neg;
  const value = await load();
  if (value.status === null) cacheSet(posMap, posMax, key, value);
  else if (value.status === 404) cacheSet(negativeCache, NEGATIVE_CACHE_MAX, key, value);
  return value;
}

// Article folders in the repo (admin/config.yml). Any other section name is a
// 404 without calling GitHub.
const SECTIONS = new Set([
  'news', 'sports', 'opinion', 'features', 'multimedia', 'data',
  'arts-culture', 'off-campus', 'campus-announcements', 'memorial'
]);

const RAW_BASE = 'https://raw.githubusercontent.com/fsalas07/visions/main/_articles';

// Looks up `main:<path>` in the repo with one GraphQL request.
// Returns { object, status }: object is null when the path doesn't exist.
async function fetchRepoObject(path, fields, env) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'Authorization': `bearer ${env.GITHUB_TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'visions-app'
    },
    body: JSON.stringify({
      query: `query($expr: String!) {
        repository(owner: "fsalas07", name: "visions") {
          object(expression: $expr) { ${fields} }
        }
      }`,
      variables: { expr: `main:${path}` }
    })
  });
  if (!res.ok) return { object: null, status: res.status };
  const json = await res.json();
  if (json.errors || !json.data || !json.data.repository) return { object: null, status: 502 };
  return { object: json.data.repository.object, status: null };
}

// Fetches and parses every article in one section. Returns { articles, status }.
// status is null on success; otherwise the HTTP status to return.
//
// Uses one GitHub GraphQL request that returns every file's text, instead of a
// directory listing plus one fetch per article: Cloudflare caps subrequests per
// request (50 on the free plan), so the old way broke once a section reached
// about 50 articles.
async function fetchSectionArticles(section, env) {
  const { object: tree, status } = await fetchRepoObject(`_articles/${section}`,
    '... on Tree { entries { name type object { ... on Blob { text isTruncated } } } }', env);
  if (status) return { articles: [], status };
  if (!tree || !Array.isArray(tree.entries)) return { articles: [], status: 404 };

  const mdFiles = tree.entries.filter(e => e.type === 'blob' && e.name.endsWith('.md'));
  const articles = (await Promise.all(mdFiles.map(async e => {
    const slug = e.name.replace(/\.md$/, '');
    let text = e.object && e.object.text;
    // GraphQL leaves out the text of very large files; fetch those directly.
    if (text == null || e.object.isTruncated) {
      const fileRes = await fetch(`${RAW_BASE}/${section}/${encodeURIComponent(e.name)}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { 'User-Agent': 'visions-app' }
      });
      if (!fileRes.ok) return null;
      text = await fileRes.text();
    }
    return parseArticleFile(text, section, slug);
  }))).filter(Boolean);

  articles.sort(byDateDesc);
  return { articles, status: null };
}

// Read through GraphQL rather than raw.githubusercontent.com, whose CDN can
// serve the old text for several minutes after an edit.
async function fetchSingleArticle(section, slug, env) {
  const { object: blob, status } = await fetchRepoObject(`_articles/${section}/${slug}.md`,
    '... on Blob { text isTruncated }', env);
  if (status) return { article: null, status };
  if (!blob) return { article: null, status: 404 };
  let text = blob.text;
  if (text == null || blob.isTruncated) {
    const res = await fetch(`${RAW_BASE}/${section}/${encodeURIComponent(slug)}.md`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'visions-app' }
    });
    if (!res.ok) return { article: null, status: res.status };
    text = await res.text();
  }
  const article = parseArticleFile(text, section, slug);
  if (!article) return { article: null, status: 500 };
  return { article, status: null };
}

// Rejects control chars, whitespace, path separators, query/fragment/git chars,
// and all-dot names while preserving legacy Unicode apostrophe (U+2019).
const INVALID_SLUG_RE = /[\x00-\x1f\x7f\s/\\:?#%<>"'|*[\]{}]|^\.+$/;

function upstreamErrorResponse(status) {
  if (status === 404) return jsonResponse({ error: 'Article not found' }, 404);
  if (status === 400) return jsonResponse({ error: 'Invalid request' }, 400);
  if (status === 429) return jsonResponse({ error: 'Upstream rate limit exceeded' }, 429);
  if (status === 500) return jsonResponse({ error: 'Malformed article file' }, 500);
  return jsonResponse({ error: 'Upstream GitHub error' }, status >= 400 && status <= 599 ? status : 502);
}

async function handle(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...CORS_HEADERS, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' } });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }
  const url = new URL(request.url);
  if (url.pathname === '/health') {
    const hasToken = Boolean(env?.GITHUB_TOKEN);
    return new Response(JSON.stringify({ ok: hasToken, bindings: { GITHUB_TOKEN: hasToken } }), {
      status: hasToken ? 200 : 503,
      headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' }
    });
  }
  const section = url.searchParams.get('section');
  const slug = url.searchParams.get('slug');

  if (!section) return jsonResponse({ error: 'Missing section parameter' }, 400);

  // Section folders are lowercase slugs; slugs are file names. Rejecting
  // anything else keeps requests inside _articles/.
  if (!/^[a-z0-9-]+$/.test(section) || (slug !== null && (!slug || slug.length > 200 || INVALID_SLUG_RE.test(slug)))) {
    return jsonResponse({ error: 'Invalid section or slug' }, 400);
  }
  if (!SECTIONS.has(section)) return jsonResponse({ error: 'Article not found' }, 404);

  let limit = null;
  if (!slug && url.searchParams.has('limit')) {
    const rawLimit = url.searchParams.get('limit') || '';
    if (!/^\d+$/.test(rawLimit)) return jsonResponse({ error: 'Invalid limit parameter (expected 1-100)' }, 400);
    limit = parseInt(rawLimit, 10);
    if (limit < 1 || limit > 100) return jsonResponse({ error: 'Invalid limit parameter (expected 1-100)' }, 400);
  }

  if (!env?.GITHUB_TOKEN) {
    return jsonResponse({ error: 'API misconfigured' }, 503);
  }

  // -- SINGLE ARTICLE MODE --
  if (slug) {
    // If the section listing is already cached, answer from it: a loop of
    // random slugs then costs no GitHub calls at all.
    const listing = cacheGet(sectionCache, `section:${section}`);
    if (listing && listing.status === null) {
      const found = listing.articles.find(a => a.slug === slug);
      return found ? jsonResponse(found, 200, 60) : jsonResponse({ error: 'Article not found' }, 404);
    }
    const { article, status } = await cached(articleCache, ARTICLE_CACHE_MAX, `article:${section}/${slug}`, () => fetchSingleArticle(section, slug, env));
    if (status) return upstreamErrorResponse(status);
    return jsonResponse(article, 200, 60);
  }

  // -- SECTION LISTING MODE --
  const { articles, status } = await cached(sectionCache, SECTION_CACHE_MAX, `section:${section}`, () => fetchSectionArticles(section, env));
  if (status) return upstreamErrorResponse(status);
  let list = limit !== null ? articles.slice(0, limit) : articles;
  // Listings never show the body; leaving it out shrinks News from ~545 KB.
  if (url.searchParams.get('fields') === 'list') list = list.map(({ body, ...meta }) => meta);
  return jsonResponse(list, 200, 60);
}

// Normalizes the edge cache key to allowlisted query params so arbitrary extra
// parameters (e.g. ?section=news&bust=1) cannot bypass the cache.
function buildCacheKey(request) {
  const url = new URL(request.url);
  const canonical = new URL(url.origin + url.pathname);
  const section = url.searchParams.get('section');
  const slug = url.searchParams.get('slug');
  const fields = url.searchParams.get('fields');
  const limit = url.searchParams.get('limit');
  if (section !== null) canonical.searchParams.set('section', section);
  if (slug !== null) canonical.searchParams.set('slug', slug);
  else {
    if (fields === 'list') canonical.searchParams.set('fields', 'list');
    if (limit !== null) canonical.searchParams.set('limit', limit);
  }
  return new Request(canonical.href);
}

// -- EDGE CACHE --
// Successful GETs are also stored in Cloudflare's edge cache for 60 seconds
// (the Cache-Control above), keyed by the normalized URL. This only takes effect
// once the Worker runs on a custom domain or route: on *.workers.dev the
// Cache API does nothing, and the in-memory cache above is all there is.
async function handleWithEdgeCache(request, env, ctx) {
  if (request.method !== 'GET') return handle(request, env);
  if (new URL(request.url).pathname === '/health') return handle(request, env);
  const cache = caches.default;
  const cacheKey = buildCacheKey(request);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const response = await handle(request, env);
  if (response.status === 200) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export default {
  async fetch(request, env, ctx) {
    // Any unexpected failure still returns JSON with the CORS header, so the
    // browser sees an error response instead of a blocked request.
    try {
      return await handleWithEdgeCache(request, env, ctx);
    } catch (err) {
      console.error('visions-api error', err);
      return jsonResponse({ error: 'Worker error' }, 502);
    }
  }
};

// Also used by the Pages build so the offline copy matches the API.
export { parseArticleFile, byDateDesc, SECTIONS };
