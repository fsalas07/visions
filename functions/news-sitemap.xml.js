// Google News sitemap at /news-sitemap.xml: editorial stories published in
// the last 48 hours.
import { SITE_URL, SITE_NAME, escapeXml, articleUrl } from './_lib/site.js';
import { fetchSectionList } from './_lib/api.js';
import { EDITORIAL_SECTIONS } from './_lib/render.js';

const WINDOW_MS = 48 * 3600 * 1000;
const MAX_ITEMS = 1000;

export async function onRequestGet({ waitUntil, env }) {
  const cache = caches.default;
  const cacheKey = new Request(`${SITE_URL}/news-sitemap.xml`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const lists = await Promise.all(EDITORIAL_SECTIONS.map(section => fetchSectionList(section, waitUntil, env)));
  const now = Date.now();
  const recent = lists.flatMap(list => list || [])
    .map(a => ({ ...a, time: Date.parse(a.date) }))
    .filter(a => !isNaN(a.time) && (now - a.time) <= WINDOW_MS && a.time <= now)
    .sort((a, b) => b.time - a.time)
    .slice(0, MAX_ITEMS);

  const urls = recent.map(a => `  <url>
    <loc>${escapeXml(articleUrl(a.section, a.slug))}</loc>
    <news:news>
      <news:publication>
        <news:name>${escapeXml(SITE_NAME)}</news:name>
        <news:language>en</news:language>
      </news:publication>
      <news:publication_date>${new Date(a.time).toISOString()}</news:publication_date>
      <news:title>${escapeXml(a.title)}</news:title>
    </news:news>
  </url>`);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${urls.join('\n')}
</urlset>
`;
  const response = new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=900'
    }
  });
  if (lists.every(Boolean)) waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export const onRequestHead = onRequestGet;
