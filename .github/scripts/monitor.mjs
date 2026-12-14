// Fail the scheduled job if production is unavailable or serving empty shells.
const origin = 'https://thepanthervision.com';
async function check(path, pattern) {
  let problem;
  for (let round = 0; round < 3; round++) {
    try {
      const res = await fetch(origin + path, { signal: AbortSignal.timeout(15000) });
      const html = await res.text();
      if (res.ok && pattern.test(html)) return html;
      problem = `${path} returned ${res.status} without expected content (${html.length} characters, ${res.url})`;
    } catch (error) { problem = `${path} ${error.message}`; }
    if (round < 2) await new Promise(resolve => setTimeout(resolve, 5000));
  }
  throw Error(problem);
}
const home = await check('/', /id="hero"[^>]*data-ssr/);
const slug = home.match(/href="(\/(?:news|features|opinion|arts-culture|sports|off-campus|data|multimedia|campus-announcements)\/[^"]+)"/)?.[1];
if (!slug) throw Error('Missing front-page story');
await Promise.all([
  check(slug.replaceAll('&amp;', '&'), /id="article-body"/),
  check('/pages/news', /id="section-main"[^>]*data-ssr/),
  check('/feed.xml', /<item>/), check('/sitemap.xml', /<loc>[^<]+\/news\/[^<]+/),
  check('/published/news-list.json', /^\[\{"title":/),
  check('/admin/', /decap-cms/),
]);
console.log('Production checks passed');
