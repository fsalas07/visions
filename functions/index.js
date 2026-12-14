// Server-renders the homepage: the stories are in the HTML itself, so they
// appear with the first paint and search engines see them. #hero gets
// data-ssr, which tells js/main.js to leave the page alone. When any section
// could not be loaded, the static page goes out unchanged and js/main.js
// builds it in the browser as before.
import { withSecurityHeaders, fetchStaticPage } from './_lib/site.js';
import { fetchSectionList } from './_lib/api.js';
import { EDITORIAL_SECTIONS, renderHome, tickerData, smartQuotes, setImageHost } from './_lib/render.js';

const SMALL_STRIPS = ['sports-strip', 'features-strip', 'arts-strip', 'off-campus-strip'];

export async function onRequestGet({ request, next, waitUntil, env }) {
  const [page, lists] = await Promise.all([
    fetchStaticPage(request, next),
    Promise.all(EDITORIAL_SECTIONS.map(section => fetchSectionList(section, waitUntil, env)))
  ]);
  if (!page.ok || lists.some(list => !list)) return withSecurityHeaders(new Response(page.body, page));

  // "Hidden" (CMS Homepage Priority) keeps a story off the homepage.
  const sections = new Map(EDITORIAL_SECTIONS.map((name, i) => [name, lists[i]
    .filter(a => a.homepage_priority !== 'Hidden')
    .map(a => ({ ...a, title: smartQuotes(a.homepage_title || a.title) }))]));
  setImageHost(new URL(request.url).hostname);
  const home = renderHome(sections);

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
  return withSecurityHeaders(response);
}
