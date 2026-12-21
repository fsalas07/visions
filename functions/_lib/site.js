// Shared by the Pages Functions in this directory.
export const SITE_URL = 'https://thepanthervision.com';
export const SITE_NAME = 'The Panther Vision';
export const API_URL = 'https://visions-api.fabiansalas1233.workers.dev/';
export const SSR_CACHE_CONTROL = 'public, max-age=0, s-maxage=300, stale-while-revalidate=600';

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

export function escapeXml(s) {
  return escapeHtml(String(s ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''));
}

export function cdataSafe(s) {
  return String(s ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replaceAll(']]>', ']]]]><![CDATA[>');
}

export function decodedLocalPath(raw) {
  let path=raw.split(/[?#]/)[0];
  for(let pass=0;pass<=3;pass++){
    if(path.startsWith('//') || /[\x00-\x1f\x7f\\?#]/.test(path) || /(^|\/)\.\.(\/|$)/.test(path)) return null;
    if(!path.includes('%'))return path;
    try { path=decodeURIComponent(path); } catch { return null; }
  }
  return null;
}

export function hasTraversalOrBackslash(path) {
  return path.includes('\\') || decodedLocalPath(path) === null;
}

// Validates href/src values from CMS/API data. Allows single-slash relative
// paths (no //, no .., no \), https:, and optionally http:, mailto:, or #hash.
export function safeUrl(raw, { allowHttp = false, allowMailto = false, allowHash = false } = {}) {
  const val = String(raw ?? '').trim();
  if (!val || /[\u0000-\u001f\u007f]/.test(val)) return '';
  if (allowHash && val.startsWith('#')) return val;
  if (val.startsWith('/')) {
    if (val.startsWith('//') || hasTraversalOrBackslash(val)) return '';
    return val;
  }
  try {
    const u = new URL(val);
    if (u.username || u.password) return '';
    if (u.protocol === 'https:') return u.href;
    if (allowHttp && u.protocol === 'http:') return u.href;
    if (allowMailto && u.protocol === 'mailto:') return u.href;
    return '';
  } catch {
    return '';
  }
}

// Public story permalinks use the section and the original file slug.
export function articleUrl(section, slug) {
  return `${SITE_URL}/${encodeURIComponent(section)}/${encodeURIComponent(slug)}`;
}

export function absoluteUrl(path) {
  const val = String(path ?? '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) return safeUrl(val, { allowHttp: true });
  if (!val.startsWith('/') || val.startsWith('//') || hasTraversalOrBackslash(val)) return '';
  return SITE_URL + val;
}

export function uncachedPage(page) {
  const response = new Response(page.body, page);
  response.headers.set('Cache-Control', 'no-store');
  return withSecurityHeaders(response);
}

export function withSecurityHeaders(response) {
  Object.entries(SECURITY_HEADERS).forEach(([k, v]) => response.headers.set(k, v));
  return response;
}

// The static page a Function rewrites. Conditional headers are dropped so the
// asset comes back as a full 200, never a 304 whose cached copy would be the
// browser's old render.
export function fetchStaticPage(request, next) {
  const headers = new Headers(request.headers);
  headers.delete('If-None-Match');
  headers.delete('If-Modified-Since');
  return next(new Request(request.url, { headers }));
}

// Same values as _headers (Pages applies that file only to static files).
export const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=2592000',
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "frame-ancestors 'self'",
  'Content-Security-Policy-Report-Only': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net https://public.flourish.studio https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self' https://pccc.edu https://visions-api.fabiansalas1233.workers.dev https://cloudflareinsights.com; frame-src https://www.canva.com https://flo.uri.sh https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'"
};
