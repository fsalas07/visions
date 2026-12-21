// ── CONFIG ──
const WORKER_URL = 'https://visions-api.fabiansalas1233.workers.dev/';
const SITE_URL = 'https://thepanthervision.com';

// ── ARTICLE TRACKER ──
const usedArticles = new Set();

function getUnused(articles) {
  return articles.filter(a => !usedArticles.has(`${a.section}-${a.slug}`));
}

function markUsed(articles) {
  articles.forEach(a => usedArticles.add(`${a.section}-${a.slug}`));
}

// Display label for a section slug, matching the nav: "arts-culture" renders as
// "ARTS & CULTURE" and "campus-announcements" as "CAMPUS ANNOUNCEMENTS" instead
// of the raw slug uppercased. Other slugs (including "off-campus") uppercase as-is.
const SECTION_LABELS = {
  'arts-culture': 'ARTS &amp; CULTURE',
  'campus-announcements': 'CAMPUS ANNOUNCEMENTS'
};

function sectionLabel(section) {
  return SECTION_LABELS[section] || escapeHtml(section.toUpperCase());
}

// Article fields are plain text from the CMS; escape them before putting them
// into HTML so a quote or < in a title can't break the markup.
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// Decode percent-encoding up to a fixed pass limit to catch double-encoded
// traversal attempts (e.g. %252e%252e) without hanging or mis-handling bad %.
function decodeBounded(value, maxPasses = 3) {
  let cur = String(value ?? '');
  for (let i = 0; i < maxPasses; i++) {
    let next;
    try { next = decodeURIComponent(cur); } catch { return null; }
    if (next === cur) return cur;
    cur = next;
  }
  return cur.includes('%') ? null : cur;
}

// Validate URLs before placing them in href/src attributes.
// Relative paths must start with a single "/" and contain no ".." or "\".
function safeUrl(value, { allowHttp = false, allowMailto = false, allowHash = false } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw || /[\u0000-\u001F\u007F\\]/.test(raw)) return '';
  if (allowHash && /^#[A-Za-z0-9_.:-]*$/.test(raw)) return raw;
  if (raw.startsWith('/')) {
    if (raw.startsWith('//')) return '';
    try {
      const rawPath = raw.split(/[?#]/)[0];
      const decodedRaw = decodeBounded(rawPath);
      if (decodedRaw === null || decodedRaw.startsWith('//') || /[\x00-\x1f\x7f?#]/.test(decodedRaw) || decodedRaw.includes('\\') || /(^|\/)\.\.(\/|$)/.test(rawPath) || /(^|\/)\.\.(\/|$)/.test(decodedRaw)) return '';
      const parsed = new URL(raw, SITE_URL);
      const decoded = decodeBounded(parsed.pathname);
      if (parsed.origin !== SITE_URL || decoded === null || decoded.includes('\\') || /(^|\/)\.\.(\/|$)/.test(decoded)) return '';
      return raw;
    } catch {
      return '';
    }
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return parsed.username || parsed.password ? '' : raw;
    if (allowHttp && parsed.protocol === 'http:') return parsed.username || parsed.password ? '' : raw;
    if (allowMailto && parsed.protocol === 'mailto:') return raw;
    return '';
  } catch {
    return '';
  }
}

const ALLOWED_IFRAME_HOSTS = new Set([
  'www.canva.com',
  'flo.uri.sh',
  'www.youtube.com',
  'www.youtube-nocookie.com'
]);
const ALLOWED_FLOURISH_SCRIPT = 'https://public.flourish.studio/resources/embed.js';
const ALLOWED_IFRAME_ALLOW = new Set([
  'fullscreen', 'autoplay', 'encrypted-media', 'picture-in-picture',
  'clipboard-write', 'accelerometer', 'gyroscope', 'web-share'
]);
const SANITIZE_ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'figure', 'figcaption', 'div', 'span', 'section',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  'details', 'summary', 'em', 'strong', 'b', 'i', 'u', 's',
  'del', 'ins', 'mark', 'small', 'sub', 'sup', 'cite', 'q', 'abbr', 'time',
  'a', 'img', 'iframe', 'script'
]);
const SANITIZE_DROP_TAGS = new Set([
  'style', 'svg', 'math', 'object', 'embed', 'applet',
  'form', 'input', 'button', 'select', 'textarea', 'option',
  'noscript', 'template', 'link', 'meta', 'base', 'title',
  'head', 'body', 'html', 'frame', 'frameset', 'portal'
]);

function isAllowedFlourishScript(rawSrc) {
  const raw = String(rawSrc || '').trim();
  if (!raw || /[\u0000-\u001F\u007F\\]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    return url.origin === 'https://public.flourish.studio'
      && url.pathname === '/resources/embed.js'
      && !url.search && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
}

function allowedIframeSrc(rawSrc) {
  const raw = String(rawSrc || '').trim();
  if (!raw || /[\u0000-\u001F\u007F\\]/.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return ALLOWED_IFRAME_HOSTS.has(url.hostname) ? url.href : '';
  } catch {
    return '';
  }
}

// Zero-dependency inert DOM allowlist sanitizer for marked.parse() output.
function sanitizeHtml(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html || '');

  function cleanAttrs(el, tag) {
    const isFlourishDiv = tag === 'div' && el.classList?.contains('flourish-embed');
    const kept = {};
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value;
      if (name === 'class') {
        const cls = val.split(/\s+/).filter(t => /^[A-Za-z0-9_-]+$/.test(t)).join(' ');
        if (cls) kept.class = cls;
      } else if (name === 'title' || name === 'lang' || name === 'dir') {
        kept[name] = val;
      } else if (tag === 'a' && name === 'href') {
        const href = safeUrl(val, { allowHttp: true, allowMailto: true, allowHash: true });
        if (href) kept.href = href;
      } else if (tag === 'a' && name === 'target' && val === '_blank') {
        kept.target = '_blank';
      } else if (tag === 'a' && name === 'rel') {
        const rel = val.toLowerCase().split(/\s+/).filter(t => ['noopener', 'noreferrer', 'nofollow'].includes(t));
        if (rel.length) kept.rel = [...new Set(rel)].join(' ');
      } else if (tag === 'img' && name === 'src') {
        const src = safeUrl(val);
        if (src) kept.src = src;
      } else if (tag === 'img' && name === 'alt') {
        kept.alt = val;
      } else if ((tag === 'img' || tag === 'iframe') && (name === 'width' || name === 'height')) {
        if (/^\d{1,5}(%|px)?$/.test(val.trim()) && (tag === 'iframe' || /^\d{1,5}$/.test(val.trim()))) {
          kept[name] = val.trim();
        }
      } else if (tag === 'img' && name === 'loading' && (val === 'lazy' || val === 'eager')) {
        kept.loading = val;
      } else if (tag === 'img' && name === 'decoding' && ['async', 'sync', 'auto'].includes(val)) {
        kept.decoding = val;
      } else if (tag === 'iframe' && name === 'src') {
        const src = allowedIframeSrc(val);
        if (src) kept.src = src;
      } else if (tag === 'iframe' && name === 'frameborder' && (val === '0' || val === '1')) {
        kept.frameborder = val;
      } else if (tag === 'iframe' && name === 'scrolling' && ['yes', 'no', 'auto'].includes(val)) {
        kept.scrolling = val;
      } else if (tag === 'iframe' && name === 'allowfullscreen') {
        kept.allowfullscreen = '';
      } else if (tag === 'iframe' && name === 'allow') {
        const tokens = val.split(';').map(s => s.trim().toLowerCase()).filter(t => ALLOWED_IFRAME_ALLOW.has(t));
        if (tokens.length) kept.allow = [...new Set(tokens)].join('; ');
      } else if (isFlourishDiv && name === 'data-src' && /^[A-Za-z0-9/_-]+$/.test(val) && !/(^|\/)\.\.(\/|$)/.test(val)) {
        kept['data-src'] = val;
      } else if (isFlourishDiv && (name === 'data-height' || name === 'data-width') && /^\d{1,5}(%|px)?$/.test(val.trim())) {
        kept[name] = val.trim();
      } else if ((tag === 'td' || tag === 'th') && (name === 'colspan' || name === 'rowspan') && /^\d{1,3}$/.test(val)) {
        kept[name] = val;
      } else if ((tag === 'td' || tag === 'th') && name === 'scope' && ['row', 'col', 'rowgroup', 'colgroup'].includes(val)) {
        kept.scope = val;
      } else if (tag === 'ol' && name === 'start' && /^-?\d{1,6}$/.test(val)) {
        kept.start = val;
      } else if (tag === 'ol' && name === 'reversed') {
        kept.reversed = '';
      } else if (tag === 'ol' && name === 'type' && /^[1aAiI]$/.test(val)) {
        kept.type = val;
      } else if (tag === 'time' && name === 'datetime') {
        kept.datetime = val;
      } else if ((tag === 'blockquote' || tag === 'q') && name === 'cite') {
        const cite = safeUrl(val, { allowHttp: true });
        if (cite) kept.cite = cite;
      }
      el.removeAttribute(attr.name);
    }
    if (tag === 'a' && kept.target === '_blank') kept.rel = 'noopener noreferrer';
    if (tag === 'img' && !kept.src) return false;
    if (tag === 'iframe') {
      if (!kept.src) return false;
      kept.loading = 'lazy';
      kept.referrerpolicy = 'strict-origin-when-cross-origin';
    }
    for (const [k, v] of Object.entries(kept)) el.setAttribute(k, v);
    return true;
  }

  function walk(parent) {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === 8) { node.remove(); continue; }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName.toLowerCase();
      if (SANITIZE_DROP_TAGS.has(tag)) { node.remove(); continue; }
      if (tag === 'script') {
        if (!isAllowedFlourishScript(node.getAttribute('src')) || node.textContent.trim() !== '') {
          node.remove();
          continue;
        }
        for (const attr of Array.from(node.attributes)) node.removeAttribute(attr.name);
        node.setAttribute('src', ALLOWED_FLOURISH_SCRIPT);
        node.setAttribute('async', '');
        node.replaceChildren();
        continue;
      }
      if (!SANITIZE_ALLOWED_TAGS.has(tag)) {
        walk(node);
        node.replaceWith(...node.childNodes);
        continue;
      }
      if (!cleanAttrs(node, tag)) { node.remove(); continue; }
      if (tag === 'iframe') { node.replaceChildren(); continue; }
      walk(node);
    }
  }

  walk(tpl.content);

  // Format sanitized article body DOM: captions on standalone titled images,
  // lazy-loading, and /cdn-cgi/image width caps (avoids brittle HTML regexes).
  for (const img of Array.from(tpl.content.querySelectorAll('img'))) {
    const src = img.getAttribute('src') || '';
    if (src) img.setAttribute('src', cappedSrc(src));
    if (!img.hasAttribute('loading')) img.setAttribute('loading', 'lazy');
    if (!img.hasAttribute('decoding')) img.setAttribute('decoding', 'async');
    const parent = img.parentElement;
    if (parent && parent.tagName === 'P' && parent.childNodes.length === 1 && img.hasAttribute('title')) {
      const fig = document.createElement('figure');
      const cap = document.createElement('figcaption');
      cap.textContent = img.getAttribute('title');
      img.removeAttribute('title');
      fig.append(img, cap);
      parent.replaceWith(fig);
    }
  }
  return tpl.innerHTML;
}

