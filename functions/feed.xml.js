// RSS feed at /feed.xml: the 30 newest stories across every section except
// the memorial pages (which stay off the homepage too).
import { SITE_URL, SITE_NAME, escapeXml, cdataSafe, safeUrl, absoluteUrl, articleUrl } from './_lib/site.js';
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
    const rawLink = articleUrl(a.section, a.slug);
    const link = escapeXml(rawLink);
    const safeImg = safeUrl(a.image);
    const absImg = safeImg ? absoluteUrl(safeImg) : '';
    const media = absImg ? `\n      <media:content url="${escapeXml(absImg)}" medium="image" />` : '';
    const summaryText = String(a.summary || '').trim();
    const excerptText = String(a.x || '').trim();
    const contentParts = [];
    if (absImg) contentParts.push(`<p><img src="${escapeXml(absImg)}" alt="${escapeXml(a.title)}" /></p>`);
    if (summaryText) contentParts.push(`<p>${escapeXml(summaryText)}</p>`);
    if (excerptText && excerptText !== summaryText) contentParts.push(`<p>${escapeXml(excerptText)}</p>`);
    contentParts.push(`<p><a href="${link}">Read the full story at ${escapeXml(SITE_NAME)}</a></p>`);
    const contentEncoded = cdataSafe(contentParts.join('\n'));
    return `    <item>
      <title>${escapeXml(a.title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${new Date(a.time).toUTCString()}</pubDate>
      <dc:creator>${escapeXml(a.author)}</dc:creator>
      <category>${escapeXml(a.section)}</category>
      <description>${escapeXml(a.summary)}</description>${media}
      <content:encoded><![CDATA[${contentEncoded}]]></content:encoded>
    </item>`;
  });

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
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
