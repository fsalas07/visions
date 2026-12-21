// Cloudflare Pages builds this copy from the same commit as the site.
// No access token, network, or third-party dependencies needed.
import { marked } from '../../functions/_lib/marked.esm.js';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArticleFile, byDateDesc, SECTIONS } from '../../workers/visions-api/worker.js';

export const ALLOWED_PRIORITIES = new Set(['Lead', 'Secondary', 'Normal', 'Hidden']);
const FLOURISH_SCRIPT_SRC = 'https://public.flourish.studio/resources/embed.js';
const ALLOWED_IFRAME_HOSTS = new Set([
  'www.canva.com', 'flo.uri.sh', 'www.youtube.com', 'www.youtube-nocookie.com'
]);
const FORBIDDEN_TAGS = new Set([
  'script', 'svg', 'math', 'object', 'embed', 'form', 'input', 'button',
  'textarea', 'select', 'style', 'link', 'meta', 'base', 'applet',
  'frame', 'frameset', 'noscript', 'template'
]);
const FORBIDDEN_ATTRS = new Set(['style', 'srcdoc', 'formaction', 'xlink:href', 'action']);
const URL_ATTRS = new Set(['href', 'src', 'poster', 'cite', 'data']);
const NAMED_ENTITIES = {
  tab: '\t', newline: '\n', colon: ':', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"
};

export function escapeWorkflowCommand(value, isProperty = false) {
  let out = String(value ?? '').replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  if (isProperty) out = out.replace(/:/g, '%3A').replace(/,/g, '%2C');
  return out;
}

function decodeHtmlEntities(raw) {
  return String(raw ?? '').replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);?/gi, (match, ent) => {
    if (ent[0] === '#') {
      const code = ent[1].toLowerCase() === 'x' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return NAMED_ENTITIES[ent.toLowerCase()] ?? match;
  });
}

function hasDangerousScheme(raw) {
  const cleaned = decodeHtmlEntities(raw).replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  return /^(?:javascript|vbscript|data):/.test(cleaned);
}

function parseAttributes(attrText) {
  const attrs = [];
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrText))) {
    attrs.push({ name: m[1].toLowerCase(), value: m[2] ?? m[3] ?? m[4] ?? '' });
  }
  return attrs;
}

