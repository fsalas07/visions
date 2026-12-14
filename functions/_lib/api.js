// Section listings from the article API, for the Pages Functions.
//
// Uses ?fields=list (no article bodies): every caller here only needs titles,
// summaries, dates, images and links. An API that predates fields=list just
// sends the bodies too, which still works.
//
// Each listing is kept in Cloudflare's edge cache (Cache API) for 60 seconds,
// so the homepage, every section front, the feed and the sitemap together
// cost at most one API call per section per minute in each data center. The
// cached copy is JSON, never rewritten HTML, so a site deploy (new ?v=
// numbers) shows up on the next request.
import { API_URL } from './site.js';

const LIST_TTL_SECONDS = 60;
// A cold listing takes up to ~1.5 s (GitHub). Past this, give up: the page
// goes out unrendered and the browser loads the stories itself.
const FETCH_TIMEOUT_MS = 3000;

// Resolves to the section's articles, or null if the API failed or timed out.
export async function fetchSectionList(section, waitUntil) {
  const url = `${API_URL}?section=${encodeURIComponent(section)}&fields=list`;
  const key = new Request(url);
  const cache = caches.default;
  try {
    let res = await cache.match(key);
    if (!res) {
      const fresh = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!fresh.ok) return null;
      res = new Response(fresh.body, fresh);
      res.headers.set('Cache-Control', `public, max-age=${LIST_TTL_SECONDS}`);
      waitUntil(cache.put(key, res.clone()));
    }
    const articles = await res.json();
    return Array.isArray(articles) ? articles.map(a => ({ ...a, section: a.section || section })) : null;
  } catch {
    return null;
  }
}