// Headlines from the CMS often use straight quotes; show typographic ones.
// Mirrored in functions/_lib/render.js.
function smartQuotes(s) {
  return String(s ?? '')
    .replace(/'(?=\d\d(s|\b))/g, '\u2019')
    .replace(/(^|[\s(\[{\u2014\u2013-])"/g, '$1\u201C').replace(/"/g, '\u201D')
    .replace(/(^|[\s(\[{\u2014\u2013-])'/g, '$1\u2018').replace(/'/g, '\u2019');
}

// Photo captions: a markdown image on its own line with a title,
// ![alt](/path.jpg "Caption"), becomes <figure> with a visible <figcaption>.
// marked already HTML-escapes the title, so it is inserted as-is.
// Mirrored in functions/pages/article.js.
function addCaptions(html) {
  return html.replace(
    /<p>\s*<img ([^>]*?)\s*title="([^"]*)"([^>]*?)\/?>\s*<\/p>/g,
    (m, before, caption, after) => `<figure><img ${before}${after}><figcaption>${caption}</figcaption></figure>`
  );
}

// ── FETCH ARTICLES FROM WORKER ──
// The Worker fetches from GitHub and parses frontmatter server-side, so this
// just consumes clean, pre-parsed article JSON. No raw YAML reaches the client.
// sessionStorage can be unavailable or full; the site works without it.
// Entries older than 5 minutes are ignored, so a newly published story shows up
// without closing the tab. Entries saved before this rule have no timestamp and
// count as stale.
const CACHE_MAX_AGE_MS = 5 * 60 * 1000;

function readCache(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (!entry || typeof entry.t !== 'number' || Date.now() - entry.t > CACHE_MAX_AGE_MS) return null;
    return entry.v;
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), v: value }));
  } catch {}
}

