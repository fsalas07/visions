import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as events } from '../../functions/api/events.js';
import { onRequestGet as newsMap } from '../../functions/news-sitemap.xml.js';
import { onRequestGet as sectionFeed } from '../../functions/rss/[section].xml.js';
import { onRequestGet as feed } from '../../functions/feed.xml.js';
import { onRequestGet as sitemap } from '../../functions/sitemap.xml.js';
import { onRequestGet as article } from '../../functions/pages/article.js';
import api from '../../workers/visions-api/worker.js';
import cms from '../../workers/visions-cms-proxy/worker.js';

function fixture(t, path, assets) {
  const writes=[];
  const previous=globalThis.caches;
  globalThis.caches={default:{match:async()=>undefined,put:async key=>writes.push(key.url)}};
  t.after(()=>{globalThis.caches=previous;});
  const env={ASSETS:{fetch:async url=>Response.json(assets(new URL(url).pathname))}};
  return {env,request:new Request('https://example.test'+path),waitUntil() {},writes};
}

test('section feeds, image sitemap and recent news use canonical paths and escape text', async t=>{
  const story={title:'Arts & Science',slug:'spring',section:'news',author:'Author',summary:'A < B',x:'Read more',image:'/assets/images/photo.jpg',date:new Date().toISOString()};
  const old={...story,slug:'past',title:'Earlier',date:new Date(Date.now()-72*3600000).toISOString(),image:'data:,omit'};
  const ctx=fixture(t,'/feed.xml?other=1',p=>p==='/published/news-list.json'?[old,story]:[]);
  const xml=await (await feed(ctx)).text();
  assert.match(xml,/Arts &amp; Science/);
  assert.match(xml,/content:encoded.*CDATA/);
  assert.match(xml,/Read more/);
  assert(!xml.includes('data:,omit'));
  const recent=await (await newsMap(ctx)).text();
  assert.match(recent,/news:title>Arts &amp; Science/);
  assert(!recent.includes('Earlier'));
  assert.match(await (await sitemap(ctx)).text(),/<image:loc>https:\/\/thepanthervision.com\/assets\/images\/photo.jpg/);
  assert.match(await (await sectionFeed({...ctx,params:{section:'news'}})).text(),/<media:content /);
  const invalid=await sectionFeed({...ctx,params:{section:'unknown'}});
  assert.equal(invalid.status,404);
  assert.equal(invalid.headers.get('cache-control'),'no-store');
  assert.deepEqual(ctx.writes.map(u=>new URL(u).pathname),['/feed.xml','/news-sitemap.xml','/sitemap.xml','/rss/news.xml']);
  assert(ctx.writes.every(u=>!new URL(u).search));
});

test('renamed stories redirect directly to the canonical section', async()=>{
  const slug='marcal-paper-mill-fire-2019';
  const res=await article({request:new Request('https://example.test/off-campus/'+slug),params:{section:'off-campus',slug}});
  assert.equal(res.status,301);
  assert.equal(res.headers.get('location'),'/news/'+slug);
});

test('event proxy enforces the requested range, bounded pagination and safe error responses',async t=>{
  const ctx=fixture(t,'/api/events?start_date=2027-02-01&end_date=2027-02-28&extra=yes',()=>({schedule:JSON.stringify([{title:'Lecture',start:'2027-02-10',url:'http://example.test'}])}));
  const mock=t.mock.method(globalThis,'fetch',async (url,options)=>{
    const q=new URL(url).searchParams;
    assert.equal(q.get('start_date'),'2027-02-01');
    assert.equal(q.get('end_date'),'2027-02-28 23:59:59');
    assert.ok(options.signal);
    return Response.json({events:[{url:'https://pccc.edu/event',start_date:'2027-02-03',end_date:'2027-02-03'}],total_pages:20});
  });
  const result=await events(ctx);
  assert.equal(result.status,200);
  const data=await result.json();
  assert.equal(data.events.length,10);
  assert.equal(data.departments[0].url,'');
  assert.equal(ctx.writes.length,1);
  assert.equal(new URL(ctx.writes[0]).search,'?start_date=2027-02-01&end_date=2027-02-28');
  for(const start of ['2027-02-29','2026-01-01','2027-03-01']){
    const request=new Request('https://example.test/api/events?start_date='+start+'&end_date=2027-02-28');
    assert.equal((await events({...ctx,request})).status,400);
  }
  assert.equal(mock.mock.callCount(),10);
  mock.mock.mockImplementation(async()=>{throw Error('private details');});
  const failed=await events(ctx);
  assert.equal(failed.status,502);
  assert.equal(failed.headers.get('cache-control'),'no-store');
  assert(!(await failed.text()).includes('private details'));
  assert.equal(ctx.writes.length,1);
});

test('worker health reports only binding availability, with no upstream requests',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected upstream');});
  for(const worker of [api,cms]){
    for(const ready of [true,false]){
      const env=ready?{GITHUB_TOKEN:'test',GITHUB_OAUTH_ID:'test',GITHUB_OAUTH_SECRET:'test'}:{};
      const res=await worker.fetch(new Request('https://example.test/health'),env,{});
      assert.equal(res.status,ready?200:503);
      assert.equal(res.headers.get('cache-control'),'no-store');
      assert.equal(res.headers.get('x-content-type-options'),'nosniff');
      const body=await res.json();
      assert.equal(body.ok,ready);
      assert(Object.values(body.bindings).every(value=>typeof value==='boolean'));
    }
  }
  assert.equal(mock.mock.callCount(),0);
});
