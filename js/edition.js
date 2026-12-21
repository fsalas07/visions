import { marked } from '/published/marked.esm.js';

const $ = id => document.getElementById(id);
const sections = ['news','sports','features','opinion','arts-culture','off-campus','campus-announcements','data','multimedia','memorial'];
const name = s => s === 'arts-culture' ? 'Arts & Culture' : s.replaceAll('-', ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
const fields = ['date','volume','number','paper'];
const id = a => a.section + '/' + a.slug;
const key = 'pv-print-draft';
const masthead = '/assets/images/panther-vision-masthead-clean.svg';
let stories = [], selected = [], warnings = new Set();
const dateText = date => {
  const d = new Date(date);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString('en-US',{month:'long', day:'numeric', year:'numeric', timeZone:'America/New_York'})
    : '';
};
function isLocalAsset(src, prefix = '/assets/images/') {
  if (typeof src !== 'string') return false;
  const raw = src.trim();
  if (!raw.startsWith(prefix) || raw.startsWith('//') || /[\\\u0000-\u001F\u007F]/.test(raw)) return false;
  if (/(^|\/)\.\.(\/|$)/.test(raw)) return false;
  try {
    const rawPath = raw.split(/[?#]/)[0];
    const decodedRaw = decodeURIComponent(rawPath);
    if (!decodedRaw.startsWith(prefix) || decodedRaw.includes('\\') || /(^|\/)\.\.(\/|$)/.test(decodedRaw)) return false;
    const parsed = new URL(raw, location.origin);
    const decoded = decodeURIComponent(parsed.pathname);
    return parsed.origin === location.origin && parsed.pathname.startsWith(prefix)
      && decoded.startsWith(prefix) && !decoded.includes('\\') && !/(^|\/)\.\.(\/|$)/.test(decoded);
  } catch { return false; }
}

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}
function action(text, fn, disabled = false) {
  const button = node('button','',text);
  button.type = 'button';
  button.disabled = disabled;
  button.onclick = fn;
  return button;
}
function save() {
  const values = Object.fromEntries(fields.map(f => [f,$(f).value]));
  try { localStorage.setItem(key, JSON.stringify({...values, stories:selected.map(id)})); }
  catch { $('saved').textContent = 'Browser storage is unavailable. Save your flipbook before closing.'; }
}
function refresh() {
  $('order').replaceChildren();
  $('total').textContent = selected.length ? selected.length + ' selected · First story leads the front page.' : 'Choose stories to build your front page.';
  $('clear').disabled = $('build').disabled = !selected.length;
  selected.forEach((a,i) => {
    const item = node('div','item');
    const controls = node('div','actions');
    function move(to) {
      selected.splice(i,1);
      selected.splice(to,0,a);
      refresh();
    }
    controls.append(action('↑ Up',()=>move(i-1),!i),action('↓ Down',()=>move(i+1),i===selected.length-1),
      action('Remove',()=>{ selected.splice(i,1);refresh(); }));
    item.append(node('b','',(i+1)+'. '+a.title),controls);
    $('order').append(item);
  });
  filter();
  save();
}
function filter() {
  const query = $('query').value.trim().toLowerCase();
  const list = stories.filter(a => (!$('section').value || a.section===$('section').value)
    && (a.title+' '+a.author).toLowerCase().includes(query));
  $('count').textContent = list.length + ' of ' + stories.length;
  const scroll = $('library').scrollTop;
  $('library').replaceChildren();
  if (!list.length) $('library').textContent = 'No matching stories.';
  for (const a of list) {
    const item = node('article','item');
    const info = node('div');
    if (isLocalAsset(a.image, '/assets/')) {
      const img = node('img');
      img.alt = ''; img.loading = 'lazy'; img.src = a.image;
      img.onerror = () => img.remove();
      item.append(img);
    }
    const bodyText = String(a.body || '').trim();
    const wordCount = bodyText ? bodyText.split(/\s+/).length : 0;
    info.append(node('span','section',name(a.section)+' · '+dateText(a.date)),node('b','',a.title),
      node('small','',a.author+' · '+wordCount.toLocaleString()+' words'));
    const picked = selected.includes(a);
    const button = action(picked?'Added ✓':'+ Add',()=>{
      selected = picked ? selected.filter(b=>b!==a) : [...selected,a];
      refresh();
      $('library').children[list.indexOf(a)].querySelector('button').focus({preventScroll:true});
    });
    button.setAttribute('aria-pressed', picked);
    item.append(info,button);
    $('library').append(item);
  }
  $('library').scrollTop = query ? 0 : scroll;
}

async function init() {
  $('date').value = new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
  let draft;
  try { draft = JSON.parse(localStorage.getItem(key)); } catch {}
  for (const f of fields) if (draft?.[f]) $(f).value = draft[f];
  const groups = await Promise.all(sections.map(async s => {
    const res = await fetch('/published/'+s+'.json');
    if (!res.ok) throw Error('Could not load '+name(s)+'. Reload to try again.');
    return res.json();
  }));
  stories = groups.flat().sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
  for (const s of sections) if (stories.some(a=>a.section===s)) $('section').add(new Option(name(s),s));
  selected = (draft?.stories || []).map(ref=>stories.find(a=>id(a)===ref)).filter(Boolean);
  if (selected.length < draft?.stories?.length) $('notice').textContent='Some saved stories are no longer published and were omitted.';
  $('query').oninput = $('section').onchange = filter;
  $('settings').onchange = save;
  $('clear').onclick = () => { if (confirm('Remove all stories from this issue?')) { selected=[]; refresh(); } };
  refresh();
}

// Only text and local photos enter the issue, never HTML or embed scripts from a story.
async function photo(src, caption, alt) {
  if (!isLocalAsset(src, '/assets/images/')) {
    if (src) warnings.add('External media omitted.');
    return null;
  }
  const figure = node('figure'), image = node('img');
  image.alt = alt || '';
  image.src = src;
  try { await image.decode(); }
  catch { warnings.add('Unavailable image omitted: '+src.split('/').pop()); return null; }
  figure.append(image);
  if (caption) figure.append(node('figcaption','',caption));
  return figure;
}

async function prepare(a) {
  const template = document.createElement('template');
  template.innerHTML = marked.parse(String(a.body || ''));
  const body = [];
  const cover = await photo(a.image,[a.image_caption,a.image_credit].filter(Boolean).join(' · '), a.image_caption || a.title);
  template.content.querySelectorAll('.web-action').forEach(el=>el.remove());
  template.content.querySelectorAll('script, style, iframe, video, object').forEach(el=>{
    warnings.add('Online embeds omitted.'); el.remove();
  });
  for (const block of template.content.children) {
    for (const image of block.matches('img')?[block]:block.querySelectorAll('img')) {
      const src = image.getAttribute('src');
      if (src !== a.image) {
        const figure = await photo(src,image.title,image.alt);
        if (figure) body.push(figure);
      }
    }
    const lines = block.matches('ul,ol') ? Array.from(block.children) : [block];
    lines.forEach((line,i)=>{
      const text = line.textContent.trim().replace(/\s+/g,' ');
      const prefix = block.matches('ol') ? (i+1)+'. ' : block.matches('ul') ? '• ' : '';
      if (text) body.push(node(block.matches('h1,h2,h3,h4,h5,h6')?'h3':'p','',prefix+text));
    });
  }
  if (a.correction) body.push(node('p','correction','Correction: '+a.correction));
  return {a,cover,body};
}

function typeset(prepared, logo) {
  const book = $('book');
  const tabloid = $('paper').value === 'tabloid';
  const issue = 'Vol. '+$('volume').value+'  ·  No. '+$('number').value;
  const date = dateText($('date').value+'T12:00:00Z');
  $('page-size')?.remove();
  const size = node('style','', '@page {size:'+(tabloid?'11in 17in':'8.5in 11in')+';margin:0}');
  size.id = 'page-size';
  document.head.append(size);
  book.replaceChildren();
  book.style.setProperty('--scale',1);
  let columns, col, sheet, story, index;
  function heading(a, lead) {
    const head = node('div','heading');
    head.append(node('span','kicker',name(a.section)),node(lead?'h1':'h2','',a.title));
    if (lead && a.summary && !a.body.trimStart().startsWith(a.summary.trim())) head.append(node('div','deck',a.summary));
    head.append(node('div','byline','By '+a.author+'   ·   '+dateText(a.date)));
    return head;
  }
  function page(continued) {
    const first = !book.children.length;
    sheet = node('article','sheet'+(tabloid?' tabloid':''));
    const header = node('header'), footer = node('footer','folio'), top = node('div','folio');
    if (first) header.append(logo);
    top.append(node('span','',issue),node('span','',first?'Passaic County Community College':'The Panther Vision'),node('span','',date));
    header.append(top);
    sheet.append(header);
    if (first) {
      const lead = node('div','lead');
      lead.append(heading(story.a,true));
      if (story.cover) lead.append(story.cover);
      sheet.append(lead);
    } else if (continued) {
      header.append(node('div','byline', 'Continued from page '+book.children.length+'  /  '+story.a.title));
    }
    const grid = node('div','columns');
    columns = Array.from({length:tabloid?4:3},()=>node('div','column'));
    grid.append(...columns);
    footer.append(node('span','','thepanthervision.com'),node('span','','Paterson, NJ'),node('span','','Page '+(book.children.length+1)));
    sheet.append(grid,footer);
    book.append(sheet);
    index=0;
    col=columns[0];
    if (col.clientHeight < 160) throw Error('The lead is too tall. Try Tabloid or choose another lead.');
  }
  function advance(continued=true) {
    if (++index < columns.length) col = columns[index];
    else page(continued);
  }
  function fits(extra=0) {
    return col.lastElementChild.getBoundingClientRect().bottom + extra <= col.getBoundingClientRect().bottom - 3;
  }
  function place(block, extra=0, continued=true) {
    col.append(block);
    if (fits(extra)) return;
    block.remove();
    if (col.childElementCount || index || book.children.length===1) advance(continued);
    col.append(block);
    if (!fits()) throw Error('An item is too tall in “'+story.a.title+'”. Try a larger paper size.');
  }
  // Split at the last whole word that fits (or character-split an oversized word). No truncation.
  function paragraph(block) {
    let text = block.textContent;
    while (text) {
      block.textContent = text;
      col.append(block);
      if (fits()) return;
      const words = text.split(/\s+/);
      let low=0, high=words.length;
      while (low+1 < high) {
        const mid=Math.floor((low+high)/2);
        block.textContent = words.slice(0,mid).join(' ');
        if (fits()) low=mid;
        else high=mid;
      }
      if (low && low<words.length && words.length-low<4) low=Math.max(0,words.length-4);
      if (low < 5 && col.childElementCount>1) { block.remove(); advance(); continue; }
      if (!low) {
        const firstWord = words[0] || '';
        let cl=0, ch=firstWord.length;
        while (cl+1 < ch) {
          const mid=Math.floor((cl+ch)/2);
          block.textContent = firstWord.slice(0,mid);
          if (fits()) cl=mid;
          else ch=mid;
        }
        if (!cl) throw Error('Cannot fit content in “'+story.a.title+'”.');
        block.textContent = firstWord.slice(0,cl);
        text = (firstWord.slice(cl) + ' ' + words.slice(1).join(' ')).trim();
      } else {
        block.textContent = words.slice(0,low).join(' ');
        text = words.slice(low).join(' ');
      }
      advance();
      block = node('p',block.className);
    }
  }
  for (story of prepared) {
    if (story===prepared[0]) page(false);
    else {
      const head = heading(story.a,false);
      if (story.cover) head.append(story.cover);
      place(head,60,false);
    }
    for (const block of story.body) {
      if (block.localName==='p') paragraph(block);
      else place(block,block.localName==='h3'?50:0);
    }
  }
  for (const col of book.querySelectorAll('.column')) {
    if (col.scrollHeight>col.clientHeight+5 || col.scrollWidth>col.clientWidth+2) throw Error('Page overflow. Try another format.');
  }
}

// This reader is also embedded in the self-contained HTML export.
function reader() {
  const $ = id => document.getElementById(id);
  const book = $('book'), viewport = $('viewport');
  let current = 0, zoom = false, start;
  function show(index, animate=false) {
    const sheets = book.children;
    if (!sheets.length || index<0 || index>=sheets.length) return;
    const page = sheets[index], forward = index>current;
    sheets[current]?.classList.remove('current');
    current=index;
    page.classList.add('current');
    const scale = zoom ? 1 : Math.min(1,(viewport.clientWidth-24)/page.offsetWidth,(viewport.clientHeight-36)/page.offsetHeight);
    book.style.setProperty('--scale',scale);
    book.style.width = page.offsetWidth*scale+'px';
    book.style.height = page.offsetHeight*scale+'px';
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      page.animate([{transform:'scale('+scale+') rotateY('+(forward?'-':'')+'68deg)',opacity:.4},
        {transform:'scale('+scale+') rotateY(0deg)',opacity:1}],{duration:340,easing:'ease-out'});
    }
    viewport.scrollTo(0,0);
    $('position').textContent = (index+1)+' / '+sheets.length;
    $('prev').disabled=index===0;
    $('next').disabled=index===sheets.length-1;
  }
  $('prev').onclick=()=>show(current-1,true);
  $('next').onclick=()=>show(current+1,true);
  $('zoom').onclick=()=>{ zoom=!zoom; $('zoom').textContent=zoom?'Fit page':'Zoom in'; show(current); };
  $('print').onclick=()=>window.print();
  window.onresize=()=>show(current);
  document.onkeydown=e=>{
    if ($('reader').hidden || zoom || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target?.closest?.('input, textarea, select, button, [contenteditable], dialog')) return;
    if (e.key==='ArrowRight') $('next').click();
    if (e.key==='ArrowLeft') $('prev').click();
  };
  viewport.ontouchstart=e=>{ start=e.touches[0].clientX; };
  viewport.ontouchend=e=>{
    const delta=e.changedTouches[0].clientX-start;
    if (!zoom && Math.abs(delta)>55) show(current+(delta<0?1:-1),true);
  };
  show(0);
}

async function embed(url) {
  const res=await fetch(url);
  if (!res.ok) throw Error('Could not embed '+url);
  const blob=await res.blob();
  return new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve(r.result);
    r.onerror=reject;
    r.readAsDataURL(blob);
  });
}
async function download() {
  const copy=$('reader').cloneNode(true);
  copy.querySelector('#edit').remove();
  copy.querySelector('#download').remove();
  copy.querySelector('#zoom').textContent='Zoom in';
  copy.querySelectorAll('.current').forEach(p=>p.classList.remove('current'));
  const resources=new Map();
  for (const img of copy.querySelectorAll('img')) {
    const src=img.getAttribute('src');
    if (!resources.has(src)) resources.set(src,await embed(src));
    img.src=resources.get(src);
  }
  const cssHref = document.querySelector('link[rel="stylesheet"][href^="/css/edition.css"]')?.getAttribute('href') || '/css/edition.css';
  let css=await (await fetch(cssHref)).text();
  for (const [,src] of [...css.matchAll(/url\((\/assets\/fonts\/[^)]+)\)/g)]) css=css.replaceAll(src,await embed(src));
  const safeNum = String($('number').value || '1').replace(/[^0-9A-Za-z-]+/g, '-');
  const safeDate = String($('date').value || '').replace(/[^0-9-]+/g, '');
  const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Panther Vision</title><style>'+
    css+$('page-size').textContent+'</style><body>'+copy.outerHTML+'<script>('+reader.toString()+')();</script></body></html>';
  const a=node('a');
  a.href=URL.createObjectURL(new Blob([html],{type:'text/html'}));
  a.download='Panther-Vision-'+(safeDate||'issue')+'-No-'+(safeNum||'1')+'.html';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
