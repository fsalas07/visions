// Shared SSR metadata and initial listing renderer for /pages/author and /pages/tag.
import { SITE_URL, SITE_NAME, SSR_CACHE_CONTROL, escapeHtml, withSecurityHeaders, uncachedPage, fetchStaticPage } from './site.js';
import { publishedSection } from './api.js';
import { EDITORIAL_SECTIONS, storyRow, smartQuotes, isImageResizeHost } from './render.js';

function fold(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export async function renderFilterSsr({ request, next, env, kind }) {
  const isAuthor = kind === 'author';
  const paramName = isAuthor ? 'name' : 'tag';
  const path = isAuthor ? '/pages/author' : '/pages/tag';
  const baseTitle = isAuthor ? 'Stories by author' : 'Stories by tag';
  const headingPrefix = isAuthor ? 'Stories by' : 'Stories tagged';

  const reqUrl = new URL(request.url);
  const rawValue = (reqUrl.searchParams.get(paramName) || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 120);

  const [page, lists] = await Promise.all([
    fetchStaticPage(request, next),
    rawValue
      ? Promise.all(EDITORIAL_SECTIONS.map(section => publishedSection(env, section, true)))
      : Promise.resolve(EDITORIAL_SECTIONS.map(() => []))
  ]);
  if (!page.ok || lists.some(list => !list)) return uncachedPage(page);

  const target = fold(rawValue);
  const all = lists.flatMap((list, i) => (Array.isArray(list) ? list : [])
    .map(a => ({ ...a, section: a.section || EDITORIAL_SECTIONS[i] })));
  const matches = rawValue
    ? all.filter(a => a.section !== 'memorial' && (isAuthor
      ? fold(a.author) === target
      : Array.isArray(a.tags) && a.tags.some(t => fold(t) === target)))
      .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    : [];

  const heading = rawValue ? `${headingPrefix} ${rawValue}` : baseTitle;
  const title = `${heading} | ${SITE_NAME}`;
  const description = rawValue
    ? isAuthor
      ? `${matches.length} ${matches.length === 1 ? 'story' : 'stories'} by ${rawValue} at ${SITE_NAME}.`
      : `${matches.length} ${matches.length === 1 ? 'story' : 'stories'} tagged ${rawValue} at ${SITE_NAME}.`
    : `Browse stories by ${isAuthor ? 'author' : 'tag'} at ${SITE_NAME}.`;
  const canonical = rawValue
    ? `${SITE_URL}${path}?${paramName}=${encodeURIComponent(rawValue)}`
    : `${SITE_URL}${path}`;
  const shouldNoindex = !rawValue || matches.length === 0;
  const resizeImages = isImageResizeHost(reqUrl.hostname);

  const cards = matches.slice(0, 50).map(a => storyRow(
    { ...a, title: smartQuotes(a.title) },
    a.url || `/${encodeURIComponent(a.section)}/${encodeURIComponent(a.slug)}`,
    a.section,
    { kicker: true, resizeImages }
  )).join('');

  const out = new HTMLRewriter()
    .on('title', { element(el) { el.setInnerContent(title); } })
    .on('meta[name="description"]', { element(el) { el.setAttribute('content', description); } })
    .on('meta[property="og:title"]', { element(el) { el.setAttribute('content', title); } })
    .on('meta[property="og:description"]', { element(el) { el.setAttribute('content', description); } })
    .on('meta[property="og:url"]', { element(el) { el.setAttribute('content', canonical); } })
    .on('meta[name="robots"]', {
      element(el) {
        if (shouldNoindex) el.setAttribute('content', 'noindex');
        else el.remove();
      }
    })
    .on('link[rel="canonical"]', { element(el) { el.remove(); } })
    .on('head', {
      element(el) {
        el.append(`<link rel="canonical" href="${escapeHtml(canonical)}" />`, { html: true });
      }
    })
    .on('#filter-heading', { element(el) { el.setInnerContent(heading); } })
    .on('#filter-results', {
      element(el) {
        if (cards) el.setInnerContent(cards, { html: true });
      }
    })
    .on('#filter-empty', {
      element(el) {
        if (rawValue && matches.length === 0) el.removeAttribute('hidden');
        else el.setAttribute('hidden', '');
      }
    })
    .transform(page);

  const response = new Response(out.body, out);
  response.headers.delete('ETag');
  response.headers.set('Cache-Control', shouldNoindex ? 'no-store' : SSR_CACHE_CONTROL);
  return withSecurityHeaders(response);
}
