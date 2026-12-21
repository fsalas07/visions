import { parseEvents } from './import-events.js?v=3';

const signature = e => e.start+'|'+e.title.trim().replace(/\s+/g,' ').toLowerCase();

export function findOverlaps(list) {
  const overlapping = new Map();
  const timed = list.filter(e => typeof e.start === 'string' && e.start.length > 10 && typeof e.end === 'string' && e.end.length > 10);
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length; j++) {
      const a = timed[i], b = timed[j];
      if (a.start < b.end && b.start < a.end) {
        if (!overlapping.has(a)) overlapping.set(a, []);
        if (!overlapping.has(b)) overlapping.set(b, []);
        overlapping.get(a).push(b.title);
        overlapping.get(b).push(a.title);
      }
    }
  }
  return overlapping;
}

export function diffDepartmentEvents(existing, department, incoming) {
  const current = existing.filter(e => e.department === department);
  const currentByKey = new Map(current.map(e => [signature(e), e]));
  const incomingByKey = new Map(incoming.map(e => [signature(e), e]));
  const added = [], removed = [], changed = [];
  for (const [key, next] of incomingByKey) {
    const prev = currentByKey.get(key);
    if (!prev) { added.push(next); continue; }
    const fields = [];
    if (prev.end !== next.end) fields.push('end');
    if ((prev.location || '') !== (next.location || '')) fields.push('location');
    if ((prev.recurrence || '') !== (next.recurrence || '')) fields.push('recurrence');
    if ((next.url || '') && (prev.url || '') !== next.url) fields.push('url');
    if (fields.length) changed.push({ prev, next, fields });
  }
  for (const [key, prev] of currentByKey) {
    if (!incomingByKey.has(key)) removed.push(prev);
  }
  return { added, removed, changed };
}

