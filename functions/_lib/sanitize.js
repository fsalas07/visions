// Zero-dependency allowlist HTML sanitizer for article bodies produced by
// marked.parse(). Works identically in Cloudflare Workers and Node.js.
import { escapeHtml, safeUrl } from './site.js';

const NAMED_ENTITIES = Object.assign(Object.create(null), {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  colon: ':',
  tab: '\t',
  newline: '\n',
  sol: '/',
  bsol: '\\'
});

function decodeEntities(str) {
  return String(str ?? '').replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);?/gi, (m, ent) => {
    if (ent[0] === '#') {
      const isHex = ent[1] === 'x' || ent[1] === 'X';
      const code = parseInt(ent.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
      return String.fromCodePoint(code);
    }
    const lower = ent.toLowerCase();
    return lower in NAMED_ENTITIES ? NAMED_ENTITIES[lower] : m;
  });
}

function escapeText(str) {
  // marked already escapes literal HTML characters in prose; only neutralize
  // stray angle brackets that were not part of an allowed tag.
  return str.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'col']);

// Container tags whose entire contents must be dropped unless explicitly
// allowlisted (script, iframe).
const DROP_WITH_CONTENT_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'applet', 'svg', 'math',
  'noscript', 'template', 'textarea', 'title', 'xmp', 'noembed', 'noframes'
]);

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'h2', 'h3', 'h4', 'h5', 'h6',
  'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's',
  'del', 'ins', 'mark', 'small', 'sub', 'sup', 'abbr', 'cite', 'q',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'figure', 'figcaption', 'div', 'span', 'a', 'img'
]);

const ALLOWED_SCRIPT_URL = 'https://public.flourish.studio/resources/embed.js';
const ALLOWED_IFRAME_HOSTS = new Set([
  'www.canva.com',
  'flo.uri.sh',
  'www.youtube.com',
  'www.youtube-nocookie.com'
]);

const SAFE_CLASS_RE = /^[A-Za-z0-9_ -]+$/;
const SAFE_FLOURISH_DATA_SRC_RE = /^(?:visualisation|story)\/[A-Za-z0-9_-]+$/;
const SAFE_DIMENSION_RE = /^\d{1,4}(?:%)?$/;
const SAFE_INT_RE = /^-?\d{1,6}$/;
const SAFE_ALIGN_VALUES = new Set(['left', 'center', 'right', 'justify']);
const SAFE_SCOPE_VALUES = new Set(['row', 'col', 'rowgroup', 'colgroup']);
const SAFE_LOADING_VALUES = new Set(['lazy', 'eager']);
const SAFE_DECODING_VALUES = new Set(['async', 'sync', 'auto']);
const SAFE_REFERRER_VALUES = new Set(['strict-origin-when-cross-origin', 'no-referrer', 'origin']);
const SAFE_OL_TYPES = new Set(['1', 'a', 'A', 'i', 'I']);

function isAllowedScriptSrc(raw) {
  const cleaned = decodeEntities(raw).trim();
  if (!cleaned || /[\u0000-\u0020\u007f]/.test(cleaned)) return false;
  try {
    const u = new URL(cleaned);
    return u.origin === 'https://public.flourish.studio'
      && u.pathname === '/resources/embed.js'
      && !u.search
      && !u.hash
      && !u.username
      && !u.password;
  } catch {
    return false;
  }
}

function isAllowedIframeSrc(raw) {
  const cleaned = decodeEntities(raw).trim();
  if (!cleaned || /[\u0000-\u0020\u007f]/.test(cleaned)) return '';
  try {
    const u = new URL(cleaned);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    if (!ALLOWED_IFRAME_HOSTS.has(u.hostname.toLowerCase())) return '';
    return u.href;
  } catch {
    return '';
  }
}

