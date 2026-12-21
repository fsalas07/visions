// Per-section RSS 2.0 feeds at /rss/<section>.xml.
import { SITE_URL, SITE_NAME, escapeXml, safeUrl, absoluteUrl, articleUrl } from '../_lib/site.js';
import { fetchSectionList } from '../_lib/api.js';
import { EDITORIAL_SECTIONS } from '../_lib/render.js';

export async function onRequestGet({ params, waitUntil, env }) {
  const section = params.section;
  if (!EDITORIAL_SECTIONS.includes(section)) {
    return new Response('Not found', {
      status: 404,
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    });
  }

  const cache = caches.default;
  const cacheKey = new Request(`${SITE_URL}/rss/${encodeURIComponent(section)}.xml`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const list = await fetchSectionList(section, waitUntil, env);
  const articles = (list || [])
    .map(a => ({ ...a, time: Date.parse(a.date) }))
    .filter(a => !isNaN(a.time))
    .sort((a, b) => b.time - a.time)
    .slice(0, 30);

  const items = articles.map(a => {
    const link = escapeXml(articleUrl(a.section, a.slug));
    const safeImg = safeUrl(a.image);
    const absImg = safeImg ? absoluteUrl(safeImg) : '';
    const media = absImg ? `\n      <media:content url="${escapeXml(absImg)}" medium="image" />` : '';
    return `    <item>
      <title>${escapeXml(a.title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${new Date(a.time).toUTCString()}</pubDate>
      <dc:creator>${escapeXml(a.author)}</dc:creator>
      <category>${escapeXml(a.section)}</category>
      <description>${escapeXml(a.summary)}</description>${media}
    </item>`;
  });

  const label = section.replaceAll('-', ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>${escapeXml(`${SITE_NAME} — ${label}`)}</title>
    <link>${SITE_URL}/pages/${encodeURIComponent(section)}</link>
    <description>${escapeXml(`${label} coverage from ${SITE_NAME}, the student-run newspaper of Passaic County Community College.`)}</description>
    <language>en-us</language>
    <atom:link href="${SITE_URL}/rss/${encodeURIComponent(section)}.xml" rel="self" type="application/rss+xml" />
${items.join('\n')}
  </channel>
</rss>
`;
  const response = new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=900'
    }
  });
  if (list) waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export const onRequestHead = onRequestGet;