$('download').onclick=async()=>{
  $('download').disabled=true;
  try { await download(); } catch(e){ $('notice').textContent=e.message; }
  finally { $('download').disabled=false; }
};
$('edit').onclick=()=>{
  $('reader').hidden=true; $('editor').hidden=false;
  $('book').replaceChildren();
  $('notice').textContent='';
};
$('settings').onsubmit=async e=>{
  e.preventDefault();
  if (!selected.length) return;
  warnings.clear();
  $('settings').inert=document.querySelector('.work').inert=true;
  $('build').textContent='Laying out…';
  try {
    const logo=node('img','paper-logo');
    logo.alt='The Panther Vision'; logo.src=masthead;
    await Promise.all([logo.decode(),...['700 34px PT','14px PT','600 12px Barlow','700 12px Barlow','12px Barlow'].map(f=>document.fonts.load(f))]);
    const prepared=[];
    for (const a of selected) prepared.push(await prepare(a));
    $('reader').hidden=false;
    $('editor').hidden=true;
    typeset(prepared,logo);
    reader();
    $('notice').textContent=[...warnings].join(' ');
    window.scrollTo(0,0);
  } catch(e) {
    $('edit').click();
    $('notice').textContent=e.message;
    $('notice').scrollIntoView();
  } finally {
    $('settings').inert=document.querySelector('.work').inert=false;
    $('build').textContent='Build edition →';
  }
};
init().catch(error=>{ $('library').textContent=error.message; });
