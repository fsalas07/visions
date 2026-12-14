// Prefer listings built from this exact deployment. The Worker remains a
// second source for older deployments and missing assets.
import { API_URL, SITE_URL } from './site.js';

export async function publishedSection(env, section, list = false) {
  if (!env?.ASSETS || !/^[a-z-]+$/.test(section)) return null;
  try {
    const path = `/published/${section}${list ? '-list' : ''}.json`;
    const res = await env.ASSETS.fetch(SITE_URL + path);
    if (!res.ok) return null;
    const articles = await res.json();
    return Array.isArray(articles) ? articles : null;
  } catch {
    return null;
  }
}

const LIST_TTL_SECONDS = 60;
const FETCH_TIMEOUT_MS = 3000;

export async function fetchSectionList(section, waitUntil, env) {
  const published = await publishedSection(env, section, true);
  if (published) return published;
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
