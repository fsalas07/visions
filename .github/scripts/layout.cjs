// Run against Pages locally by setting SITE_ORIGIN. CI checks the public site.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({baseURL:process.env.SITE_ORIGIN || 'https://thepanthervision.com'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    const lead = page.locator('.top-col-lead .story-headline a');
    await lead.waitFor();
    const path = await lead.getAttribute('href');
    assert.match(path, /^\/[a-z-]+\/[^/?]+$/);
    for (const route of ['/',path,'/pages/news','/pages/events']) {
      if (route !== '/') assert.equal((await page.goto(route)).status(), 200);
      await page.evaluate(() => document.fonts.ready);
      for (const width of [1440,1280,1024,768,390,320]) {
        await page.setViewportSize({width,height:920});
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert(overflow <= 1, route+' overflows '+width+'px by '+overflow);
        assert.equal(await page.locator('#site-header').count(),1);
        assert.equal(await page.locator('#site-footer').count(),1);
        if (route === '/') {
          const box = await page.locator('.top-col-lead').boundingBox();
          assert(box.x >= (width===1440 ? 79 : 19), 'Homepage margin at '+width+' is '+box.x);
          if (width >= 992) {
            const below = await page.locator('.top-col-side').boundingBox();
            assert(below.y >= box.y + box.height - 1, 'Supporting stories overlap lead');
          }
        }
        if (process.env.SHOTS && route==='/' && [1440,390].includes(width))
          await page.screenshot({path:'_reference/margins/final'+width+'.png'});
      }
      if (route === path) {
        assert.equal(await page.locator('h1').count(),1);
        await page.locator('.reading-button').click();
        await page.getByText('Dark',{exact:true}).click();
        await page.getByText('Extra large',{exact:true}).click();
        await page.getByText('Done',{exact:true}).click();
        assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
        assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
      }
      console.log('Layout passed', route);
    }
    const [, section, slug] = path.split('/');
    const old = await page.request.get('/pages/article?section='+section+'&slug='+slug,{maxRedirects:0});
    assert.equal(old.status(),301);
    assert.equal(new URL(old.headers().location).pathname,path);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})();