// Returns null when the section could not be loaded (network error, Worker
// error), so callers can tell a failure from an empty section.
// list: listings only need titles, summaries and images, so they ask the API
// to leave out the article bodies (search still needs them). A full copy
// already in the cache serves a listing too.
async function loadSection(section, { list = false } = {}) {
  if (!ALL_SECTIONS.includes(section)) return null;
  const fullKey = `articles-${section}`;
  const cacheKey = list ? `articles-list-${section}` : fullKey;
  const cached = readCache(cacheKey) || (list ? readCache(fullKey) : null);
  if (cached) return cached;

  try {
    let articles;
    try {
      const res = await fetch(`/published/${section}${list ? '-list' : ''}.json`, { signal: AbortSignal.timeout(5000) });
      if (res.ok) articles = await res.json();
    } catch { /* Older deployments only have the Worker. */ }
    if (!Array.isArray(articles)) {
      const res = await fetch(`${WORKER_URL}?section=${encodeURIComponent(section)}${list ? '&fields=list' : ''}`,
        { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      articles = await res.json();
    }
    if (!Array.isArray(articles)) return null;
    articles = articles.filter(a => a && typeof a === 'object');
    articles.forEach(a => { a.title = smartQuotes(a.title); });
    writeCache(cacheKey, articles);
    return articles;
  } catch {
    return null;
  }
}

async function fetchArticles(section, options) {
  return (await loadSection(section, options)) || [];
}

// ── FETCH ALL ARTICLES (SITE-WIDE, FOR SEARCH) ──
// Loads each section on its own (the Worker has no all-sections mode).
const EDITORIAL_SECTIONS = ['news', 'sports', 'opinion', 'features', 'multimedia', 'data',
  'arts-culture', 'off-campus', 'campus-announcements'];
const ALL_SECTIONS = [...EDITORIAL_SECTIONS, 'memorial'];

async function loadAllArticlesFlat() {
  const cacheKey = 'articles-all';
  const cached = readCache(cacheKey);
  if (cached) return { articles: cached, ok: true, complete: true };

  const lists = await Promise.all(ALL_SECTIONS.map(loadSection));
  const articles = lists.flatMap(list => list || []);
  // Only cache a complete set, so one failed section doesn't hide its
  // articles for the rest of the visit.
  if (lists.every(Boolean)) writeCache(cacheKey, articles);
  return { articles, ok: lists.some(Boolean), complete: lists.every(Boolean) };
}

async function fetchAllArticlesFlat() {
  return (await loadAllArticlesFlat()).articles;
}

// Compact search index (/published/search-index.json) cuts search payload &
// sessionStorage usage sharply vs. downloading all 10 full-body JSON files.
function expandSearchEntry(row) {
  if (!row || typeof row !== 'object') return null;
  const mins = Number(row.r);
  return {
    slug: String(row.s || ''),
    section: String(row.k || ''),
    title: smartQuotes(row.t || ''),
    url: String(row.u || ''),
    date: String(row.d || ''),
    author: String(row.a || ''),
    tags: Array.isArray(row.g) ? row.g : [],
    summary: String(row.m || ''),
    image: String(row.i || ''),
    readingMinutes: Number.isFinite(mins) && mins > 0 ? Math.round(mins) : null,
    excerpt: String(row.x || '')
  };
}

async function loadSearchIndex() {
  const cacheKey = 'search-index';
  const cached = readCache(cacheKey);
  if (Array.isArray(cached)) {
    return { articles: cached.map(expandSearchEntry).filter(Boolean), ok: true, fromIndex: true };
  }
  try {
    const res = await fetch('/published/search-index.json', { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const raw = await res.json();
      if (Array.isArray(raw) && raw.length && raw.every(r => r && ALL_SECTIONS.includes(r.k)
        && typeof r.t === 'string' && typeof r.u === 'string' && typeof r.s === 'string')) {
        const compact = raw;
        writeCache(cacheKey, compact);
        return { articles: compact.map(expandSearchEntry).filter(Boolean), ok: true, fromIndex: true };
      }
    }
  } catch { /* Fall back to full section JSONs below. */ }
  const fallback = await loadAllArticlesFlat();
  return { ...fallback, fromIndex: false };
}

// ── SEARCH MATCHING/RANKING ──
// Any query word matching scores higher when found in title/summary than
// when only found in the body. Results with zero matches are excluded.
// Lowercase and drop accents, so "jose" matches "José" and vice versa.
function foldForSearch(s) {
  return (s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function foldWithMap(s) {
  const text = String(s || '');
  let folded = '';
  const map = [];
  let offset = 0;
  for (const ch of text) {
    const start = offset;
    offset += ch.length;
    const norm = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    folded += norm;
    for (let i = 0; i < norm.length; i++) map.push([start, offset]);
  }
  return { text, folded, map };
}

function buildSnippetElement(article, queryWords) {
  if (!queryWords.length) return null;
  const raw = String(article.excerpt || article.body || article.summary || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return null;
  const { text, folded, map } = foldWithMap(raw);
  const ranges = [];
  for (const w of queryWords) {
    let idx = 0;
    while (idx <= folded.length - w.length) {
      const hit = folded.indexOf(w, idx);
      if (hit === -1) break;
      const start = map[hit]?.[0];
      const end = map[hit + w.length - 1]?.[1];
      if (typeof start === 'number' && typeof end === 'number' && end > start) {
        ranges.push([start, end]);
      }
      idx = hit + Math.max(1, w.length);
      if (ranges.length >= 24) break;
    }
  }
  if (!ranges.length) return null;
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && r[0] <= prev[1]) prev[1] = Math.max(prev[1], r[1]);
    else merged.push([...r]);
  }
  const firstStart = merged[0][0];
  let sliceStart = Math.max(0, firstStart - 60);
  if (sliceStart > 0) {
    const space = text.indexOf(' ', sliceStart);
    if (space !== -1 && space < firstStart) sliceStart = space + 1;
  }
  let sliceEnd = Math.min(text.length, sliceStart + 200);
  if (sliceEnd < text.length) {
    const space = text.lastIndexOf(' ', sliceEnd);
    if (space > firstStart) sliceEnd = space;
  }
  const p = document.createElement('p');
  p.className = 'search-snippet';
  if (sliceStart > 0) p.append('…');
  let cursor = sliceStart;
  for (const [start, end] of merged) {
    if (end <= cursor) continue;
    if (start >= sliceEnd) break;
    const hs = Math.max(start, cursor);
    const he = Math.min(end, sliceEnd);
    if (hs > cursor) p.append(text.slice(cursor, hs));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(hs, he);
    p.append(mark);
    cursor = he;
  }
  if (cursor < sliceEnd) p.append(text.slice(cursor, sliceEnd));
  if (sliceEnd < text.length) p.append('…');
  return p;
}

function getQueryWords(query) {
  return [...new Set(foldForSearch(query).split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 2))];
}

function scoreArticleForSearch(article, queryWords) {
  const title = foldForSearch(article.title);
  const author = foldForSearch(article.author);
  const summary = foldForSearch(article.summary);
  // Match the body/excerpt text, not HTML tags or link/image URLs.
  const bodyText = article.excerpt !== undefined && article.excerpt !== '' ? article.excerpt : (article.body || '');
  const body = foldForSearch(bodyText.replace(/<[^>]*>/g, ' ').replace(/\]\([^)]*\)/g, '] '));
  let score = 0;
  for (const w of queryWords) {
    if (title.includes(w)) score += 3;
    if (author.includes(w)) score += 3;
    if (summary.includes(w)) score += 2;
    if (body.includes(w)) score += 1;
  }
  return score;
}

function searchArticles(articles, query) {
  const queryWords = getQueryWords(query);
  if (!queryWords.length) return [];
  return articles
    .map(a => ({ article: a, score: scoreArticleForSearch(a, queryWords) }))
    .filter(r => r.score > 0)
    .sort((x, y) => y.score - x.score || (Date.parse(y.article.date) || 0) - (Date.parse(x.article.date) || 0))
    .map(r => r.article);
}

// ── NEWS TICKER ──
// Only explicitly tagged News reports can trigger an alert. During an alert,
// keep unrelated headlines out of the loop. The API lists newest first.
function tickerStories(articles, now) {
  const day = 24 * 60 * 60 * 1000;
  const recent = articles.filter(a => {
    const date = Date.parse(a?.date);
    return typeof a?.title === 'string' && a.title.trim() && a.slug && a.homepage_priority !== 'Hidden'
      && date <= now && date > now - 90 * day;
  });
  const alerts = recent.filter(a => Array.isArray(a.tags) && a.tags.some(tag => /^breaking$/i.test(tag))
    && Date.parse(a.date) > now - day);
  return {
    stories: alerts.length ? alerts : recent.slice(0, 3),
    expires: alerts.length ? Math.min(...alerts.map(a => Date.parse(a.date) + day)) : null
  };
}

async function initTicker() {
  const bar = document.getElementById('news-ticker');
  if (!bar) return;
  const pathSegments = location.pathname.split('/');
  if (document.getElementById('article-container') &&
      (new URLSearchParams(location.search).get('section') === 'memorial' || pathSegments[1] === 'memorial')) {
    bar.remove();
    return;
  }

  let articles;
  try {
    const embedded = bar.querySelector('script');
    if (embedded) {
      articles = JSON.parse(embedded.textContent);
    } else {
      try {
        const res = await fetch('/published/ticker.json', { signal: AbortSignal.timeout(3000) });
        if (res.ok) articles = await res.json();
      } catch { /* Try the listing below. */ }
      if (!Array.isArray(articles)) articles = (await loadSection('news', { list: true }))?.slice(0, 10);
    }
  } catch {
    bar.remove();
    return;
  }
  if (!Array.isArray(articles)) { bar.remove(); return; }

  bar.innerHTML = `
    <nav class="ticker-inner" aria-labelledby="ticker-label">
      <span id="ticker-label"></span>
      <div class="ticker-window">
        <div class="ticker-track"><div class="ticker-stories"></div></div>
      </div>
      <button class="ticker-toggle" type="button" hidden></button>
    </nav>`;
  const label = bar.querySelector('#ticker-label');
  const viewport = bar.querySelector('.ticker-window');
  const track = bar.querySelector('.ticker-track');
  const group = bar.querySelector('.ticker-stories');
  const toggle = bar.querySelector('button');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reduced.matches;
  let motion;
  let hovering = false;
  const updatePlayback = () => {
    if (hovering || viewport.contains(document.activeElement)) motion?.pause();
    else motion?.play();
  };

  // One accessible set of stories. Repeat it visually just far enough to
  // cover the viewport while the first set travels off the left edge.
  const pixelsPerSecond = 42;
  function layout() {
    // Switch between animated translation and native scrolling at the
    // same position, even if the next copy is already partly in view.
    const offset = viewport.getBoundingClientRect().left - group.getBoundingClientRect().left;
    motion?.cancel();
    motion = null;
    while (track.lastChild !== group) track.lastChild.remove();
    const width = group.getBoundingClientRect().width;
    if (!width || !track.animate) return;
    toggle.hidden = false;
    toggle.setAttribute('aria-label', paused ? 'Play headlines' : 'Pause headlines');
    toggle.classList.toggle('is-paused', paused);
    viewport.classList.toggle('is-moving', !paused);
    const position = Math.max(0, offset) % width;
    const end = viewport.clientWidth + (paused ? position : width);
    for (let x = width; x < end && (!paused || position > 0); x += width) {
      const copy = group.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true');
      copy.querySelectorAll('a').forEach(link => link.tabIndex = -1);
      track.append(copy);
    }
    viewport.scrollLeft = paused ? position : 0;
    if (paused) return;
    motion = track.animate([{ transform: 'translateX(0)' }, { transform: `translateX(-${width}px)` }],
      { duration: width / pixelsPerSecond * 1000, iterations: Infinity });
    motion.currentTime = position / pixelsPerSecond * 1000;
    updatePlayback();
  }

  function display() {
    const { stories, expires } = tickerStories(articles, Date.now());
    if (!stories.length) { bar.remove(); return; }
    label.textContent = expires ? 'Breaking News' : 'Latest News';
    bar.classList.toggle('is-breaking', Boolean(expires));
    motion?.cancel();
    viewport.scrollLeft = 0;
    group.innerHTML = stories.map(a =>
      `<a href="/news/${encodeURIComponent(a.slug)}">${escapeHtml(smartQuotes(a.ticker_title || a.title))}</a>`
    ).join('');
    layout();
    // Also retire the alert on a tab left open overnight.
    if (expires) setTimeout(display, Math.max(1000, expires - Date.now() + 50));
  }

  toggle.addEventListener('click', () => {
    paused = !paused;
    layout();
  });
  viewport.addEventListener('pointerenter', e => {
    hovering = e.pointerType === 'mouse';
    updatePlayback();
  });
  viewport.addEventListener('pointerleave', () => { hovering = false; updatePlayback(); });
  // Show the original, scrollable links during keyboard navigation.
  group.addEventListener('focusin', e => {
    if (!e.target.matches(':focus-visible')) return;
    paused = true;
    layout();
    e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  reduced.addEventListener('change', () => { paused = reduced.matches; layout(); });
  display();
  if (bar.isConnected && typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(layout);
    observer.observe(viewport);
    observer.observe(group);
  }
}

// ── NAV: MOBILE MENU TOGGLE + CURRENT-PAGE HIGHLIGHT (every page) ──
// The header markup is identical on every page, so the active link is set
// here instead of in the HTML. Below 992px the CSS collapses the links behind
// the menu button when the header has 'nav-ready'. The HTML ships with that
// class (so the menu doesn't flash open, then shut), and a <noscript> style in
// every page's <head> keeps the links visible when scripts are off.
function initNav() {
  const header = document.getElementById('site-header');
  const toggle = document.getElementById('nav-toggle');
  const masthead = document.getElementById('header-top');
  const navBand = document.getElementById('header-bottom');
  if (header && masthead && navBand && typeof ResizeObserver !== 'undefined') {
    const positionNav = () => {
      const mastheadHeight = navBand.getBoundingClientRect().top - header.getBoundingClientRect().top;
      header.style.setProperty('--masthead-height', `${mastheadHeight}px`);
    };
    new ResizeObserver(positionNav).observe(masthead);
    positionNav();
    header.classList.add('sticky-nav');
  }

  if (header && toggle) {
    header.classList.add('nav-ready');
    const setMenuOpen = open => {
      header.classList.toggle('nav-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', () => setMenuOpen(!header.classList.contains('nav-open')));
    header.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || toggle.getAttribute('aria-expanded') !== 'true' || !toggle.offsetWidth) return;
      setMenuOpen(false);
      toggle.focus();
    });

    // Phones hide the utility links and social icons from the header, so copy
    // them into the menu panel (.nav-extras only displays on phones).
    const panel = document.getElementById('nav-panel');
    if (panel) {
      const extras = document.createElement('div');
      extras.className = 'nav-extras';
      ['utility-nav', 'header-socials'].forEach(id => {
        const source = document.getElementById(id);
        if (!source) return;
        const row = document.createElement('div');
        row.className = `nav-extras-row nav-extras-${id}`;
        source.querySelectorAll('a').forEach(a => row.appendChild(a.cloneNode(true)));
        extras.appendChild(row);
      });
      panel.appendChild(extras);
    }
  }

  // Compare page names without ".html" (Cloudflare Pages serves clean URLs).
  const pageName = path => (String(path || '').split(/[?#]/)[0].split('/').pop() || 'index').replace(/\.html$/, '');
  let current = pageName(window.location.pathname);
  const articleContainer = document.getElementById('article-container');
  if (articleContainer?.hasAttribute('data-static')) {
    current = '';
  } else if (articleContainer && location.pathname.split('/')[1] !== 'pages') {
    current = location.pathname.split('/')[1];
    if (current === 'memorial') current = 'obituary';
  } else if (current === 'article') {
    const section = new URLSearchParams(window.location.search).get('section');
    if (section) current = section === 'memorial' ? 'obituary' : section;
  }
  document.querySelectorAll('#main-nav a, #utility-nav a, .nav-extras-utility-nav a').forEach(a => {
    const href = a.getAttribute('href');
    if (current && href && href.startsWith('/') && pageName(href) === current) a.setAttribute('aria-current', 'page');
  });
}

// ── FOOTER ACCORDIONS (every page) ──
// The footer's link columns ship as <details open>, so they are readable
// without JS. On phones they become an accordion, closed until tapped; wider
// screens keep every column open and their labels out of the tab order.
function initFooterAccordions() {
  const cols = document.querySelectorAll('#footer-cols details.footer-col');
  if (!cols.length || !window.matchMedia) return;
  const phone = window.matchMedia('(max-width: 767.98px)');
  const sync = () => cols.forEach(col => {
    col.open = !phone.matches;
    col.querySelector('summary').tabIndex = phone.matches ? 0 : -1;
  });
  sync();
  phone.addEventListener('change', sync);
  cols.forEach(col => col.addEventListener('toggle', () => {
    if (!phone.matches && !col.open) col.open = true;
  }));
}

// ── RENDER SEARCH RESULTS PAGE ──
async function renderSearchPage() {
  const resultsEl = document.getElementById('search-results');
  if (!resultsEl) return;

  const params = new URLSearchParams(window.location.search);
  const initialQuery = (params.get('q') || '').trim();
  const heading = document.getElementById('search-query-display');
  const queryInput = document.getElementById('story-query');
  const year = document.getElementById('archive-year');
  const term = document.getElementById('archive-term');
  const sectionSel = document.getElementById('archive-section');
  const authorSel = document.getElementById('archive-author');
  const fullText = document.getElementById('archive-full');
  fullText.checked = params.get('full') === '1';
  const form = queryInput?.form || year?.form;
  document.querySelectorAll('input[name=q]').forEach(input => { input.value = initialQuery; });
  resultsEl.innerHTML = '<p class="page-status" role="status">Searching every section…</p>';

  const { articles: all, ok, fromIndex } = await loadSearchIndex();
  let fullArticles = fromIndex ? null : all;
  let loadingFull = null;
  if (!all.length) {
    const msg = ok ? 'No stories are available right now.' : 'The archive is temporarily unavailable. Please try again shortly.';
    resultsEl.innerHTML = `<p class="page-status" role="status">${escapeHtml(msg)}</p>`;
    return;
  }

  // Group by publication date in Paterson, independent of the reader’s time zone.
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'numeric', year: 'numeric' });
  const dates = new Map();
  for (const a of all) {
    if (!Number.isFinite(Date.parse(a.date))) continue;
    const [month, y] = format.format(new Date(a.date)).split('/');
    dates.set(a.url, { year: y, term: month <= 5 ? 'Spring' : month <= 8 ? 'Summer' : 'Fall' });
  }
  const years = [...new Set([...dates.values()].map(d => d.year))].sort().reverse();
  for (const y of years) year.add(new Option(y, y));
  if (years.includes(params.get('year'))) year.value = params.get('year');

  term.value = params.get('term') || '';
  if (!term.value) term.value = '';

  const sectionNames = {
    'news': 'News', 'sports': 'Sports', 'opinion': 'Opinion', 'features': 'Features',
    'multimedia': 'Multimedia', 'data': 'Data', 'arts-culture': 'Arts & Culture',
    'off-campus': 'Off-Campus', 'campus-announcements': 'Campus Announcements', 'memorial': 'Obituary'
  };
  if (sectionSel) {
    const presentSections = ALL_SECTIONS.filter(s => all.some(a => a.section === s));
    for (const s of presentSections) sectionSel.add(new Option(sectionNames[s] || s, s));
    const reqSection = params.get('section') || '';
    if (presentSections.includes(reqSection)) sectionSel.value = reqSection;
  }

  if (authorSel) {
    const authors = [...new Set(all.map(a => String(a.author || '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    for (const name of authors) authorSel.add(new Option(name, name));
    const reqAuthor = params.get('author') || '';
    if (authors.includes(reqAuthor)) authorSel.value = reqAuthor;
  }

  const count = document.createElement('p');
  count.id = 'results-count';
  count.className = 'archive-count';
  count.setAttribute('role', 'status');
  count.setAttribute('aria-live', 'polite');

  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'archive-more';
  more.textContent = 'Show more stories';
  resultsEl.after(more);

  let results = [];
  let queryWords = [];
  let shown = 0;

  function showBatch() {
    const batch = results.slice(shown, shown + 20);
    const previous = resultsEl.lastElementChild;
    const html = batch.map(a => storyRow(a, a.url, a.section)).join('');
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const cards = Array.from(tpl.content.children);
    batch.forEach((a, i) => {
      const snippet = buildSnippetElement(a, queryWords);
      const textWrap = cards[i]?.querySelector('.story-text');
      if (snippet && textWrap) textWrap.append(snippet);
    });
    resultsEl.append(tpl.content);
    if (shown) previous?.nextElementSibling?.querySelector('h2 a')?.focus();
    shown += batch.length;
    more.hidden = shown >= results.length;
  }

  function applyFilters(syncUrl = true) {
    const query = (queryInput?.value || '').trim();
    const selYear = year.value;
    const selTerm = term.value;
    const selSection = sectionSel?.value || '';
    const selAuthor = authorSel?.value || '';
    queryWords = getQueryWords(query);

    if (syncUrl && history.replaceState) {
      const next = new URLSearchParams();
      if (query) next.set('q', query);
      next.set('archive', '1');
      if (fullText.checked) next.set('full', '1');
      if (selYear) next.set('year', selYear);
      if (selTerm) next.set('term', selTerm);
      if (selSection) next.set('section', selSection);
      if (selAuthor) next.set('author', selAuthor);
      history.replaceState(null, '', `${location.pathname}?${next.toString()}`);
    }

    if (fullText.checked && query && !fullArticles) {
      count.textContent = 'Searching full articles…';
      resultsEl.replaceChildren(count);
      more.hidden = true;
      if (!loadingFull) {
        loadingFull = loadAllArticlesFlat().then(({articles, complete}) => {
          loadingFull = null;
          if (complete) fullArticles = articles;
          if (!fullText.checked || !queryInput.value.trim()) return;
          if (complete) applyFilters(false);
          else count.textContent = 'Full text is temporarily unavailable. Clear the full text option to search the index.';
        });
      }
      return;
    }
    const source = fullText.checked && query ? fullArticles : all;
    const filtered = source.filter(a =>
      (!selYear || dates.get(a.url)?.year === selYear) &&
      (!selTerm || dates.get(a.url)?.term === selTerm) &&
      (!selSection || a.section === selSection) &&
      (!selAuthor || String(a.author || '').trim() === selAuthor)
    );
    results = query ? searchArticles(filtered, query)
      : filtered.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));

    heading.textContent = query ? `Search results for “${query}”` : 'Story Archive';
    document.title = `${heading.textContent} | The Panther Vision`;
    const filtersLabel = [
      selSection ? (sectionNames[selSection] || selSection) : '',
      selAuthor,
      [selTerm, selYear].filter(Boolean).join(' ')
    ].filter(Boolean).join(' · ');
    count.textContent = `${results.length} ${results.length === 1 ? 'story' : 'stories'}${filtersLabel ? ' · ' + filtersLabel : ''}`;
    if (!results.length) count.textContent += ' · Try another term or clear the filters.';
    shown = 0;
    resultsEl.replaceChildren(count);
    showBatch();
  }

  let timer;
  queryInput?.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => applyFilters(true), 150);
  });
  [year, term, sectionSel, authorSel, fullText].filter(Boolean).forEach(sel => {
    sel.addEventListener('change', () => applyFilters(true));
  });
  form?.addEventListener('submit', event => {
    event.preventDefault();
    clearTimeout(timer);
    applyFilters(true);
  });
  more.addEventListener('click', showBatch);
  applyFilters(false);
}

// ── AUTHOR AND TAG PAGES ──
// pages/author.html (?name=) and pages/tag.html (?tag=) list every story that
// matches, from the same data as search.
async function renderFilterPage() {
  const resultsEl = document.getElementById('filter-results');
  if (!resultsEl) return;
  const kind = resultsEl.dataset.filter;
  const value = (new URLSearchParams(window.location.search).get(kind === 'author' ? 'name' : 'tag') || '').trim();
  const headingEl = document.getElementById('filter-heading');
  const emptyEl = document.getElementById('filter-empty');
  const label = kind === 'author' ? 'Stories by' : 'Stories tagged';
  headingEl.textContent = value ? `${label} ${value}` : label.replace(/ by$| tagged$/, '');
  document.title = `${headingEl.textContent} | The Panther Vision`;

  const same = (x, y) => foldForSearch(x).trim() === foldForSearch(y).trim();
  const { articles: all, ok } = value ? await loadSearchIndex() : { articles: [], ok: true };
  const matches = value ? all.filter(a => a.section !== 'memorial' && (kind === 'author'
    ? same(a.author, value)
    : (a.tags || []).some(tag => same(tag, value)))) : [];
  matches.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));

  if (!ok && resultsEl.querySelector('.story-row')) return;
  resultsEl.innerHTML = matches.map(a => storyRow(a, a.url, a.section)).join('');
  const emptyText = document.getElementById('filter-empty-text');
  if (emptyText) {
    emptyText.textContent = !ok && !matches.length
      ? 'Stories are temporarily unavailable. Please try again shortly.'
      : 'No stories found.';
  }
  emptyEl.hidden = matches.length > 0;
}

