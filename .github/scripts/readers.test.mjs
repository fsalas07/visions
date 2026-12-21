import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { safeUrl } from '../../functions/_lib/site.js';
import { responsiveAttrs } from '../../functions/_lib/render.js';

function readers() {
  const storage=new Map();
  const localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  const ctx=vm.createContext({
    document:{
      documentElement:{dataset:{}},addEventListener(){},getElementById(){return null;},
      createElement(tag){return {tag,children:[],append(item){this.children.push(item);}};}
    },
    location:new URL('https://thepanthervision.com/'),window:{},localStorage,sessionStorage:localStorage,
    matchMedia:()=>({matches:false,addEventListener(){}}),URL,AbortSignal,TextEncoder,URLSearchParams
  });
  for(const file of ['js/main.js','js/reading.js'])vm.runInContext(readFileSync(file,'utf8'),ctx,{filename:file});
  return ctx;
}

test('browser, saved list and server agree on local photo paths',()=>{
  const ctx=readers();
  const photo='/assets/images/campus%20green.jpg';
  assert.equal(ctx.resizablePath(photo),photo);
  assert.match(responsiveAttrs(photo,'100vw',true),/campus%20green/);
  for(const bad of ['//example.test/x','/assets/images/../a.jpg','/assets/images/%252e%252e/a.jpg','/assets/images/%5ca.jpg','/assets/images/%zz.jpg']){
    assert.equal(ctx.resizablePath(bad),'');
    assert.equal(ctx.safeUrl(bad),'');
    assert.equal(ctx.window.PVReadingList.safeSavedPath(bad),'');
    assert.equal(safeUrl(bad),'');
    assert.equal(responsiveAttrs(bad,'100vw',true),'');
  }
});

test('saved stories persist, reject external links, deduplicate and retain the newest 50',()=>{
  const list=readers().window.PVReadingList;
  assert.equal(list.toggle({url:'https://example.test/',title:'External'}),false);
  for(let n=1;n<=52;n++)list.toggle({title:'Story '+n,url:'/news/story-'+n});
  assert.equal(list.getAll().length,50);
  assert.equal(list.getAll()[0].title,'Story 52');
  assert(!list.isSaved('/news/story-2'));
  assert.equal(list.toggle({title:'Story 52',url:'/news/story-52'}),false);
  assert.equal(list.getAll().length,49);
  list.clear();
  assert.equal(list.getAll().length,0);
});

test('archive uses compact entries and falls back when the index is unavailable or malformed',async()=>{
  const entry={s:'one',k:'news',t:'Story',u:'/news/one',r:3,x:'Story text'};
  const ctx=readers();
  ctx.fetch=async()=>Response.json([entry]);
  const compact=await ctx.loadSearchIndex();
  assert.equal(compact.fromIndex,true);
  assert.equal(compact.articles[0].readingMinutes,3);
  for(const response of [new Response(null,{status:404}),Response.json([{t:'No section'}])]){
    const fallback=readers();
    fallback.fetch=async url=>url.endsWith('search-index.json')?response:Response.json(url==='/published/news.json'?[{title:'Fallback',body:'Long text'}]:[]);
    const found=await fallback.loadSearchIndex();
    assert.equal(found.fromIndex,false);
    assert.equal(found.articles[0].body,'Long text');
  }
});

test('highlighting preserves accents after emoji and heading anchors avoid collisions',()=>{
  const ctx=readers();
  const el=ctx.buildSnippetElement({excerpt:'🎓 José at the <b>college</b>'},['jose']);
  assert.equal(el.children.find(node=>node.tag==='mark').textContent,'José');
  const ids=new Set(['jose']);
  assert.equal(ctx.slugifyHeading('José',ids),'jose-2');
  assert.equal(ctx.slugifyHeading('José',ids),'jose-3');
});

test('calendar exports multiple events with UTF-8 folding and exclusive all-day end dates',()=>{
  const ctx=readers();
  const source=readFileSync('js/events.js','utf8');
  const setup=source.slice(0,source.indexOf("  el('month-back').onclick"));
  vm.runInContext(setup+'window.buildCalendar=buildCalendar;})();',ctx);
  const event={department:'Sports',id:1,title:'Résumé, '+ '🎓'.repeat(35),all_day:true,start_date:'2027-01-01',end_date:'2027-01-02'};
  const ics=ctx.window.buildCalendar([event,{...event,id:2,title:'Evening',all_day:false,start_date:'2027-01-01 18:00',end_date:'2027-01-01 19:00'}]);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length,2);
  assert(ics.includes('DTEND;VALUE=DATE:20270103'));
  assert(ics.includes('DTSTART;TZID=America/New_York:20270101T180000'));
  assert(ics.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
});
