// Server-renders section/slug permalinks so readers, search engines and link previews
// (iMessage, LinkedIn, Instagram, etc.) get the real headline, summary, image,
// and text in the HTML itself. #article-container gets data-ssr, which tells
// js/main.js to leave the story alone (no second fetch, no re-render) and only
// fill "More from". js/main.js builds the article itself only when this
// render was unavailable (API down), so its template must stay in sync.
import { publishedSection } from '../_lib/api.js';
import { marked } from '../_lib/marked.esm.js';
import { sanitizeArticleHtml } from '../_lib/sanitize.js';
import { lookupArticleRedirect } from '../_lib/redirects.js';
import { SITE_URL, SITE_NAME, API_URL, SSR_CACHE_CONTROL, escapeHtml, safeUrl, articleUrl, absoluteUrl, withSecurityHeaders, fetchStaticPage } from '../_lib/site.js';
import { EDITORIAL_SECTIONS, sectionLabel, smartQuotes, isImageResizeHost, cappedSrc, resizeBodyImages } from '../_lib/render.js';

// Mirrors readingMinutes in js/main.js.
function readingMinutes(body) {
  const words = String(body || '').replace(/<[^>]*>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

// Mirrors articleExtras in js/main.js: correction, author box, tags, share links, and the
// empty container the browser fills with "More from this section".
function articleExtras(a, section, slug, canonical) {
  const u = encodeURIComponent(canonical);
  const t = encodeURIComponent(a.title);
  const tags = Array.isArray(a.tags) ? a.tags : [];
  return `
    ${a.correction ? `<p class="article-correction"><strong>Correction:</strong> ${escapeHtml(a.correction)}</p>` : ''}
    <div id="author-bio">
      <p id="author-name">${escapeHtml(String(a.author || '').toUpperCase())}</p>
      <p id="author-description">${escapeHtml(a.author_role || 'Staff Writer for The Panther Vision.')}</p>
    </div>
    ${tags.length ? `<p class="article-tags">${tags.map(tag => `<a href="${escapeHtml(`/pages/tag?tag=${encodeURIComponent(tag)}`)}">${escapeHtml(tag)}</a>`).join('')}</p>` : ''}
    <div class="article-share">
      <span class="article-share-label">Share</span>
      <a href="${escapeHtml(`https://www.facebook.com/sharer/sharer.php?u=${u}`)}" target="_blank" rel="noopener">Facebook</a>
      <a href="${escapeHtml(`https://twitter.com/intent/tweet?url=${u}&text=${t}`)}" target="_blank" rel="noopener">X</a>
      <a href="${escapeHtml(`mailto:?subject=${t}&body=${u}`)}">Email</a>
      <button type="button" class="copy-link" data-url="${escapeHtml(canonical)}">Copy link</button>
    </div>
    <aside id="more-from-section" data-section="${escapeHtml(section)}" data-slug="${escapeHtml(slug)}"></aside>
  `;
}

// Mirrors addCaptions in js/main.js: a titled image on its own line becomes
// <figure> with a visible <figcaption>.
function addCaptions(html) {
  return html.replace(
    /<p>\s*<img ([^>]*?)\s*title="([^"]*)"([^>]*?)\/?>\s*<\/p>/g,
    (m, before, caption, after) => `<figure><img ${before}${after}><figcaption>${caption}</figcaption></figure>`
  );
}

// Mirrors showArticleNotFound in js/main.js. A real 404 status keeps search
// engines from indexing bad links; a network error still falls back to the
// plain page so the browser can retry.
const NOT_FOUND_HTML = `
    <h1 id="article-headline">Story not found</h1>
    <p id="article-subheadline">That story may have moved or been removed. <a href="/">Back to the homepage</a>.</p>
  `;

// Mirrors hasDropCap in js/main.js: the drop cap only goes on an opening
// paragraph long enough (160+ characters) to wrap around it. Nested blocks are
// dropped first so the match is the body's first top-level <p>.
function hasDropCap(bodyHtml) {
  const topLevel = bodyHtml.replace(/<(blockquote|figure|ul|ol|table)\b[\s\S]*?<\/\1>/gi, '');
  const first = topLevel.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
  if (!first) return false;
  const text = first[1].replace(/<[^>]*>/g, '').replace(/&[#\w]+;/g, 'x').trim();
  return text.length >= 160;
}

function notFound(page) {
  const out = new HTMLRewriter()
    .on('title', { element(el) { el.setInnerContent(`Story not found | ${SITE_NAME}`); } })
    .on('head', { element(el) { el.append('<meta name="robots" content="noindex" />', { html: true }); } })
    .on('#article-container', { element(el) { el.setAttribute('data-ssr', ''); el.setInnerContent(NOT_FOUND_HTML, { html: true }); } })
    .transform(page);
  const response = new Response(out.body, { status: 404, headers: out.headers });
  response.headers.delete('ETag');
  response.headers.set('Cache-Control', 'no-store');
  return withSecurityHeaders(response);
}

export async function onRequestGet({ request, next, env, params = {} }) {
  const url = new URL(request.url);
  const clean = Boolean(params.slug);
  const section = clean ? params.section : url.searchParams.get('section');
  let slug = url.searchParams.get('slug');
  if (clean) {
    try { slug = decodeURIComponent(params.slug); }
    catch { slug = ''; }
  }
  const pageForStory = () => clean
    ? env.ASSETS.fetch(new URL('/pages/article', request.url).href)
    : fetchStaticPage(request, next);
  if (![...EDITORIAL_SECTIONS, 'memorial'].includes(section) || !slug || slug.length > 200 ||
      /[\\/]|^\.+$/.test(slug)) return notFound(await pageForStory());

  const redirectTarget = lookupArticleRedirect(section, slug);
  if (redirectTarget) {
    return withSecurityHeaders(new Response(null, {
      status: 301,
      headers: { Location: redirectTarget }
    }));
  }

  // Every article shares one static file, so a conditional request could get
  // a 304 and reuse the cached HTML of a different article. Always fetch it fresh.
  if (!clean || url.pathname.endsWith('/')) {
    url.pathname = new URL(articleUrl(section, slug)).pathname;
    url.searchParams.delete('section');
    url.searchParams.delete('slug');
    return withSecurityHeaders(new Response(null, { status: 301, headers: { Location: `${url.pathname}${url.search}` } }));
  }
  const page = await pageForStory();

  let a;
  try {
    const res = await fetch(`${API_URL}?section=${encodeURIComponent(section)}&slug=${encodeURIComponent(slug)}`,
      { signal: AbortSignal.timeout(3000) });
    // Never bring a withdrawn article back from a previous deployment.
    if (res.status === 404 || res.status === 400) return notFound(page);
    if (res.ok) a = await res.json();
  } catch { /* Try the published copy below. */ }
  if (!a?.title) {
    const stories = await publishedSection(env, section);
    if (!stories) {
      const fallback = withSecurityHeaders(new Response(page.body, page));
      fallback.headers.set('Cache-Control', 'no-store');
      return fallback;
    }
    a = stories.find(story => story.slug === slug);
    if (!a) return notFound(page);
  }
  // The live API can predate new CMS fields. Only merge matching deployment metadata.
  if (a.image_credit === undefined || !a.r) {
    const list = await publishedSection(env, section, true);
    const entry = list?.find(item => item.slug === slug && item.image === a.image);
    if (entry) {
      a.image_credit ??= entry.image_credit;
      if (entry.date === a.date) a.r ??= entry.r;
    }
  }
  a.title = smartQuotes(a.title);

  const canonical = articleUrl(section, slug);
  const safeImage = safeUrl(a.image);
  const image = safeImage ? absoluteUrl(safeImage) : '';
  const summary = a.summary?.trim() || '';
  const parsedDate = a.date ? new Date(a.date) : null;
  const validDate = parsedDate && !isNaN(parsedDate);
  const publishedIso = validDate ? parsedDate.toISOString() : '';
  const rawModified = a.updated || a.dateModified || '';
  const parsedModified = rawModified ? new Date(rawModified) : null;
  const modifiedIso = (parsedModified && !isNaN(parsedModified)) ? parsedModified.toISOString() : publishedIso;
  const tags = Array.isArray(a.tags) ? a.tags : [];

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: a.title,
    url: canonical,
    articleSection: section,
    isAccessibleForFree: true,
    ...(summary && { description: summary }),
    ...(publishedIso && { datePublished: publishedIso }),
    ...(modifiedIso && { dateModified: modifiedIso }),
    author: { '@type': 'Person', name: a.author },
    publisher: { '@type': 'Organization', name: SITE_NAME, logo: { '@type': 'ImageObject', url: absoluteUrl('/favicon.png') } },
    mainEntityOfPage: canonical,
    ...(image && { image: [image] })
  };

  const sectionName = section === 'arts-culture'
    ? 'Arts & Culture'
    : section === 'memorial'
      ? 'Obituary'
      : section.replaceAll('-', ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
  const sectionHref = section === 'memorial' ? `${SITE_URL}/pages/obituary` : `${SITE_URL}/pages/${encodeURIComponent(section)}`;
  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
      { '@type': 'ListItem', position: 2, name: sectionName, item: sectionHref },
      { '@type': 'ListItem', position: 3, name: a.title, item: canonical }
    ]
  };
  const imageAlt = a.image_caption?.trim() || a.title;
  const meta = `
    ${summary ? `<meta name="description" content="${escapeHtml(summary)}" />` : ''}
    <link rel="canonical" href="${escapeHtml(canonical)}" />
    <meta property="og:type" content="article" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:site_name" content="${SITE_NAME}" />
    <meta property="og:title" content="${escapeHtml(a.title)}" />
    ${summary ? `<meta property="og:description" content="${escapeHtml(summary)}" />` : ''}
    <meta property="og:url" content="${escapeHtml(canonical)}" />
    ${image ? `<meta property="og:image" content="${escapeHtml(image)}" />
    <meta property="og:image:alt" content="${escapeHtml(imageAlt)}" />` : ''}
    ${publishedIso ? `<meta property="article:published_time" content="${escapeHtml(publishedIso)}" />` : ''}
    ${modifiedIso ? `<meta property="article:modified_time" content="${escapeHtml(modifiedIso)}" />` : ''}
    <meta property="article:section" content="${escapeHtml(section)}" />
    ${a.author ? `<meta property="article:author" content="${escapeHtml(a.author)}" />` : ''}
    ${tags.map(tag => `<meta property="article:tag" content="${escapeHtml(tag)}" />`).join('\n    ')}
    <meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />
    <meta name="twitter:title" content="${escapeHtml(a.title)}" />
    ${summary ? `<meta name="twitter:description" content="${escapeHtml(summary)}" />` : ''}
    ${image ? `<meta name="twitter:image" content="${escapeHtml(image)}" />` : ''}
    <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
    <script type="application/ld+json">${JSON.stringify(breadcrumbLd).replace(/</g, '\\u003c')}</script>
  `;

  // Same structure as the template in renderArticlePage() (js/main.js).
  const resizeImages = isImageResizeHost(url.hostname);
  const bodyHtml = resizeBodyImages(addCaptions(sanitizeArticleHtml(marked.parse(a.body || ''))), resizeImages)
    .replace(/<img\b(?![^>]*\sloading=)/gi, '<img loading="lazy" decoding="async"');
  const date = validDate
    ? parsedDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })
    : '';
  const showDeck = summary && (image || !a.body?.trimStart().startsWith(summary));
  const article = `
    <span class="section-tag">${sectionLabel(section)}</span>
    <h1 id="article-headline">${escapeHtml(a.title)}</h1>
    ${showDeck ? `<p id="article-subheadline">${escapeHtml(summary)}</p>` : ''}
    <p class="author-meta"><span class="article-author">By <a href="${escapeHtml(`/pages/author?name=${encodeURIComponent(a.author)}`)}">${escapeHtml(a.author)}</a></span>${date ? ` <span class="meta-divider">|</span> <span class="article-date">${date}</span>` : ''} <span class="meta-divider">|</span> <span class="article-reading-time">${Number.isInteger(a.r) && a.r > 0 ? a.r : readingMinutes(a.body)} min read</span></p>
    ${safeImage ? `<div id="article-hero-img">
      <figure>
        <img src="${escapeHtml(cappedSrc(safeImage, resizeImages))}" alt="${escapeHtml(imageAlt)}" fetchpriority="high" />
        ${a.image_caption || a.image_credit ? `<figcaption>${escapeHtml(a.image_caption)}${a.image_credit ? `<span class="photo-credit">${escapeHtml(a.image_credit)}</span>` : ''}</figcaption>` : ''}
      </figure>
    </div>` : ''}
    <div id="article-body"${hasDropCap(bodyHtml) ? ' class="has-dropcap"' : ''} data-section="${escapeHtml(section)}">
      ${bodyHtml}
    </div>
    ${articleExtras(a, section, slug, canonical)}
  `;

  const out = new HTMLRewriter()
    .on('title', { element(el) { el.setInnerContent(`${a.title} | ${SITE_NAME}`); } })
    .on('head', { element(el) { el.append(meta, { html: true }); } })
    .on('#article-container', { element(el) { el.setAttribute('data-ssr', ''); el.setInnerContent(article, { html: true }); } })
    .transform(page);

  const response = new Response(out.body, out);
  response.headers.delete('ETag');
  response.headers.set('Cache-Control', SSR_CACHE_CONTROL);
  return withSecurityHeaders(response);
}

export const onRequestHead = onRequestGet;
