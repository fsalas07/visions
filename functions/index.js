// Server-renders the homepage: the stories are in the HTML itself, so they
// appear with the first paint and search engines see them. #hero gets
// data-ssr, which tells js/main.js to leave the page alone. If every section
// fails to load, the static page goes out unchanged and js/main.js builds it
// in the browser; if only some sections fail, SSR proceeds with the rest.
import { SSR_CACHE_CONTROL, withSecurityHeaders, uncachedPage, fetchStaticPage } from './_lib/site.js';
import { fetchSectionList } from './_lib/api.js';
import { EDITORIAL_SECTIONS, renderHome, tickerData, smartQuotes, isImageResizeHost } from './_lib/render.js';

const SMALL_STRIPS = ['sports-strip', 'features-strip', 'arts-strip', 'off-campus-strip'];

export async function onRequestGet({ request, next, waitUntil, env }) {
  const [page, settled] = await Promise.all([
    fetchStaticPage(request, next),
    Promise.allSettled(EDITORIAL_SECTIONS.map(section => fetchSectionList(section, waitUntil, env)))
  ]);
  const lists = settled.map(r => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : null));
  if (!page.ok || lists.every(list => !list)) return uncachedPage(page);

  // "Hidden" (CMS Homepage Priority) keeps a story off the homepage.
  const sections = new Map(EDITORIAL_SECTIONS.map((name, i) => [name, (lists[i] || [])
    .filter(a => a.homepage_priority !== 'Hidden')
    .map(a => ({ ...a, title: smartQuotes(a.homepage_title || a.title) }))]));
  const resizeImages = isImageResizeHost(new URL(request.url).hostname);
  const home = renderHome(sections, { resizeImages });

  const fill = html => ({ element(el) { el.setInnerContent(html, { html: true }); } });
  let rewriter = new HTMLRewriter()
    .on('#news-ticker', tickerData(lists[EDITORIAL_SECTIONS.indexOf('news')]))
    .on('#hero', { element(el) { el.setAttribute('data-ssr', ''); } })
    .on('#hero-left', fill(home.heroLeft))
    .on('#hero-right', fill(home.heroRight));
  if (home.news) {
    rewriter = rewriter
      .on('#news-strip .strip-featured', fill(home.news.featured))
      .on('#news-strip .strip-list', fill(home.news.list));
  } else {
    rewriter = rewriter.on('#news-strip', { element(el) { el.setAttribute('hidden', ''); } });
  }
  for (const id of SMALL_STRIPS) {
    const html = home.small[id];
    rewriter = html
      ? rewriter.on(`#${id} .small-strip-grid`, fill(html))
      : rewriter.on(`#${id}`, { element(el) { el.setAttribute('hidden', ''); } });
  }

  const out = rewriter.transform(page);
  const response = new Response(out.body, out);
  response.headers.delete('ETag');
  response.headers.set('Cache-Control', lists.every(Boolean) ? SSR_CACHE_CONTROL : 'no-store');
  return withSecurityHeaders(response);
}

export const onRequestHead = onRequestGet;