// Reads attributes starting right after the tag name up to `>` (or EOF).
function parseAttributes(html, start) {
  const attrs = Object.create(null);
  let i = start;
  const len = html.length;
  let selfClosing = false;

  while (i < len) {
    while (i < len && /[\s]/.test(html[i])) i++;
    if (i >= len) return { attrs, end: len, selfClosing, closed: false };
    if (html[i] === '>') return { attrs, end: i + 1, selfClosing, closed: true };
    if (html[i] === '/') {
      i++;
      while (i < len && /[\s]/.test(html[i])) i++;
      if (html[i] === '>') return { attrs, end: i + 1, selfClosing: true, closed: true };
      continue;
    }

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(html[i])) i++;
    const rawName = html.slice(nameStart, i).toLowerCase();
    while (i < len && /[\s]/.test(html[i])) i++;

    let value = '';
    if (html[i] === '=') {
      i++;
      while (i < len && /[\s]/.test(html[i])) i++;
      if (html[i] === '"' || html[i] === "'") {
        const quote = html[i++];
        const valStart = i;
        while (i < len && html[i] !== quote) i++;
        value = html.slice(valStart, i);
        if (html[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(html[i])) i++;
        value = html.slice(valStart, i);
      }
    }

    if (rawName && !(rawName in attrs)) attrs[rawName] = value;
  }
  return { attrs, end: len, selfClosing, closed: false };
}

// Finds the closing </tagName> starting at `from`. Returns { bodyEnd, next }
// or null if unclosed.
function findClosingTag(html, tagName, from) {
  const re = new RegExp(`</${tagName}\\s*>`, 'gi');
  re.lastIndex = from;
  const match = re.exec(html);
  if (!match) return null;
  return { bodyEnd: match.index, next: re.lastIndex };
}

function renderAllowedIframe(attrs) {
  if (!('src' in attrs)) return '';
  const src = isAllowedIframeSrc(attrs.src);
  if (!src) return '';
  const out = [`src="${escapeHtml(src)}"`];
  if ('title' in attrs) out.push(`title="${escapeHtml(decodeEntities(attrs.title))}"`);
  if ('width' in attrs && SAFE_DIMENSION_RE.test(attrs.width.trim())) {
    out.push(`width="${attrs.width.trim()}"`);
  }
  if ('height' in attrs && SAFE_DIMENSION_RE.test(attrs.height.trim())) {
    out.push(`height="${attrs.height.trim()}"`);
  }
  if ('class' in attrs && SAFE_CLASS_RE.test(attrs.class.trim())) {
    out.push(`class="${escapeHtml(attrs.class.trim())}"`);
  }
  if ('allow' in attrs) {
    const tokens = decodeEntities(attrs.allow)
      .split(';')
      .map(s => s.trim().toLowerCase())
      .filter(s => ['accelerometer', 'autoplay', 'clipboard-write', 'encrypted-media', 'fullscreen', 'gyroscope', 'picture-in-picture', 'web-share'].includes(s));
    if (tokens.length) out.push(`allow="${tokens.join('; ')}"`);
  }
  if ('allowfullscreen' in attrs) out.push('allowfullscreen');
  if ('loading' in attrs && SAFE_LOADING_VALUES.has(attrs.loading.trim().toLowerCase())) {
    out.push(`loading="${attrs.loading.trim().toLowerCase()}"`);
  } else {
    out.push('loading="lazy"');
  }
  if ('frameborder' in attrs && (attrs.frameborder === '0' || attrs.frameborder === '1')) {
    out.push(`frameborder="${attrs.frameborder}"`);
  }
  const refPolicy = ('referrerpolicy' in attrs && SAFE_REFERRER_VALUES.has(attrs.referrerpolicy.trim().toLowerCase()))
    ? attrs.referrerpolicy.trim().toLowerCase()
    : 'strict-origin-when-cross-origin';
  out.push(`referrerpolicy="${refPolicy}"`);
  return `<iframe ${out.join(' ')}></iframe>`;
}

