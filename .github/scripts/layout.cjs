// Run against Pages locally by setting SITE_ORIGIN. CI checks the public site.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const baseURL = process.env.SITE_ORIGIN || 'https://thepanthervision.com';
  const baseOrigin = new URL(baseURL).origin;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({ baseURL });
    const errors = [];
    let currentRoute = '/';
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', event => {
        window.__cspViolations.push(`${event.effectiveDirective} blocked ${event.blockedURI || 'inline'}`);
      });
    });
    page.on('pageerror', error => errors.push(`[${currentRoute}] pageerror: ${error.message}`));
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(`[${currentRoute}] console.error: ${msg.text()}`);
    });
    page.on('response', res => {
      if (res.status() < 400) return;
      try {
        if (new URL(res.url()).origin === baseOrigin) {
          errors.push(`[${currentRoute}] HTTP ${res.status()} ${res.url()}`);
        }
      } catch { /* ignore non-http URLs */ }
    });

    await page.goto('/');
    const lead = page.locator('.top-col-lead .story-headline a');
    await lead.waitFor();
    const path = await lead.getAttribute('href');
    assert.match(path, /^\/[a-z-]+\/[^/?]+$/);

    const routes = ['/', path, '/pages/news', '/pages/events', '/pages/search', '/pages/obituary', '/admin/edition'];
    for (const route of routes) {
      currentRoute = route;
      if (route !== '/') assert.equal((await page.goto(route)).status(), 200);
      await page.evaluate(() => document.fonts.ready);
      const isEdition = route === '/admin/edition';
      for (const width of [1440, 1280, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 920 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert(overflow <= 1, route + ' overflows ' + width + 'px by ' + overflow);
        if (isEdition) {
          assert.equal(await page.locator('.desk').count(), 1);
          assert.equal(await page.locator('#editor').count(), 1);
        } else {
          assert.equal(await page.locator('#site-header').count(), 1);
          assert.equal(await page.locator('#site-footer').count(), 1);
        }
        if (route === '/') {
          const box = await page.locator('.top-col-lead').boundingBox();
          assert(box.x >= (width === 1440 ? 79 : 19), 'Homepage margin at ' + width + ' is ' + box.x);
          if (width >= 992) {
            const below = await page.locator('.top-col-side').boundingBox();
            assert(below.y >= box.y + box.height - 1, 'Supporting stories overlap lead');
          }
        }
        if (process.env.SHOTS && route === '/' && [1440, 390].includes(width)) {
          fs.mkdirSync('_reference/margins', { recursive: true });
          await page.screenshot({ path: '_reference/margins/final' + width + '.png' });
        }
      }
      if (route === path) {
        assert.equal(await page.locator('h1').count(), 1);
        await page.locator('.reading-button').click();
        await page.getByText('Dark', { exact: true }).click();
        await page.getByText('Extra large', { exact: true }).click();
        await page.getByText('Done', { exact: true }).click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      const violations = await page.evaluate(() => window.__cspViolations || []);
      for (const v of violations) errors.push(`[${route}] CSP: ${v}`);
      console.log('Layout passed', route);
    }
    const [, section, slug] = path.split('/');
    const old = await page.request.get('/pages/article?section=' + section + '&slug=' + slug, { maxRedirects: 0 });
    assert.equal(old.status(), 301);
    assert.equal(new URL(old.headers().location, baseOrigin).pathname, path);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})();
