// Server-renders the section fronts (/pages/news, /pages/sports, ...): the
// stories are in the HTML itself, so they appear with the first paint.
// #section-main gets data-ssr, which tells js/main.js to leave the page alone.
// When the section could not be loaded, the static page goes out unchanged and
// js/main.js builds it in the browser as before. Every other /pages/ path
// (about, staff, /pages/news.html redirects, ...) is passed through untouched.
import { SITE_URL, SITE_NAME, SSR_CACHE_CONTROL, withSecurityHeaders, uncachedPage, fetchStaticPage } from '../_lib/site.js';
import { fetchSectionList } from '../_lib/api.js';
import { EDITORIAL_SECTIONS, renderSectionFront, tickerData, smartQuotes, isImageResizeHost } from '../_lib/render.js';

const passThrough = res => withSecurityHeaders(new Response(res.body, res));

export async function onRequestGet({ request, next, params, waitUntil, env }) {
  const section = params.section;
  if (!EDITORIAL_SECTIONS.includes(section)) return passThrough(await next());

  const reqUrl = new URL(request.url);
  const others = EDITORIAL_SECTIONS.filter(name => name !== section);
  const [page, own, ...otherLists] = await Promise.all([
    fetchStaticPage(request, next),
    fetchSectionList(section, waitUntil, env),
    ...others.map(name => fetchSectionList(name, waitUntil, env))
  ]);
  if (!page.ok || !own) return uncachedPage(page);

  const pageCount = Math.max(1, Math.ceil(own.length / 20));
  let requestedPage = 1;
  if (reqUrl.searchParams.has('page')) {
    const rawPage = reqUrl.searchParams.get('page') || '';
    if (!/^\d+$/.test(rawPage)) {
      return withSecurityHeaders(new Response(null, {
        status: 302,
        headers: { Location: `/pages/${encodeURIComponent(section)}` }
      }));
    }
    const parsedPage = parseInt(rawPage, 10);
    if (parsedPage < 1) {
      return withSecurityHeaders(new Response(null, {
        status: 302,
        headers: { Location: `/pages/${encodeURIComponent(section)}` }
      }));
    }
    if (parsedPage > pageCount) {
      const target = pageCount > 1
        ? `/pages/${encodeURIComponent(section)}?page=${pageCount}`
        : `/pages/${encodeURIComponent(section)}`;
      return withSecurityHeaders(new Response(null, {
        status: 302,
        headers: { Location: target }
      }));
    }
    if (parsedPage === 1) {
      return withSecurityHeaders(new Response(null, {
        status: 301,
        headers: { Location: `/pages/${encodeURIComponent(section)}` }
      }));
    }
    requestedPage = parsedPage;
  }

  const withQuotes = list => list.map(a => ({ ...a, title: smartQuotes(a.title) }));
  const resizeImages = isImageResizeHost(reqUrl.hostname);
  const canonical = requestedPage > 1
    ? `${SITE_URL}/pages/${encodeURIComponent(section)}?page=${requestedPage}`
    : `${SITE_URL}/pages/${encodeURIComponent(section)}`;
  const sectionName = section === 'arts-culture'
    ? 'Arts & Culture'
    : section.replaceAll('-', ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
  const collectionLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: `${sectionName} | ${SITE_NAME}`,
    url: canonical,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${SITE_URL}/` }
  };
  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
      { '@type': 'ListItem', position: 2, name: sectionName, item: `${SITE_URL}/pages/${encodeURIComponent(section)}` }
    ]
  };
  const jsonLdTags = `\n    <script type="application/ld+json">${JSON.stringify(collectionLd).replace(/</g, '\\u003c')}</script>\n    <script type="application/ld+json">${JSON.stringify(breadcrumbLd).replace(/</g, '\\u003c')}</script>\n  `;

  // The layout lives in the page (data-layout), so it is read while the page
  // streams through: #section-main comes before every container filled here.
  let front;
  const render = layout => {
    front = renderSectionFront({
      section, layout, requestedPage, resizeImages,
      articles: withQuotes(own),
      latest: withQuotes(otherLists.flatMap(list => list || []))
    });
  };
  const toggleHidden = (el, hidden) => hidden ? el.setAttribute('hidden', '') : el.removeAttribute('hidden');

  const out = new HTMLRewriter()
    .on('head', { element(el) { el.append(jsonLdTags, { html: true }); } })
    .on('link[rel="canonical"]', { element(el) { el.setAttribute('href', canonical); } })
    .on('#news-ticker', tickerData(section === 'news' ? own : otherLists[others.indexOf('news')]))
    .on('#section-main', { element(el) { el.setAttribute('data-ssr', ''); render(el.getAttribute('data-layout')); } })
    .on('#section-status', { element(el) { toggleHidden(el, front.statusHidden); el.setInnerContent(front.statusText); } })
    .on('#section-row2', { element(el) {
      toggleHidden(el, front.rowHidden);
      if (front.latestOnly) el.setAttribute('class', `${el.getAttribute('class') || ''} latest-only`.trim());
    } })
    .on('#section-body', { element(el) { toggleHidden(el, front.bodyHidden); } })
    .on('#section-top', { element(el) { toggleHidden(el, front.topHidden); } })
    .on('#section-featured', { element(el) { el.setInnerContent(front.featured, { html: true }); } })
    .on('#section-list', { element(el) { toggleHidden(el, front.listHidden); el.setInnerContent(front.list, { html: true }); } })
    .on('#section-right', { element(el) { toggleHidden(el, front.rightHidden); el.setInnerContent(front.right, { html: true }); } })
    .transform(page);

  const response = new Response(out.body, out);
  response.headers.delete('ETag');
  response.headers.set('Cache-Control', otherLists.every(Boolean) ? SSR_CACHE_CONTROL : 'no-store');
  return withSecurityHeaders(response);
}

export const onRequestHead = onRequestGet;