function sanitizeAttributes(tag, attrs) {
  const out = [];
  const classVal = 'class' in attrs ? decodeEntities(attrs.class).trim() : '';
  const safeClass = classVal && SAFE_CLASS_RE.test(classVal) ? classVal : '';

  if (tag === 'a') {
    if ('href' in attrs) {
      const href = safeUrl(decodeEntities(attrs.href), { allowHttp: true, allowMailto: true, allowHash: true });
      if (href) out.push(`href="${escapeHtml(href)}"`);
    }
    if ('title' in attrs) out.push(`title="${escapeHtml(decodeEntities(attrs.title))}"`);
    const target = 'target' in attrs ? attrs.target.trim().toLowerCase() : '';
    if (target === '_blank') {
      out.push('target="_blank"', 'rel="noopener noreferrer"');
    } else if ('rel' in attrs) {
      const rel = decodeEntities(attrs.rel).toLowerCase().split(/\s+/)
        .filter(r => ['noopener', 'noreferrer', 'nofollow', 'ugc', 'sponsored'].includes(r));
      if (rel.length) out.push(`rel="${rel.join(' ')}"`);
    }
  } else if (tag === 'img') {
    if (!('src' in attrs)) return null;
    const src = safeUrl(decodeEntities(attrs.src));
    if (!src) return null;
    out.push(`src="${escapeHtml(src)}"`);
    if ('alt' in attrs) out.push(`alt="${escapeHtml(decodeEntities(attrs.alt))}"`);
    if ('title' in attrs) out.push(`title="${escapeHtml(decodeEntities(attrs.title))}"`);
    if ('width' in attrs && /^\d{1,4}$/.test(attrs.width.trim())) out.push(`width="${attrs.width.trim()}"`);
    if ('height' in attrs && /^\d{1,4}$/.test(attrs.height.trim())) out.push(`height="${attrs.height.trim()}"`);
    if ('loading' in attrs && SAFE_LOADING_VALUES.has(attrs.loading.trim().toLowerCase())) {
      out.push(`loading="${attrs.loading.trim().toLowerCase()}"`);
    }
    if ('decoding' in attrs && SAFE_DECODING_VALUES.has(attrs.decoding.trim().toLowerCase())) {
      out.push(`decoding="${attrs.decoding.trim().toLowerCase()}"`);
    }
  } else if (tag === 'div') {
    if (safeClass) out.push(`class="${escapeHtml(safeClass)}"`);
    if ('data-src' in attrs && safeClass.split(/\s+/).includes('flourish-embed')) {
      const dataSrc = decodeEntities(attrs['data-src']).trim();
      if (SAFE_FLOURISH_DATA_SRC_RE.test(dataSrc)) out.push(`data-src="${escapeHtml(dataSrc)}"`);
    }
  } else if (tag === 'code' || tag === 'pre' || tag === 'span' || tag === 'figure' || tag === 'figcaption' || tag === 'p') {
    if (safeClass) out.push(`class="${escapeHtml(safeClass)}"`);
  } else if (tag === 'ol') {
    if ('start' in attrs && SAFE_INT_RE.test(attrs.start.trim())) out.push(`start="${attrs.start.trim()}"`);
    if ('type' in attrs && SAFE_OL_TYPES.has(attrs.type.trim())) out.push(`type="${attrs.type.trim()}"`);
    if ('reversed' in attrs) out.push('reversed');
  } else if (tag === 'li') {
    if ('value' in attrs && SAFE_INT_RE.test(attrs.value.trim())) out.push(`value="${attrs.value.trim()}"`);
  } else if (tag === 'th' || tag === 'td') {
    if ('colspan' in attrs && /^\d{1,3}$/.test(attrs.colspan.trim())) out.push(`colspan="${attrs.colspan.trim()}"`);
    if ('rowspan' in attrs && /^\d{1,3}$/.test(attrs.rowspan.trim())) out.push(`rowspan="${attrs.rowspan.trim()}"`);
    if (tag === 'th' && 'scope' in attrs && SAFE_SCOPE_VALUES.has(attrs.scope.trim().toLowerCase())) {
      out.push(`scope="${attrs.scope.trim().toLowerCase()}"`);
    }
    if ('align' in attrs && SAFE_ALIGN_VALUES.has(attrs.align.trim().toLowerCase())) {
      out.push(`align="${attrs.align.trim().toLowerCase()}"`);
    }
  } else if (tag === 'col' || tag === 'colgroup') {
    if ('span' in attrs && /^\d{1,3}$/.test(attrs.span.trim())) out.push(`span="${attrs.span.trim()}"`);
  } else if (tag === 'blockquote') {
    if ('cite' in attrs) {
      const cite = safeUrl(decodeEntities(attrs.cite), { allowHttp: true });
      if (cite) out.push(`cite="${escapeHtml(cite)}"`);
    }
  }

  // Global safe metadata attributes on allowed editorial elements.
  if (tag !== 'img' && 'title' in attrs && tag !== 'a') {
    out.push(`title="${escapeHtml(decodeEntities(attrs.title))}"`);
  }
  if ('dir' in attrs) {
    const dir = attrs.dir.trim().toLowerCase();
    if (dir === 'ltr' || dir === 'rtl' || dir === 'auto') out.push(`dir="${dir}"`);
  }
  if ('lang' in attrs && /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(attrs.lang.trim())) {
    out.push(`lang="${attrs.lang.trim()}"`);
  }

  return out;
}

