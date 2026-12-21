// Builds /sitemap.xml on request from the article API, so every article
// published through the CMS is listed automatically.
import { SITE_URL, escapeXml, safeUrl, absoluteUrl, articleUrl } from './_lib/site.js';
import { fetchSectionList } from './_lib/api.js';

const STATIC_PAGES = [
  '/',
  '/pages/news',
  '/pages/events',
  '/pages/sports',
  '/pages/opinion',
  '/pages/features',
  '/pages/multimedia',
  '/pages/data',
  '/pages/arts-culture',
  '/pages/off-campus',
  '/pages/campus-announcements',
  '/pages/obituary',
  '/pages/about',
  '/pages/staff',
  '/pages/masthead',
  '/pages/write-for-us',
  '/pages/contact',
  '/pages/advertise',
  '/pages/privacy',
  '/pages/terms'
];

// Article folders from admin/config.yml, fetched one by one (the API has no
// all-sections mode).
const SECTIONS = [
  'news', 'sports', 'opinion', 'features', 'multimedia', 'data',
  'arts-culture', 'off-campus', 'campus-announcements', 'memorial'
];

// The finished XML is kept in the edge cache for its max-age, keyed on the
// canonical URL so query strings can't bypass it. A build with a section
// missing (API error) is served but not cached.
export async function onRequestGet({ waitUntil, env }) {
  const cache = caches.default;
  const cacheKey = new Request(`${SITE_URL}/sitemap.xml`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  const lists = await Promise.all(SECTIONS.map(section => fetchSectionList(section, waitUntil, env)));
  const articles = lists.flatMap(list => list || []);

  const urls = [
    ...STATIC_PAGES.map(path => `  <url><loc>${SITE_URL}${path}</loc></url>`),
    ...articles.map(a => {
      const date = new Date(a.date);
      const lastmod = isNaN(date) ? '' : `<lastmod>${date.toISOString()}</lastmod>`;
      const safeImg = safeUrl(a.image);
      const absImg = safeImg ? absoluteUrl(safeImg) : '';
      const imgTag = absImg ? `<image:image><image:loc>${escapeXml(absImg)}</image:loc></image:image>` : '';
      return `  <url><loc>${escapeXml(articleUrl(a.section, a.slug))}</loc>${lastmod}${imgTag}</url>`;
    })
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.join('\n')}
</urlset>
`;
  const response = new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=3600'
    }
  });
  if (lists.every(Boolean)) waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export const onRequestHead = onRequestGet;
