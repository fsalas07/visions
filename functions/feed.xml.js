// RSS feed at /feed.xml: the 30 newest stories across every section except
// the memorial pages (which stay off the homepage too).
import { SITE_URL, SITE_NAME, escapeXml, articleUrl } from './_lib/site.js';
import { fetchSectionList } from './_lib/api.js';

const SECTIONS = [
  'news', 'sports', 'opinion', 'features', 'multimedia', 'data',
  'arts-culture', 'off-campus', 'campus-announcements'
];

// The finished XML is kept in the edge cache for its max-age, keyed on the
// canonical URL so query strings can't bypass it. A build with a section
// missing (API error) is served but not cached.
export async function onRequestGet({ waitUntil, env }) {
  const cache = caches.default;
  const cacheKey = new Request(`${SITE_URL}/feed.xml`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  const lists = await Promise.all(SECTIONS.map(section => fetchSectionList(section, waitUntil, env)));
  const articles = lists.flatMap(list => list || [])
    .map(a => ({ ...a, time: Date.parse(a.date) }))
    .filter(a => !isNaN(a.time))
    .sort((a, b) => b.time - a.time)
    .slice(0, 30);

  const items = articles.map(a => {
    const link = escapeXml(articleUrl(a.section, a.slug));
    return `    <item>
      <title>${escapeXml(a.title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${new Date(a.time).toUTCString()}</pubDate>
      <dc:creator>${escapeXml(a.author)}</dc:creator>
      <category>${escapeXml(a.section)}</category>
      <description>${escapeXml(a.summary)}</description>
    </item>`;
  });

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${SITE_NAME}</title>
    <link>${SITE_URL}/</link>
    <description>The student-run newspaper of Passaic County Community College.</description>
    <language>en-us</language>
    <atom:link href="${SITE_URL}/feed.xml" rel="self" type="application/rss+xml" />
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
  if (lists.every(Boolean)) waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export const onRequestHead = onRequestGet;