export function sanitizeArticleHtml(input) {
  const html = String(input ?? '');
  const len = html.length;
  const openStack = [];
  let result = '';
  let i = 0;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      result += escapeText(html.slice(i));
      break;
    }
    if (lt > i) result += escapeText(html.slice(i, lt));

    // HTML comments
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    // Declarations / processing instructions / CDATA
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Closing tag
    if (html[lt + 1] === '/') {
      const m = html.slice(lt + 2).match(/^([A-Za-z][A-Za-z0-9-]*)\s*>/);
      if (!m) {
        result += '&lt;';
        i = lt + 1;
        continue;
      }
      const tag = m[1].toLowerCase();
      i = lt + 2 + m[0].length;
      if (ALLOWED_TAGS.has(tag) && !VOID_TAGS.has(tag)) {
        const idx = openStack.lastIndexOf(tag);
        if (idx !== -1) {
          while (openStack.length > idx) result += `</${openStack.pop()}>`;
        }
      }
      continue;
    }

    // Opening tag
    const nameMatch = html.slice(lt + 1).match(/^([A-Za-z][A-Za-z0-9-]*)/);
    if (!nameMatch) {
      result += '&lt;';
      i = lt + 1;
      continue;
    }

    const tag = nameMatch[1].toLowerCase();
    const afterName = lt + 1 + nameMatch[1].length;
    const nextChar = html[afterName];
    if (nextChar !== undefined && !/[\s/>]/.test(nextChar)) {
      result += '&lt;';
      i = lt + 1;
      continue;
    }

    const { attrs, end, selfClosing, closed } = parseAttributes(html, afterName);
    if (!closed) {
      // Unclosed tag (e.g. truncated <script ... or <img onerror=...) — drop rest.
      i = len;
      continue;
    }
    i = end;

    if (DROP_WITH_CONTENT_TAGS.has(tag)) {
      if (selfClosing) continue;
      const closing = findClosingTag(html, tag, i);
      if (!closing) {
        i = len;
        continue;
      }
      const inner = html.slice(i, closing.bodyEnd);
      i = closing.next;

      if (tag === 'script') {
        if ('src' in attrs && isAllowedScriptSrc(attrs.src) && inner.trim() === '') {
          result += `<script src="${ALLOWED_SCRIPT_URL}" async></script>`;
        }
      } else if (tag === 'iframe') {
        result += renderAllowedIframe(attrs);
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) continue;

    const cleanAttrs = sanitizeAttributes(tag, attrs);
    if (cleanAttrs === null) continue;
    const attrStr = cleanAttrs.length ? ` ${cleanAttrs.join(' ')}` : '';
    result += `<${tag}${attrStr}>`;
    if (!VOID_TAGS.has(tag)) openStack.push(tag);
  }

  while (openStack.length) result += `</${openStack.pop()}>`;
  return result;
}