// ── RELATIVE TIME ──
// "5 minutes ago", "19 hours ago"; after 24 hours the date ("September 23",
// plus the year when it isn't the current year), so listings don't mix
// "5 days ago" with dates.
const NY_YEAR_FORMAT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' });
function timeAgo(dateStr) {
  const date = new Date(dateStr);
  if (isNaN(date)) return '';
  const seconds = (Date.now() - date.getTime()) / 1000;
  if (seconds >= 0 && seconds < 86400) {
    const ago = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
    if (seconds < 3600) return ago(Math.max(1, Math.floor(seconds / 60)), 'minute');
    return ago(Math.floor(seconds / 3600), 'hour');
  }
  const options = { month: 'long', day: 'numeric', timeZone: 'America/New_York' };
  if (NY_YEAR_FORMAT.format(date) !== NY_YEAR_FORMAT.format(new Date())) options.year = 'numeric';
  return date.toLocaleDateString('en-US', options);
}

// ── CURRENT DATE ──
function setDate() {
  const el = document.getElementById('current-date');
  if (!el) return;
  const now = new Date();
  const options = { weekday: 'long', month: 'long', day: 'numeric' };
  el.textContent = now.toLocaleDateString('en-US', options);
}

// ── RENDER HOMEPAGE HERO ──
// ── RENDER TOP STORIES ──
// Keep the lead and two supporting headlines above the four-story row.
function renderTopStories(articles) {
  const heroEl = document.getElementById('hero-left');
  if (!heroEl) return;

  // Editors can flag an article's homepage placement via CMS (Lead/Secondary/Normal).
  // Sorting by priority tier first, then recency within each tier, means this is a
  // pure extension of the old behavior: when everything is "Normal" (the default,
  // and the only state any article had before this field existed), every tier rank
  // is equal, so this sort is identical to sorting by date alone.
  const PRIORITY_RANK = { Lead: 0, Secondary: 1, Normal: 2 };
  const sorted = [...articles].sort((a, b) => {
    const rankA = PRIORITY_RANK[a.homepage_priority] ?? 2;
    const rankB = PRIORITY_RANK[b.homepage_priority] ?? 2;
    if (rankA !== rankB) return rankA - rankB;
    return new Date(b.date) - new Date(a.date);
  });

  const picked = getUnused(sorted).slice(0, 7);
  if (!picked.length) return;
  markUsed(picked);

  const [lead, ...rest] = picked;
  const side = rest.slice(0, 2);
  const more = rest.slice(2);

  // h2: the page's only h1 is the screen-reader title above.
  heroEl.innerHTML = `
    <div class="top-row top-row-1">
      <div class="top-col top-col-lead">
        ${aboveStory(lead, { size: 'lg', image: true, imageFirst: true, abstract: true, kicker: true, heading: 'h2', priority: true })}
      </div>
      ${side.length ? `<div class="top-col top-col-side">
        ${side.map(a => aboveStory(a, { size: 'md', image: false, abstract: true, kicker: true, heading: 'h2' })).join('')}
      </div>` : ''}
    </div>
    ${more.length ? `<div class="front-page-grid">
      ${more.map(a => aboveStory(a, { size: 'sm', image: true, imageFirst: true, abstract: false, kicker: true, heading: 'h2', lazy: true })).join('')}
    </div>` : ''}`;
}