export function validateStoryHtml(html, context = 'story') {
  const text = String(html ?? '');
  if (/<h1\b/i.test(text)) throw Error(`Use H2 or lower in ${context} because the story title is H1`);

  // Validate <script> blocks strictly before inspecting remaining tags.
  let remaining = '';
  let cursor = 0;
  const scriptRe = /<script\b([^>]*)>/gi;
  let sm;
  while ((sm = scriptRe.exec(text))) {
    const start = sm.index;
    const openEnd = start + sm[0].length;
    const attrs = parseAttributes(sm[1]);
    const closeRe = /<\/script\s*>/gi;
    closeRe.lastIndex = openEnd;
    const cm = closeRe.exec(text);
    if (!cm) throw Error(`Unclosed <script> tag in ${context}`);
    const body = text.slice(openEnd, cm.index);
    const srcAttrs = attrs.filter(a => a.name === 'src');
    if (attrs.length !== 1 || srcAttrs.length !== 1 || decodeHtmlEntities(srcAttrs[0].value).trim() !== FLOURISH_SCRIPT_SRC || body.trim()) {
      throw Error(`Disallowed <script> tag in ${context}`);
    }
    remaining += text.slice(cursor, start);
    cursor = cm.index + cm[0].length;
    scriptRe.lastIndex = cursor;
  }
  remaining += text.slice(cursor);
  if (/<\/script\b/i.test(remaining)) throw Error(`Unexpected </script> tag in ${context}`);

  const tagRe = /<([a-zA-Z][a-zA-Z0-9:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  let tm;
  while ((tm = tagRe.exec(remaining))) {
    const tag = tm[1].toLowerCase();
    if (FORBIDDEN_TAGS.has(tag)) throw Error(`Disallowed <${tag}> tag in ${context}`);
    const attrs = parseAttributes(tm[2]);
    const seen = new Set();
    for (const { name, value } of attrs) {
      if (name.startsWith('on') || FORBIDDEN_ATTRS.has(name)) {
        throw Error(`Disallowed attribute "${name}" on <${tag}> in ${context}`);
      }
      if ((name === 'href' || name === 'src') && seen.has(name)) {
        throw Error(`Duplicate "${name}" attribute on <${tag}> in ${context}`);
      }
      seen.add(name);
      if (URL_ATTRS.has(name) && hasDangerousScheme(value)) {
        throw Error(`Disallowed URL scheme in ${name} on <${tag}> in ${context}`);
      }
    }
    if (tag === 'iframe') {
      const src = attrs.find(a => a.name === 'src')?.value;
      if (!src) throw Error(`Missing src on <iframe> in ${context}`);
      let parsed;
      try { parsed = new URL(decodeHtmlEntities(src).trim()); } catch { throw Error(`Invalid <iframe> src in ${context}`); }
      if (parsed.protocol !== 'https:' || !ALLOWED_IFRAME_HOSTS.has(parsed.hostname)) {
        throw Error(`Disallowed <iframe> host "${parsed.hostname}" in ${context}`);
      }
    }
  }
  // Catch malformed unclosed active tags missing a trailing ">".
  const stripped = remaining.replace(tagRe, '');
  if (/<(?:script|iframe|svg|math|object|embed|form|style|link|meta|base)\b/i.test(stripped)) {
    throw Error(`Malformed HTML tag in ${context}`);
  }
}

function buildOutputs() {
  const outputs = new Map();
  outputs.set('marked.esm.js', readFileSync('functions/_lib/marked.esm.js'));
  const warnings = [];
  let count = 0;
  for (const section of SECTIONS) {
    const dir = `_articles/${section}`;
    const stories = readdirSync(dir).filter(file => file.endsWith('.md')).map(file => {
      const text = readFileSync(`${dir}/${file}`, 'utf8');
      const story = parseArticleFile(text, section, file.slice(0, -3));
      if (!story?.title || !/^\d{4}-\d{2}-\d{2}/.test(story.date) || !Number.isFinite(Date.parse(story.date))) {
        throw Error(`Check title and date in ${dir}/${file}`);
      }
      if (!ALLOWED_PRIORITIES.has(story.homepage_priority)) {
        throw Error(`Check homepage_priority "${story.homepage_priority}" in ${dir}/${file}`);
      }
      validateStoryHtml(marked.parse(story.body), `${dir}/${file}`);
      // Flag likely import damage for editorial review. Poetry can intentionally break mid-sentence.
      if (/\w(?: of| the| to| and| with| through| at| like| for| in)\s*\n\s*\n[a-z]/m.test(story.body)) {
        warnings.push(`::warning file=${escapeWorkflowCommand(`${dir}/${file}`, true)}::${escapeWorkflowCommand('Check for a paragraph break in the middle of a sentence.')}`);
      }
      return story;
    }).sort((a, b) => byDateDesc(a, b) || a.slug.localeCompare(b.slug));
    if (section === 'news') {
      const ticker = stories.slice(0, 10).map(({ title, ticker_title, date, slug, tags, homepage_priority }) =>
        ({ title, ticker_title, date, slug, tags, homepage_priority }));
      outputs.set('ticker.json', Buffer.from(JSON.stringify(ticker)));
    }
    count += stories.length;
    outputs.set(`${section}.json`, Buffer.from(JSON.stringify(stories)));
    outputs.set(`${section}-list.json`, Buffer.from(JSON.stringify(stories.map(({ body, ...fields }) => fields))));
  }
  if (!count) throw Error('No stories found');
  return { outputs, warnings, count };
}

function main() {
  const out = 'published';
  const checkOnly = process.argv.includes('--check');
  const { outputs, warnings, count } = buildOutputs();
  for (const w of warnings) console.warn(w);

  if (checkOnly) {
    if (!existsSync(out)) throw Error('published/ directory is missing');
    const diffs = [];
    for (const [name, expected] of outputs) {
      const path = `${out}/${name}`;
      if (!existsSync(path)) diffs.push(`missing ${name}`);
      else if (!readFileSync(path).equals(expected)) diffs.push(`drifted ${name}`);
    }
    for (const name of readdirSync(out)) {
      if (name.endsWith('.json') && !outputs.has(name)) diffs.push(`stale ${name}`);
    }
    if (diffs.length) throw Error(`published/ drift detected: ${diffs.join(', ')}`);
    console.log(`Checked ${count} stories in ${SECTIONS.size} sections (no drift)`);
    return;
  }

  mkdirSync(out, { recursive: true });
  for (const [name, buf] of outputs) writeFileSync(`${out}/${name}`, buf);
  for (const name of readdirSync(out)) {
    if (name.endsWith('.json') && !outputs.has(name)) unlinkSync(`${out}/${name}`);
  }
  console.log(`Built ${count} stories in ${SECTIONS.size} sections`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