export function mount(host, value, onChange) {
  const root = host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
  *{box-sizing:border-box} :host{display:block;color:#262626;font:15px/1.45 system-ui}
  h3{margin:12px 0;font-size:17px}h4{margin:10px 0 4px;font-size:14px}p{margin:8px 0}label{font-size:13px;font-weight:600}
  input,button{padding:9px;background:white;font:inherit;border:1px solid #bbb;color:inherit;max-width:100%}
  input:not([type=checkbox]){width:100%;display:block;margin-top:5px}
  button{cursor:pointer;border-radius:3px;font-size:13px;font-weight:600}
  button:hover{border-color:#99131a}button.main{background:#99131a;color:white;border-color:#99131a}
  .row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0}
  .row label{flex:1 1 140px}fieldset{padding:14px;border:1px solid #ddd;margin:12px 0;min-width:0}
  article{border-top:1px solid #ddd;padding:10px 0;overflow-wrap:anywhere}
  small{display:block;margin:5px 0}#list,#preview,#diff-body{max-height:350px;overflow:auto}
  #preview label{display:block;padding:8px 0;border-top:1px solid #ddd}
  .badges{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 6px}
  .badge{display:inline-block;padding:2px 7px;border-radius:999px;font-size:12px;font-weight:600;background:#eef2f6;color:#243447}
  .badge.warn{background:#fff3cd;color:#664d03;border:1px solid #f0d58c}
  .diff{margin:12px 0;padding:12px;border:1px solid #c9c9c9;background:#fafafa;border-radius:4px}
  .diff-list{margin:0;padding-left:18px;font-size:13px}
  .diff-add{color:#14532d}.diff-rem{color:#7f1d1d}.diff-chg{color:#664d03}
  [role=status]{color:#88232c;font-weight:bold} [hidden]{display:none!important}
  </style>
  <p>Use Eastern time. Only add public information. Save or publish in the CMS after editing. PCCC listings appear separately and automatically.</p>
  <label>Department or club<input id="dept" maxlength="100" placeholder="Student Life"></label>
  <fieldset><legend>Import a department calendar</legend>
    <p>Choose a public .ics file up to 2 MB. Select events for the next 12 months. This is a one-time copy. Edit changes or cancellations below.</p>
    <input type="file" id="file" accept=".ics,text/calendar" aria-label="Choose calendar file">
    <p id="report"></p>
    <div id="review" hidden>
      <div class="row">
        <button id="toggle">Select all</button>
        <button id="import" class="main">Add selected events</button>
        <button id="preview-replace">Preview replace for department</button>
      </div>
      <div id="preview"></div>
    </div>
    <div id="diff" class="diff" role="region" aria-label="Replacement preview diff" hidden>
      <h4 id="diff-summary"></h4>
      <div id="diff-body"></div>
      <div class="row">
        <button id="apply-replace" class="main">Apply replacement</button>
        <button id="cancel-replace">Cancel</button>
      </div>
    </div>
  </fieldset>
  <form id="manual">
    <h3 id="mode">Add an event manually</h3>
    <label>Event title<input id="title" required maxlength="180"></label>
    <div class="row"><label>Starts<input id="start" type="datetime-local" required></label>
    <label>Ends (optional)<input id="end" type="datetime-local"></label></div>
    <label><input type="checkbox" id="day"> All day</label>
    <div class="row"><label>Location<input id="location" maxlength="200"></label>
    <label>Public link (optional)<input id="url" type="url" pattern="[Hh][Tt][Tt][Pp][Ss]://.+" placeholder="https://…"></label></div>
    <button class="main" id="submit">Add event</button> <button type="button" hidden id="cancel">Cancel edit</button>
  </form>
  <p role="status" id="msg"></p><h3 id="total"></h3><div id="list"></div>`;
  const $=id=>root.getElementById(id);
  let events=[], editing=null, pending=[], previewBoxes=[], pendingReplace=null;
  let savedStartTime='09:00', savedEndTime='';
  const message=text=>{ $('msg').textContent=text; };
  function safeHttpsUrl(raw) {
    if (!raw) return '';
    let parsed;
    try { parsed = new URL(raw); } catch { return null; }
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
    return parsed.href;
  }
  function normalizeEvents(list) {
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      if (['department','title','start','end'].some(k => typeof item[k] !== 'string' || !item[k].trim())) return null;
      const url = typeof item.url === 'string' ? item.url.trim() : '';
      if (url && safeHttpsUrl(url) === null) return null;
      const row = {
        department: item.department.trim(),
        title: item.title.trim(),
        start: item.start.trim(),
        end: item.end.trim(),
        location: typeof item.location === 'string' ? item.location.trim() : '',
        url
      };
      if (typeof item.recurrence === 'string' && item.recurrence.trim()) {
        row.recurrence = item.recurrence.trim().slice(0, 120);
      }
      out.push(row);
    }
    return out;
  }
  const department=()=>{
    if (!$('dept').value.trim()) { $('dept').focus(); message('Enter the department or club first.'); return ''; }
    return $('dept').value.trim();
  };
  function makeBadge(text, isWarn = false) {
    const span = document.createElement('span');
    span.className = isWarn ? 'badge warn' : 'badge';
    span.textContent = text;
    return span;
  }
  function reset() {
    editing=null; savedStartTime='09:00'; savedEndTime=''; $('manual').reset(); $('day').onchange();
    $('cancel').hidden=true; $('mode').textContent='Add an event manually'; $('submit').textContent='Add event';
  }
  function hideDiff() {
    pendingReplace = null;
    $('diff').hidden = true;
    $('diff-body').replaceChildren();
  }
  function render() {
    $('list').replaceChildren();
    const overlaps = findOverlaps(events);
    const overlapCount = overlaps.size;
    $('total').textContent = 'Department events ('+events.length+')' + (overlapCount ? ' · '+overlapCount+' overlapping' : '');
    for (const e of events) {
      const row=document.createElement('article');
      const title=document.createElement('strong'); title.textContent=e.title;
      const data=document.createElement('small'); data.textContent=[e.department,e.start,e.end!==e.start?e.end:'',e.location].filter(Boolean).join(' · ');
      const badges = document.createElement('div');
      badges.className = 'badges';
      if (e.recurrence) badges.append(makeBadge('Recurring: ' + e.recurrence));
      const others = overlaps.get(e);
      if (others?.length) {
        const label = others.slice(0, 2).join(', ') + (others.length > 2 ? ` +${others.length - 2} more` : '');
        badges.append(makeBadge('Overlaps: ' + label, true));
      }
      const edit=document.createElement('button'); edit.textContent='Edit';
      edit.onclick=()=>{
        hideDiff(); editing=e; $('dept').value=e.department; $('day').checked=e.start.length===10;
        savedStartTime=e.start.length>10?e.start.slice(11,16):'09:00';
        savedEndTime=e.end.length>10?e.end.slice(11,16):'';
        $('day').onchange();
        for (const field of ['title','location','url']) $(field).value=e[field];
        for (const field of ['start','end']) $(field).value=e[field].replace(' ','T');
        $('mode').textContent='Edit event'; $('submit').textContent='Update event'; $('cancel').hidden=false; $('title').focus();
      };
      const remove=document.createElement('button'); remove.textContent='Remove';
      remove.onclick=()=>{
        if (!confirm('Remove “'+e.title+'” from the calendar?')) return;
        events=events.filter(x=>x!==e); if (editing===e) reset(); commit();
      };
      row.append(title, data);
      if (badges.childElementCount) row.append(badges);
      row.append(edit,' ',remove); $('list').append(row);
    }
  }
  function commit(){
    hideDiff();
    events.sort((a,b)=>a.start.localeCompare(b.start));
    render(); onChange(JSON.stringify(events)); message('Changes staged. Use the CMS publish button to put them online.');
  }
  function renderDiffList(heading, cls, items, format) {
    if (!items.length) return;
    const h = document.createElement('h4');
    h.className = cls;
    h.textContent = `${heading} (${items.length})`;
    const ul = document.createElement('ul');
    ul.className = 'diff-list ' + cls;
    for (const item of items.slice(0, 100)) {
      const li = document.createElement('li');
      li.textContent = format(item);
      ul.append(li);
    }
    if (items.length > 100) {
      const li = document.createElement('li');
      li.textContent = `…and ${items.length - 100} more`;
      ul.append(li);
    }
    $('diff-body').append(h, ul);
  }
  $('day').onchange=()=>{
    if ($('day').checked) {
      if ($('start').type==='datetime-local' && $('start').value.includes('T')) savedStartTime=$('start').value.slice(11,16);
      if ($('end').type==='datetime-local' && $('end').value.includes('T')) savedEndTime=$('end').value.slice(11,16);
    }
    for (const id of ['start','end']) {
      const v=$(id).value;
      $(id).type=$('day').checked?'date':'datetime-local';
      if (v) {
        const time=id==='start'?savedStartTime:savedEndTime;
        $(id).value=$('day').checked?v.slice(0,10):(time?v.slice(0,10)+'T'+time:'');
      }
    }
  };
  $('cancel').onclick=reset;
  $('manual').onsubmit=event=>{
    event.preventDefault();event.stopPropagation();
    const dept=department(); if(!dept)return;
    const e={department:dept};
    for (const field of ['title','location','url']) e[field]=$(field).value.trim();
    const checkedUrl = safeHttpsUrl(e.url);
    if (checkedUrl === null) return message('Enter a valid https:// link or leave it blank.');
    e.url = checkedUrl;
    e.start=$('start').value.replace('T',' '); e.end=$('end').value.replace('T',' ')||e.start;
    if (editing?.recurrence) e.recurrence = editing.recurrence;
    if (!e.title || e.end<e.start) return message('Check the title and end time.');
    if (events.some(x=>x!==editing && signature(x)===signature(e))) return message('This title and start time are already listed.');
    if (editing) events[events.indexOf(editing)]=e; else events.push(e);
    reset();commit();
  };
  $('dept').oninput=hideDiff;
  $('preview').onchange=hideDiff;
  let fileSeq=0;
  $('file').onchange=async()=>{
    const seq=++fileSeq;
    const file=$('file').files[0];
    $('file').value=''; $('review').hidden=true; hideDiff();
    if(!file)return;
    const dept=department();
    if (!dept) { $('report').textContent='Enter the department above and choose the file again.';return; }
    try{
      if(file.size>2*1024*1024) throw Error('Choose a file smaller than 2 MB.');
      const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
      const contents=await file.text();
      if(seq!==fileSeq)return;
      const {rows,warnings}=parseEvents(contents,dept,today);
      const seen = new Set();
      pending = rows.filter(e=>{const k=signature(e);if(seen.has(k))return false;seen.add(k);return true;});
      const existingKeys = new Set(events.map(signature));
      const newCount = pending.filter(e => !existingKeys.has(signature(e))).length;
      $('report').textContent=dept+' · '+pending.length+' eligible ('+newCount+' new) · '+(rows.length-pending.length)+' file duplicates skipped. '+warnings.join(' ');
      $('preview').replaceChildren();
      previewBoxes = [];
      for (const e of pending){
        const label=document.createElement('label'), box=document.createElement('input');box.type='checkbox';
        previewBoxes.push(box);
        label.append(box,' '+e.start+(e.end!==e.start?' – '+e.end:'')+' · '+e.title+(e.location?' · '+e.location:''));
        if (e.recurrence) { label.append(' ', makeBadge('Recurring: ' + e.recurrence)); }
        $('preview').append(label);
      }
      $('review').hidden=!pending.length;
    }catch(error){$('report').textContent='Import failed. '+error.message;}
  };
  $('toggle').onclick=()=>{
    hideDiff();
    const select=previewBoxes.some(b=>!b.checked);previewBoxes.forEach(b=>b.checked=select);
  };
  $('import').onclick=()=>{
    const checked=pending.filter((_,i)=>previewBoxes[i]?.checked);
    if(!checked.length)return message('Select events for the calendar first.');
    hideDiff();
    for(const e of checked)if(!events.some(x=>signature(x)===signature(e))) events.push(e);
    $('review').hidden=true;$('report').textContent='';pending=[];previewBoxes=[];commit();
  };
  $('preview-replace').onclick=()=>{
    const dept = department(); if (!dept) return;
    const checked = pending.filter((_, i) => previewBoxes[i]?.checked);
    if (!checked.length) return message('Select the events that should replace '+dept+'.');
    if(checked.some(e=>e.department!==dept))return message('The department changed. Choose the calendar file again.');
    const diff = diffDepartmentEvents(events, dept, checked);
    pendingReplace = { dept, checked };
    $('diff-body').replaceChildren();
    $('diff-summary').textContent = `Preview replacement for ${dept}: +${diff.added.length} added · -${diff.removed.length} removed · ~${diff.changed.length} changed`;
    renderDiffList('Added', 'diff-add', diff.added, e => `${e.start} · ${e.title}`);
    renderDiffList('Removed', 'diff-rem', diff.removed, e => `${e.start} · ${e.title}`);
    renderDiffList('Changed', 'diff-chg', diff.changed, c => `${c.next.start} · ${c.next.title} (${c.fields.join(', ')})`);
    if (!diff.added.length && !diff.removed.length && !diff.changed.length) {
      const p = document.createElement('p');
      p.textContent = 'No differences from the current schedule for ' + dept + '.';
      $('diff-body').append(p);
    }
    $('diff').hidden = false;
    message('Read-only preview ready. Click Apply replacement to stage these changes.');
  };
  $('cancel-replace').onclick=()=>{ hideDiff(); message('Replacement preview cancelled.'); };
  $('apply-replace').onclick=()=>{
    if (!pendingReplace) return;
    const { dept, checked } = pendingReplace;
    if(department()!==dept){hideDiff();return message('Review the selected department again.');}
    if(editing?.department===dept)reset();
    const preservedUrls = new Map(events.filter(e => e.department === dept && e.url).map(e => [signature(e), e.url]));
    const nextDept = checked.map(e => e.url ? e : (preservedUrls.has(signature(e)) ? { ...e, url: preservedUrls.get(signature(e)) } : e));
    events = [...events.filter(e => e.department !== dept), ...nextDept];
    hideDiff();
    $('review').hidden=true; $('report').textContent=''; pending=[]; previewBoxes=[];
    commit();
  };
  function sync(raw){
    if(raw===JSON.stringify(events))return;
    try {
      const parsed = JSON.parse(raw || '[]');
      const normalized = normalizeEvents(parsed);
      if (!normalized) throw Error('Invalid event list format.');
      events = normalized;
    } catch {
      events = [];
      message('Could not read saved calendar events. Check assets/department-events.json before publishing.');
      render();
      return;
    }
    hideDiff(); reset(); render();
  }
  sync(value);render();return {sync};
}