// ── RENDER OPINION SIDEBAR ──
function renderOpinionSidebar(articles) {
  const el = document.getElementById('hero-right');
  if (!el) return;
  // Articles explicitly flagged Lead/Secondary are reserved for renderTopStories —
  // otherwise a Lead-flagged Opinion article would get silently claimed here first
  // (by pure recency, with no priority awareness) before the priority logic ever
  // gets a turn to place it in the featured hero/river.
  const unflagged = articles.filter(a => (a.homepage_priority || 'Normal') === 'Normal');
  const unused = getUnused(unflagged);
  if (!unused.length) return;
  const picked = unused.slice(0, 5);
  markUsed(picked);
  const items = picked.map(a => `
    <div class="opinion-article">
      <h3 class="opinion-headline"><a href="${escapeHtml(safeUrl(a.url))}">${escapeHtml(a.title)}</a></h3>
      <p class="opinion-author">${escapeHtml(a.author)}</p>
    </div>
  `).join('');
  el.innerHTML = `<h2 id="opinion-label">Opinion</h2>${items}`;
}

// ── RENDER LARGE STRIP ──
function renderLargeStrip(articles, containerId) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const unused = getUnused(articles);
  // Every story already shown higher up: hide the block instead of an empty heading.
  if (!unused.length) {
    el.hidden = true;
    return;
  }
  const featured = unused[0];
  const rest = unused.slice(1, 5);
  markUsed([featured, ...rest]);
  const inner = el.querySelector('.strip-inner');
  if (!inner) return;
  inner.querySelector('.strip-featured').innerHTML =
    aboveStory(featured, { size: 'lg', image: true, imageFirst: true, abstract: true, kicker: false, lazy: true });
  inner.querySelector('.strip-list').innerHTML =
    rest.map(a => aboveStory(a, { size: 'md', image: false, abstract: false, kicker: false })).join('');
}

// ── RENDER SMALL STRIP ──
function renderSmallStrip(articles, containerId) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const unused = getUnused(articles);
  if (!unused.length) {
    el.hidden = true;
    return;
  }
  const picked = unused.slice(0, 2);
  markUsed(picked);
  const grid = el.querySelector('.small-strip-grid');
  if (!grid) return;
  grid.innerHTML =
    picked.map(a => aboveStory(a, { size: 'sm', image: true, imageFirst: true, abstract: false, kicker: false, lazy: true })).join('');
}

// ── LISTING TEMPLATES (Princetonian section-page treatment) ──
// Shared markup pieces for story listings. Articles without an image render
// as text-only items (no empty image box).
// lazy: list images below the fold load on demand. Lead images stay eager.
// ── RESPONSIVE IMAGES ──
// On the live site, Cloudflare Image Transformations (/cdn-cgi/image) serve
// each photo at the width its slot needs, as AVIF/WebP where the browser takes
// them. Local copies and *.pages.dev previews have no /cdn-cgi/image, so there
// the original file is used. If a resized copy fails to load,
// dropBrokenImage() falls back to the original. Mirrored in
// functions/_lib/render.js.
const RESIZE_IMAGES = /^(www\.)?thepanthervision\.com$/.test(location.hostname);
const IMAGE_WIDTHS = [480, 800, 1200, 1600];
// Widest each slot gets on desktop (measured); phones show photos full width.
const IMAGE_SIZES = {
  card: '(max-width: 767px) calc(100vw - 30px), 340px',
  medium: '(max-width: 767px) calc(100vw - 30px), 490px',
  lead: '(max-width: 767px) calc(100vw - 30px), 780px'
};

