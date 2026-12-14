// Shared by the Pages Functions in this directory.
export const SITE_URL = 'https://thepanthervision.com';
export const SITE_NAME = 'The Panther Vision';
export const API_URL = 'https://visions-api.fabiansalas1233.workers.dev/';

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// Pages serves /pages/article.html at /pages/article (it 308-redirects the
// .html form), so this is the URL search engines should index.
export function articleUrl(section, slug) {
  return `${SITE_URL}/pages/article?section=${encodeURIComponent(section)}&slug=${encodeURIComponent(slug)}`;
}

export function absoluteUrl(path) {
  return /^https?:\/\//.test(path) ? path : SITE_URL + path;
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
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "frame-ancestors 'self'",
  'Content-Security-Policy-Report-Only': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net https://public.flourish.studio https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self' https://pccc.edu https://visions-api.fabiansalas1233.workers.dev https://cloudflareinsights.com; frame-src https://www.canva.com https://flo.uri.sh https://www.youtube.com https://www.youtube-nocookie.com; base-uri 'self'; form-action 'self'"
};