// The site's own photo path, URL-encoded for /cdn-cgi/image, or '' when the
// photo can't be resized here.
function resizablePath(src) {
  const path = String(src || '').trim();
  if (!RESIZE_IMAGES || /[\u0000-\u001F\u007F\\]/.test(path)) return '';
  if (!/^\/assets\/images\/[^?#]+\.(jpe?g|png|webp|avif)$/i.test(path)) return '';
  if (/(^|\/)\.\.(\/|$)/.test(path)) return '';
  const decoded = decodeBounded(path);
  if (decoded === null || decoded.includes('\\') || /(^|\/)\.\.(\/|$)/.test(decoded)) return '';
  if (!decoded.startsWith('/assets/images/') || /[\x00-\x1f\x7f?#]/.test(decoded)) return '';
  try {
    return encodeURI(decoded).replace(/,/g, '%2C');
  } catch { return ''; }
}

// Story photos: their CSS width is fixed (width: 100%), so the browser can
// pick a copy from srcset.
function responsiveAttrs(src, sizes) {
  const url = resizablePath(src);
  if (!url) return '';
  const srcset = IMAGE_WIDTHS.map(w => `/cdn-cgi/image/width=${w},fit=scale-down,format=auto,onerror=redirect${url} ${w}w`).join(', ');
  return ` srcset="${escapeHtml(srcset)}" sizes="${sizes}"`;
}

// Article photos (hero and body) display at their own size, up to the column
// width. A srcset would change that size for photos narrower than the column,
// so they get one copy capped at 1440px (2x the column) instead.
function cappedSrc(src) {
  const url = resizablePath(src);
  return url ? `/cdn-cgi/image/width=1440,fit=scale-down,format=auto,onerror=redirect${url}` : src;
}

function resizeBodyImages(html) {
  return html.replace(/(<img\b[^>]*?\ssrc=")([^"]*)"/gi, (m, before, src) =>
    `${before}${escapeHtml(cappedSrc(src.replace(/&amp;/g, '&')))}"`);
}

function storyImage(a, url, lazy, priority, sizes = IMAGE_SIZES.card) {
  const source = safeUrl(a.image);
  if (!source) return '';
  const href = safeUrl(url);
  if (!href) return '';
  const loading = lazy ? ' loading="lazy" decoding="async"' : '';
  const fetchPriority = priority ? ' fetchpriority="high"' : lazy ? ' fetchpriority="low"' : '';
  return `<a href="${escapeHtml(href)}" class="story-thumb"><img src="${escapeHtml(source)}"${responsiveAttrs(source, sizes)} alt="${escapeHtml(a.title)}" class="story-img"${loading}${fetchPriority} /></a>`;
}

function articleReadMinutes(a) {
  const raw = a?.readingMinutes ?? a?.r;
  const mins = Number(raw);
  return Number.isFinite(mins) && mins > 0 ? Math.round(mins) : null;
}

function storyByline(a, withTime) {
  const time = withTime ? ` <span class="meta-divider">|</span> <span class="story-time">${timeAgo(a.date)}</span>` : '';
  const mins = withTime ? articleReadMinutes(a) : null;
  const read = mins ? ` <span class="meta-divider">|</span> <span class="story-reading-time">${mins} min read</span>` : '';
  return `<div class="story-byline">${escapeHtml(a.author)}${time}${read}</div>`;
}

// Main-list item: 4:3 thumb | KICKER | time, headline, byline, abstract.
// Single-section lists (section fronts, More from) pass kicker: false: the
// kicker would only repeat the page's section, so the time joins the byline.
function storyRow(a, url, section, { kicker = true } = {}) {
  const href = safeUrl(url);
  const mins = kicker ? articleReadMinutes(a) : null;
  const read = mins ? ` <span class="meta-divider">|</span> <span class="story-reading-time">${mins} min read</span>` : '';
  return `
    <article class="story story-row">
      ${storyImage(a, href, true)}
      <div class="story-text">
        ${kicker ? `<div class="story-meta"><span class="section-tag">${sectionLabel(section)}</span> <span class="meta-divider">|</span> <span class="story-time">${timeAgo(a.date)}</span>${read}</div>` : ''}
        <h2 class="story-headline"><a href="${escapeHtml(href)}">${escapeHtml(a.title)}</a></h2>
        ${storyByline(a, !kicker)}
        ${a.summary ? `<p class="story-abstract">${escapeHtml(a.summary)}</p>` : ''}
      </div>
    </article>`;
}

// Homepage card (Princetonian "art-above"): headline, byline row
// (author | KICKER | time), optional image, optional abstract. size sets the
// headline scale: lg 32/34, md 22/24, sm 18/20. The kicker keeps Opinion
// visibly labeled wherever sections are mixed (top zone).
function aboveStory(a, { size, image, imageFirst = false, abstract, kicker, heading = 'h3', lazy = false, priority = false }) {
  const href = safeUrl(a.url);
  const kick = kicker ? ` <span class="meta-divider">|</span> <span class="section-tag">${sectionLabel(a.section)}</span>` : '';
  const img = image ? storyImage(a, href, lazy, priority, IMAGE_SIZES[{ lg: 'lead', md: 'medium' }[size] || 'card']) : '';
  const dek = a.summary && (abstract || image)
    ? `<p class="story-abstract${abstract ? '' : ' story-abstract-without-photo'}">${escapeHtml(a.summary)}</p>`
    : '';
  const archive = Date.now() - Date.parse(a.date) > 180 * 86400000;
  const note = archive && size === 'sm' ? '<span class="archive-note">From the archive</span>' : '';
  return `
    <article class="story story-above story-${size}${imageFirst ? ' image-first' : ''}">
      ${note}<${heading} class="story-headline"><a href="${escapeHtml(href)}">${escapeHtml(a.title)}</a></${heading}>
      <div class="story-byline">${escapeHtml(a.author)}${kick} <span class="meta-divider">|</span> <span class="story-time">${timeAgo(a.date)}</span></div>
      ${img}
      ${dek}
    </article>`;
}

// "Latest": headline + byline only. There is no popularity data, so this is
// labeled honestly instead of "Most Popular".
function latestBlock(articles) {
  return `
    <h3 class="sidebar-subheader">Latest</h3>
    <div class="sidebar-items">${articles.map(a => `
      <article class="story story-hed">
        <h3 class="story-headline"><a href="${escapeHtml(safeUrl(a.url))}">${escapeHtml(a.title)}</a></h3>
        ${storyByline(a, false)}
      </article>`).join('')}
    </div>`;
}

// ── RENDER SECTION PAGE ──
// functions/pages/[section].js renders the same page on the server (and sets
// data-ssr); this only runs when that render was unavailable.
async function renderSectionPage() {
  const el = document.querySelector('#section-main[data-section]');
  if (!el || el.hasAttribute('data-ssr')) return;
  const { section, layout } = el.dataset;
  const sectionRequest = loadSection(section, { list: true });
  const otherSections = EDITORIAL_SECTIONS.filter(name => name !== section);
  const latestRequest = Promise.all(otherSections.map(name => loadSection(name, { list: true })));
  const sectionArticles = await sectionRequest;
  const articles = [...(sectionArticles || [])];
  // A story flagged Lead (CMS Homepage Priority) also leads its section front.
  const leadIndex = articles.findIndex(a => a.homepage_priority === 'Lead');
  if (leadIndex > 0) articles.unshift(...articles.splice(leadIndex, 1));
  const perPage = 20;
  const pageCount = Math.max(1, Math.ceil(articles.length / perPage));
  const requested = parseInt(new URLSearchParams(window.location.search).get('page'), 10) || 1;
  const page = Math.min(Math.max(requested, 1), pageCount);
  const onPage = articles.slice((page - 1) * perPage, page * perPage);
  const featured = page === 1 ? onPage[0] : null;
  const mainList = featured ? onPage.slice(1) : onPage;

  const top = document.getElementById('section-top');
  if (featured) {
    top.querySelector('#section-featured').innerHTML =
      aboveStory(featured, { size: 'lg', image: true, imageFirst: true, abstract: true, kicker: false, heading: 'h2', priority: true });
  }
  top.hidden = !featured;

  const status = document.getElementById('section-status');
  status.hidden = articles.length > 0;
  status.textContent = sectionArticles ? 'No stories have been published in this section yet.' : 'This section is temporarily unavailable. Please try again shortly.';

  const row = document.getElementById('section-row2');
  const list = document.getElementById('section-list');
  const right = document.getElementById('section-right');
  const items = mainList.map(article => layout === 'visual'
    ? aboveStory(article, { size: 'md', image: true, imageFirst: true, abstract: true, kicker: false, heading: 'h2', lazy: true })
    : storyRow(article, article.url, section, { kicker: false })).join('');
  list.innerHTML = `<div class="section-stories">${items}</div>`;
  if (pageCount > 1) {
    list.insertAdjacentHTML('beforeend', `
      <nav class="section-pagination" aria-label="Section pages">
        ${page > 1 ? `<a href="?page=${page - 1}">‹ Previous</a>` : ''}
        <span>Page ${page} of ${pageCount}</span>
        ${page < pageCount ? `<a href="?page=${page + 1}">Next ›</a>` : ''}
      </nav>`);
  }
  list.hidden = !mainList.length;
  right.hidden = true;
  document.getElementById('section-body').hidden = !featured && !mainList.length;

  const latest = (await latestRequest).flatMap(stories => stories || [])
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 5);
  right.innerHTML = latest.length ? latestBlock(latest) : '';
  right.hidden = !latest.length;
  row.classList.toggle('latest-only', !articles.length || !latest.length);
  row.hidden = !featured && list.hidden && right.hidden;
}

// ── RENDER ARTICLE PAGE ──
// Mirrors NOT_FOUND_HTML in functions/pages/article.js.
function showArticleNotFound(el) {
  document.title = 'Story not found | The Panther Vision';
  el.innerHTML = '<h1 id="article-headline">Story not found</h1>' +
    '<p id="article-subheadline">That story may have moved or been removed. <a href="/">Back to the homepage</a>.</p>';
}

// Mirrors readingMinutes in functions/pages/article.js.
function readingMinutes(body) {
  const words = String(body || '').replace(/<[^>]*>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

// Mirrors articleExtras in functions/pages/article.js: correction, author box, tags, share
// links, and the empty container fillMoreFromSection() fills.
function articleExtras(a, section, slug) {
  const canonical = `${SITE_URL}/${encodeURIComponent(section)}/${encodeURIComponent(slug)}`;
  const u = encodeURIComponent(canonical);
  const t = encodeURIComponent(a.title);
  const tags = Array.isArray(a.tags) ? a.tags : [];
  return `
    ${a.correction ? `<p class="article-correction"><strong>Correction:</strong> ${escapeHtml(a.correction)}</p>` : ''}
    <div id="author-bio">
      <p id="author-name">${escapeHtml(String(a.author || '').toUpperCase())}</p>
      <p id="author-description">${escapeHtml(a.author_role || 'Staff Writer for The Panther Vision.')}</p>
    </div>
    ${tags.length ? `<p class="article-tags">${tags.map(tag => `<a href="/pages/tag?tag=${encodeURIComponent(tag)}">${escapeHtml(tag)}</a>`).join('')}</p>` : ''}
    <div class="article-share">
      <span class="article-share-label">Share</span>
      <a href="${escapeHtml(`https://www.facebook.com/sharer/sharer.php?u=${u}`)}" target="_blank" rel="noopener">Facebook</a>
      <a href="${escapeHtml(`https://twitter.com/intent/tweet?url=${u}&text=${t}`)}" target="_blank" rel="noopener">X</a>
      <a href="${escapeHtml(`mailto:?subject=${t}&body=${u}`)}">Email</a>
      <button type="button" class="copy-link" data-url="${escapeHtml(canonical)}">Copy link</button>
    </div>
    <aside id="more-from-section" data-section="${escapeHtml(section)}" data-slug="${escapeHtml(slug)}"></aside>
  `;
}

// "More from this section": the three newest other stories in the same
// section. Runs on every article page, server-rendered or not.
async function fillMoreFromSection() {
  const el = document.getElementById('more-from-section');
  if (!el || el.children.length) return;
  const { section, slug } = el.dataset;
  // "Hidden" stories (e.g. a death notice) stay out of unrelated story trays.
  const others = ((await loadSection(section, { list: true })) || [])
    .filter(a => a.slug !== slug && a.homepage_priority !== 'Hidden').slice(0, 3);
  if (!others.length) return;
  el.innerHTML = `<h2 class="more-heading">More from ${sectionLabel(section)}</h2>` +
    others.map(a => storyRow(a, a.url, section, { kicker: false })).join('');
}

// Give portrait lead photos a layout that preserves the original framing.
const LEAD_IMAGES = '.top-col-lead .story-img, #section-featured .story-img';
function markPortraitLead(image) {
  if (image.naturalHeight > image.naturalWidth) image.closest('.story-above')?.classList.add('portrait-lead');
}
document.addEventListener('load', event => {
  if (event.target.matches?.(LEAD_IMAGES)) markPortraitLead(event.target);
}, true);

// A missing image should leave the story readable without an empty frame.
function dropBrokenImage(image) {
  if (!image || image.tagName !== 'IMG') return;
  // A resized copy failed (e.g. /cdn-cgi/image unavailable): use the original.
  if (image.hasAttribute('srcset')) {
    image.removeAttribute('srcset');
    image.removeAttribute('sizes');
    return;
  }
  const src = image.getAttribute('src') || '';
  if (src.startsWith('/cdn-cgi/image/')) {
    image.setAttribute('src', src.replace(/^\/cdn-cgi\/image\/[^/]+/, ''));
    return;
  }
  if (image.matches?.('.story-img')) image.closest('.story-thumb')?.remove();
  if (image.matches?.('img.tribute-img')) image.remove();
  if (image.matches?.('#article-hero-img img')) image.closest('#article-hero-img')?.remove();
}
document.addEventListener('error', event => dropBrokenImage(event.target), true);

// Copy-link buttons (article pages).
document.addEventListener('click', e => {
  const btn = e.target.closest && e.target.closest('.copy-link');
  if (!btn) return;
  let status = btn.nextElementSibling;
  if (!status?.classList.contains('copy-status')) {
    status = document.createElement('span');
    status.className = 'copy-status screen-reader-only';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    btn.after(status);
  }
  const report = (label, announcement) => {
    btn.textContent = label;
    status.textContent = announcement;
    setTimeout(() => { btn.textContent = 'Copy link'; status.textContent = ''; }, 2000);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(btn.dataset.url).then(
      () => report('Copied', 'Link copied to clipboard'),
      () => report('Copy failed', 'Could not copy link')
    );
  } else {
    report('Copy unavailable', 'Clipboard is unavailable');
  }
});

// Mirrors hasDropCap in functions/pages/article.js: the drop cap only goes on
// an opening paragraph long enough (160+ characters) to wrap around it.
function hasDropCap(body) {
  const first = body.querySelector(':scope > p');
  return Boolean(first) && first.textContent.trim().length >= 160;
}

// marked is only needed when the server render was unavailable, so it loads
// on demand. Same pinned version and hash as functions/_lib/marked.esm.js.
function loadMarked() {
  if (typeof marked !== 'undefined') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/marked@18.0.14/lib/marked.umd.js';
    script.integrity = 'sha384-2vpGtuKqJvFlwJqYnf/wUMuzUfhUnYBt9oay0e2yaFcq0Dh6/aEbQ8YAOeKGzlYo';
    script.crossOrigin = 'anonymous';
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

// ── RICH ARTICLE EXPERIENCE ──
function slugifyHeading(text, usedIds) {
  const base = foldForSearch(text).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
  let candidate = base;
  let n = 2;
  while (usedIds.has(candidate) || (typeof document !== 'undefined' && document.getElementById(candidate))) {
    candidate = `${base}-${n++}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function initReadingProgress(body) {
  if (!body || document.querySelector('.reading-progress')) return;
  const bar = document.createElement('div');
  bar.className = 'reading-progress';
  bar.setAttribute('aria-hidden', 'true');
  const fill = document.createElement('div');
  fill.className = 'reading-progress-fill';
  bar.append(fill);
  document.body.append(bar);
  let ticking = false;
  const update = () => {
    ticking = false;
    const rect = body.getBoundingClientRect();
    const total = Math.max(1, body.offsetHeight - window.innerHeight * 0.65);
    const passed = Math.min(total, Math.max(0, -rect.top + window.innerHeight * 0.15));
    fill.style.transform = `scaleX(${Math.min(1, Math.max(0, passed / total))})`;
  };
  const schedule = () => {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  update();
}

function initArticleToc(body) {
  if (!body || document.querySelector('.article-toc')) return;
  const headings = Array.from(body.querySelectorAll('h2, h3'))
    .filter(h => !h.closest('.flourish-embed') && !h.closest('#more-from-section') && h.textContent.trim());
  if (headings.length < 3) return;
  const usedIds = new Set();
  const details = document.createElement('details');
  details.className = 'article-toc';
  const summary = document.createElement('summary');
  summary.textContent = 'In this story';
  const list = document.createElement('ol');
  headings.forEach(h => {
    if (!h.id) h.id = slugifyHeading(h.textContent, usedIds);
    else usedIds.add(h.id);
    const li = document.createElement('li');
    if (h.tagName === 'H3') li.className = 'toc-sub';
    const a = document.createElement('a');
    a.href = `#${h.id}`;
    a.textContent = h.textContent.trim();
    li.append(a);
    list.append(li);
  });
  details.append(summary, list);
  body.before(details);
}

function initImageLightbox(el) {
  const images = Array.from(el.querySelectorAll('#article-hero-img img, #article-body img'))
    .filter(img => !img.closest('a') && safeUrl(img.getAttribute('src') || ''));
  if (!images.length) return;
  let dialog = null;
  let lastTrigger = null;
  const ensureDialog = () => {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.className = 'image-lightbox';
    dialog.setAttribute('aria-label', 'Image viewer');
    const inner = document.createElement('div');
    inner.className = 'image-lightbox-inner';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lightbox-close';
    closeBtn.textContent = 'Close';
    const preview = document.createElement('img');
    preview.alt = '';
    const caption = document.createElement('p');
    caption.className = 'lightbox-caption';
    inner.append(closeBtn, preview, caption);
    dialog.append(inner);
    closeBtn.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => { lastTrigger?.focus?.(); lastTrigger = null; });
    document.body.append(dialog);
    return dialog;
  };
  const open = img => {
    const src = safeUrl(img.currentSrc || img.getAttribute('src') || '') || safeUrl(img.getAttribute('src') || '');
    if (!src) return;
    const dlg = ensureDialog();
    const preview = dlg.querySelector('img');
    const capEl = dlg.querySelector('.lightbox-caption');
    preview.src = src;
    preview.alt = img.alt || '';
    const figCap = img.closest('figure')?.querySelector('figcaption')?.textContent?.trim() || img.alt || '';
    capEl.textContent = figCap;
    capEl.hidden = !figCap;
    lastTrigger = img;
    dlg.showModal();
  };
  images.forEach(img => {
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    img.setAttribute('aria-label', img.alt ? `Enlarge image: ${img.alt}` : 'Enlarge image');
    img.addEventListener('click', () => open(img));
    img.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open(img);
      }
    });
  });
}

function initNativeShare(el) {
  if (typeof navigator.share !== 'function') return;
  const shareBar = el.querySelector('.article-share');
  if (!shareBar || shareBar.querySelector('.native-share')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'native-share';
  btn.textContent = 'Share';
  btn.addEventListener('click', () => {
    const url = shareBar.querySelector('.copy-link')?.dataset.url || location.href;
    const title = document.getElementById('article-headline')?.textContent?.trim() || document.title;
    navigator.share({ title, url }).catch(err => {
      if (err?.name !== 'AbortError') return;
    });
  });
  const copyBtn = shareBar.querySelector('.copy-link');
  if (copyBtn) shareBar.insertBefore(btn, copyBtn);
  else shareBar.append(btn);
}

function enhanceArticle(el) {
  if (!el || el.hasAttribute('data-static') || el.dataset.enhanced === '1') return;
  const body = document.getElementById('article-body');
  if (!body) return;
  el.dataset.enhanced = '1';
  initReadingProgress(body);
  initArticleToc(body);
  initImageLightbox(el);
  initNativeShare(el);
  window.PVReadingList?.enhanceShare?.();
}

async function renderArticlePage() {
  const el = document.getElementById('article-container');
  if (!el) return;
  // 404.html reuses this layout with fixed text.
  if (el.hasAttribute('data-static')) return;
  // functions/pages/article.js already rendered the story (or its 404) into
  // the HTML: keep it as is, and only fill the "More from" list + enhancements.
  if (el.hasAttribute('data-ssr')) { enhanceArticle(el); fillMoreFromSection(); return; }
  const params = new URLSearchParams(window.location.search);
  const [, folder, file] = location.pathname.split('/');
  const section = folder === 'pages' ? params.get('section') : folder;
  let slug;
  try {
    slug = folder === 'pages' ? params.get('slug') : decodeURIComponent(file || '');
  } catch {
    showArticleNotFound(el);
    return;
  }
  // Fallback when the server render was unavailable: build the article here.
  try {
    if (!section || !slug) { showArticleNotFound(el); return; }

    if (!ALL_SECTIONS.includes(section)) { showArticleNotFound(el); return; }
    const stories = await loadSection(section);
    if (!stories) {
      el.innerHTML = '<p role="status">This story is temporarily unavailable. Please try again shortly.</p>';
      return;
    }
    const data = stories.find(a => a.slug === slug);
    if (!data?.title) { showArticleNotFound(el); return; }
    await loadMarked();
    data.title = smartQuotes(data.title);

    document.title = `${data.title} | The Panther Vision`;

    // Same date format as the server render, so it doesn't change after load.
    const parsedDate = new Date(data.date);
    const date = Number.isFinite(parsedDate.getTime())
      ? parsedDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })
      : '';
    const coverSrc = safeUrl(data.image);
    const hasCover = Boolean(coverSrc);
    const summary = data.summary?.trim();
    const showDeck = summary && (hasCover || !data.body?.trimStart().startsWith(summary));
    const readMins = articleReadMinutes(data) || readingMinutes(data.body);
    el.innerHTML = `
    <span class="section-tag">${sectionLabel(section)}</span>
    <h1 id="article-headline">${escapeHtml(data.title)}</h1>
    ${showDeck ? `<p id="article-subheadline">${escapeHtml(summary)}</p>` : ''}
    <p class="author-meta"><span class="article-author">By <a href="/pages/author?name=${encodeURIComponent(data.author || '')}">${escapeHtml(data.author)}</a></span>${date ? ` <span class="meta-divider">|</span> <span class="article-date">${date}</span>` : ''} <span class="meta-divider">|</span> <span class="article-reading-time">${readMins} min read</span></p>
    ${hasCover ? `<div id="article-hero-img">
      <figure>
        <img src="${escapeHtml(cappedSrc(coverSrc))}" alt="${escapeHtml(data.title)}" fetchpriority="high" />
        ${data.image_caption || data.image_credit ? `<figcaption>${escapeHtml(data.image_caption)}${data.image_credit ? `<span class="photo-credit">${escapeHtml(data.image_credit)}</span>` : ''}</figcaption>` : ''}
      </figure>
    </div>` : ''}
    <div id="article-body" data-section="${escapeHtml(section)}">
      ${sanitizeHtml(marked.parse(data.body || ''))}
    </div>
    ${articleExtras(data, section, slug)}`;

    const body = document.getElementById('article-body');
    body.classList.toggle('has-dropcap', hasDropCap(body));
    runAllowedScripts(el);
    enhanceArticle(el);
  } catch {
    el.innerHTML = '<p role="status">This story is temporarily unavailable. Please try again shortly.</p>';
  } finally {
    fillMoreFromSection();
  }
}

// Article bodies can contain Flourish embed snippets with <script> tags.
// Browsers never execute <script> tags inserted via innerHTML, so only the
// exact Flourish embed loader is re-created after sanitizeHtml() runs.
function runAllowedScripts(el) {
  el.querySelectorAll('script').forEach(oldScript => {
    const rawSrc = oldScript.getAttribute('src') || '';
    if (isAllowedFlourishScript(rawSrc) && oldScript.textContent.trim() === '') {
      const newScript = document.createElement('script');
      newScript.src = ALLOWED_FLOURISH_SCRIPT;
      newScript.async = true;
      oldScript.replaceWith(newScript);
    } else {
      oldScript.remove();
    }
  });
}
// ── RENDER OBITUARY PAGE ──
async function renderObituaryPage() {
  const container = document.getElementById('obituary-tributes');
  if (!container) return;

  const articles = await loadSection('memorial');
  const emptyState = document.getElementById('obituary-empty');

  if (!articles) {
    if (emptyState) {
      const msg = emptyState.querySelector('p');
      if (msg) msg.textContent = 'Tributes are temporarily unavailable. Please try again shortly.';
      emptyState.hidden = false;
    }
    return;
  }

  if (!articles.length) {
    if (emptyState) emptyState.hidden = false;
    return;
  }

  if (emptyState) emptyState.hidden = true;

  container.innerHTML = articles.map(a => {
    const imgSrc = safeUrl(a.image);
    const parsedDate = new Date(a.date);
    const dateLabel = Number.isFinite(parsedDate.getTime())
      ? parsedDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })
      : '';
    return `
    <div class="tribute-card">
      ${imgSrc
        ? `<img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(a.title)}" class="tribute-img" loading="lazy" decoding="async" />`
        : ''
      }
      <div class="tribute-text">
        <span class="tribute-tag">Tribute</span>
        <a href="${escapeHtml(safeUrl(`/memorial/${encodeURIComponent(a.slug)}`))}">
          <h3 class="tribute-headline">${escapeHtml(a.title)}</h3>
        </a>
        <p class="tribute-excerpt">${escapeHtml(a.summary)}</p>
        <p class="tribute-meta">${escapeHtml(a.author)}${dateLabel ? ` <span class="meta-divider">|</span> ${dateLabel}` : ''}</p>
      </div>
    </div>`;
  }).join('');
}

// ── INIT ──
document.addEventListener('DOMContentLoaded', () => {
  setDate();
  initNav();
  initTicker();
  initFooterAccordions();

  // Server-rendered photos (functions/) may have loaded, or failed, before
  // the listeners above existed. (Lazy images load after this runs.)
  document.querySelectorAll('img:not([loading="lazy"])').forEach(image => {
    if (!image.complete) return;
    if (!image.naturalWidth) dropBrokenImage(image);
    else if (image.matches(LEAD_IMAGES)) markPortraitLead(image);
  });

  // functions/index.js renders the homepage on the server (and sets
  // data-ssr on #hero); this only runs when that render was unavailable.
  if (document.querySelector('#hero:not([data-ssr])')) {
    (async () => {
      // "Hidden" (CMS Homepage Priority) keeps a story off the homepage; it
      // still appears on its section page, in search and in Latest.
      const lists = (await Promise.all(EDITORIAL_SECTIONS.map(name => fetchArticles(name, { list: true }))))
        .map(list => list.filter(a => a.homepage_priority !== 'Hidden')
          .map(a => ({ ...a, title: smartQuotes(a.homepage_title || a.title) })));
      const sections = new Map(EDITORIAL_SECTIONS.map((name, index) => [name, lists[index]]));
      renderOpinionSidebar(sections.get('opinion'));
      renderTopStories(lists.flat());
      renderLargeStrip(sections.get('news'), 'news-strip');
      renderSmallStrip(sections.get('sports'), 'sports-strip');
      renderSmallStrip(sections.get('features'), 'features-strip');
      renderSmallStrip(sections.get('arts-culture'), 'arts-strip');
      renderSmallStrip(sections.get('off-campus'), 'off-campus-strip');
    })();
  }
  if (document.getElementById('obituary-tributes')) {
    renderObituaryPage();
  }
  if (document.getElementById('section-main')) {
    renderSectionPage();
  }

  if (document.getElementById('article-container')) {
    renderArticlePage();
  }

  if (document.getElementById('search-results')) {
    renderSearchPage();
  }

  if (document.getElementById('filter-results')) {
    renderFilterPage();
  }
});