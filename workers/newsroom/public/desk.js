'use strict';
const $=id=>document.getElementById(id);
const app=$('app'),modal=$('modal');
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const btn=(text,cmd,id='',cls='alt')=>`<button type="button" class="${esc(cls)}" data-cmd="${esc(cmd)}" data-id="${esc(id)}">${esc(text)}</button>`;
const submit=(text,action='',cls='')=>`<button type="submit" value="${esc(action)}" class="${esc(cls)}">${esc(text)}</button>`;
const input=(label,key,value='',type='text',max=150,required=true)=>`<label>${esc(label)}<input name="${esc(key)}" type="${esc(type)}" maxlength="${esc(max)}" value="${esc(value)}" ${required?'required':''}></label>`;
const area=(label,key,value='',rows=3,max=3000)=>`<label>${esc(label)}<textarea name="${esc(key)}" rows="${esc(rows)}" maxlength="${esc(max)}">${esc(value)}</textarea></label>`;
const select=(label,key,list,value)=>`<label>${esc(label)}<select name="${esc(key)}">${list.map(item=>{
  const [id,text]=Array.isArray(item)?item:[item,item];
  return `<option value="${esc(id)}" ${String(id)===String(value)?'selected':''}>${esc(text)}</option>`;
}).join('')}</select></label>`;
const site='https://thepanthervision.com';
const link=(text,path)=>`<a target="_blank" rel="noopener noreferrer" href="${esc(site+path)}">${esc(text)} ↗</a>`;
let data,me,current,view='My desk',filter='All',term='',dirty=false,timer;
let viewSeq=0,draftSeq=0,savingDraft=false,submittingDraft=false;
let storySearch='',storyDesk='',storyPerson='',storyOverdue=false,storyLimit=20,calMonth='';
let auditType='all',auditState=null,auditLoading=false,auditSeq=0;
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
const time=t=>new Date(t*1000).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'});
const person=id=>data.team.find(u=>u.id===id);
const name=id=>esc(person(id)?.name||'Unassigned');
const level=u=>data.roles.indexOf(u.role)-1; // Administrator precedes Advisor at level zero.
const manages=(u,s)=>level(u)<3 || (level(u)===3 && u.desk===s.desk);
const active=()=>data.team.filter(u=>u.active);
const people=users=>users.map(u=>[u.id,u.name+' · '+u.role]);
const byDue=(a,b)=>(a.due||'9999-99-99').localeCompare(b.due||'9999-99-99');
const editing=s=>['Assigned','In progress','Changes requested'].includes(s.stage);
const late=s=>editing(s)&&Boolean(s.due)&&s.due<today();
const tag=s=>`<span class="tag ${['Published','Approved'].includes(s.stage)?'done':''}">${esc(s.stage)}</span>`;
const form=(action,body)=>`<form data-action="${esc(action)}">${body}</form>`;
function feedback(text){
  const box=$('feedback'); (modal.open?modal:document.body).append(box);
  box.hidden=false;box.textContent=text;clearTimeout(timer);timer=setTimeout(()=>box.hidden=true,6500);
}
function close(){document.body.append($('feedback'));modal.close();modal.innerHTML=''}
function popup(title,content){
  close();modal.innerHTML=`<div class="tools"><h2>${esc(title)}</h2>${btn('Close','close')}</div>`+content;
  modal.showModal();
}
modal.oncancel=e=>{e.preventDefault();close()};
async function api(action,params={}){
  let res;
  try{
    res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...params,action})});
  }catch{
    throw Error('Network error. Your text is still here—copy it or retry when connected.');
  }
  const result=await res.json().catch(()=>({}));
  if(res.status===401 && action!=='login'){
    if(dirty||['save','submit'].includes(action))throw Error('Session expired. Copy your summary and article text before signing in again.');
    const hadSession=!!me;
    login();
    throw Error(hadSession?'Sign in again to continue.':'Sign in to continue.');
  }
  if(!res.ok){
    if(res.status===409 && ['save','submit'].includes(action)){
      throw Error(result.error||'This story changed elsewhere. Copy your summary and article text, then reopen the story.');
    }
    throw Error(result.error||'Unable to complete this request ('+res.status+'). Copy your text if editing and retry.');
  }
  return result;
}
async function apiPath(path,options={}){
  let res;
  try{
    res=await fetch(path,options);
  }catch{
    throw Error('Network error. Try again when connected.');
  }
  const result=await res.json().catch(()=>({}));
  if(res.status===401){
    const hadSession=!!me;
    login();
    throw Error(hadSession?'Sign in again to continue.':'Sign in to continue.');
  }
  if(!res.ok)throw Error(result.error||'Unable to complete this request ('+res.status+').');
  return result;
}
let resetInfo=null;
const identity=(email='',readonly=false)=>`<label>Email address<input required name="email" autocomplete="username" type="email" maxlength="254" value="${esc(email)}" ${readonly?'readonly':''}></label>`;
const passwordField=(label,newPassword=false,repeat=false)=>`<label>${label}<input type="password" required maxlength="256" name="${repeat?'repeat':'password'}" autocomplete="${newPassword?'new-password':'current-password'}"></label>`;
const showPasswords='<label class="choice"><input type="checkbox" name="showPasswords">Show password</label>';
function login(email='',message=''){
  revokePhoto();close();data=me=current=resetInfo=null;dirty=false;savingDraft=false;submittingDraft=false;viewSeq++;draftSeq++;view='My desk';term='';filter='All';
  storySearch='';storyDesk='';storyPerson='';storyOverdue=false;storyLimit=20;calMonth='';auditSeq++;auditType='all';auditState=null;auditLoading=false;
  $('nav').innerHTML=$('user').innerHTML='';
  app.innerHTML=`<section class="login"><p class="kicker">Staff access</p><h1>Sign in to your desk</h1>
  ${message?'<p role="status">'+esc(message)+'</p>':''}
  ${form('login',identity(email)+passwordField('Password')+showPasswords+submit('Sign in →'))}
  <p class="muted">First sign-in or switching from an access key? Use the link below.</p>
  ${btn('Forgot password?','forgot','','textBtn')}
  <hr>${link('Read The Panther Vision','/')}</section>`;
}
function forgot(email=''){
  resetInfo=null;
  app.innerHTML=`<section class="login"><p class="kicker">Staff access</p><h1>Set or reset your password</h1>
    <p>Enter your newsroom email for a one-time link. It expires in 30 minutes.</p>
    ${form('forgot',identity(email)+submit('Email me a link'))}${btn('Back to sign in','backLogin','','textBtn')}</section>`;
}
async function readLink(){
  const token=location.hash.slice('#password='.length);
  history.replaceState(null,'',location.pathname);
  login();
  app.textContent='Checking your link…';
  try{
    const info=await api('link',{token});
    resetInfo={...info,token};
    app.innerHTML=`<section class="login"><p class="kicker">Staff access</p><h1>Choose your password</h1>
      <p>Use at least 15 characters. A phrase of several unrelated words works well. Choose a password you don’t use for college email.</p>
      ${form('setPassword',identity(info.email,true)+passwordField('New password',true)+passwordField('Confirm password',true,true)+showPasswords+submit('Save password'))}
      ${btn('Back to sign in','backLogin','','textBtn')}</section>`;
  }catch(e){login('',e.message)}
}
// Derive on the device. The server stores a separately keyed verifier.
async function derive(password,salt){
  const enc=new TextEncoder();
  const material=await crypto.subtle.importKey('raw',enc.encode(password.normalize('NFC')),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode('panther-password-v1:'+salt),iterations:600000},material,256);
  return Array.from(new Uint8Array(bits),b=>b.toString(16).padStart(2,'0')).join('');
}
async function passwordAction(action,body){
  if(action==='forgot'){
    await api('forgot',{email:body.email});
    app.innerHTML=`<section class="login"><h1>Check your email</h1>
      <p>If this address belongs to an active staff account, a link will arrive shortly. Check junk mail too. The link is valid for 30 minutes.</p>
      ${btn('Back to sign in','backLogin')}</section>`;
  }else if(action==='setPassword'){
    if(!resetInfo)throw Error('Request a new password link.');
    if(body.password!==body.repeat)throw Error('The passwords do not match.');
    if([...body.password.trim()].length<15)throw Error('Use at least 15 characters.');
    const {email,salt,token}=resetInfo;
    await api(action,{token,proof:await derive(body.password,salt)});
    login(email,'Password saved. Sign in with your new password.');
  }else{
    const {salt}=await api('salt',{email:body.email});
    await api('login',{email:body.email,proof:await derive(body.password,salt)});
    await dashboard();
  }
}
function card(s){
  return `<div class="item"><div class="row">${tag(s)}<small>${esc(s.desk)}</small></div>
  ${btn(s.title,'open',s.id,'title')}<div class="muted">${name(s.writer)} · Editor ${name(s.editor)} · ${esc(s.term)}
  ${s.due?' · <span class="'+(late(s)?'late':'')+'">'+(late(s)?'Overdue':'Due')+' '+esc(s.due)+'</span>':''}</div></div>`;
}
const list=stories=>stories.map(card).join('')||'<p class="muted">No stories here yet.</p>';
function directory(){
  const reports=id=>active().filter(u=>u.manager===id);
  const tile=u=>`<div class="item"><strong>${name(u.id)}</strong> · ${esc(u.role)} · ${esc(u.desk)}
    <div class="muted">${u.active?u.joined?'Active':'Invited':'Inactive'} ${u.email?' · '+esc(u.email):''}</div>
    ${u.manager?'Reports to '+name(u.manager):'No supervisor'}<p>${reports(u.id).length?'Supervises '+reports(u.id).map(v=>name(v.id)).join(', '):''}</p>
    ${me.id!==u.id && level(me)<2 && (level(me)<0||level(u)>level(me))?btn('Manage','staff',u.id):''}</div>`;
  return `<section><h2>Staff directory</h2>${data.team.map(tile).join('')}</section>`;
}
function filteredStories(stories){
  const needle=storySearch.trim().toLowerCase();
  const pid=storyPerson?Number(storyPerson):0;
  return stories.filter(s=>{
    if(filter!=='All'&&s.stage!==filter)return false;
    if(storyDesk&&s.desk!==storyDesk)return false;
    if(pid&&s.writer!==pid&&s.editor!==pid)return false;
    if(storyOverdue&&!late(s))return false;
    if(needle){
      const hay=[s.title,s.summary||'',person(s.writer)?.name||'',person(s.editor)?.name||'',s.desk].join(' ').toLowerCase();
      if(!hay.includes(needle))return false;
    }
    return true;
  });
}
function storyResultsHtml(stories){
  const matches=filteredStories(stories);
  const shown=matches.slice(0,storyLimit);
  const more=matches.length>shown.length?`<div class="more-row"><span class="muted">Showing ${shown.length} of ${matches.length} stories</span>${btn('Load more','moreStories')}</div>`
    :matches.length?`<p class="muted">Showing ${matches.length} of ${matches.length} stories</p>`:'';
  return list(shown)+more;
}
function renderStoryResults(){
  const box=$('story-results');
  if(!box||!data)return;
  const stories=data.stories.filter(s=>!term||s.term===term);
  box.innerHTML=storyResultsHtml(stories);
}
function shiftMonth(ym,delta){
  const [y,m]=ym.split('-').map(Number);
  const dt=new Date(Date.UTC(y,m-1+delta,1));
  return dt.getUTCFullYear()+'-'+String(dt.getUTCMonth()+1).padStart(2,'0');
}
function stageClass(stage){
  return 'stage-'+String(stage||'').toLowerCase().replace(/[^a-z0-9]+/g,'-');
}
function calendarGridHtml(stories){
  const currentMonth=calMonth||today().slice(0,7);
  calMonth=currentMonth;
  const [y,m]=currentMonth.split('-').map(Number);
  const first=new Date(Date.UTC(y,m-1,1));
  const label=first.toLocaleString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
  const startDow=first.getUTCDay();
  const daysInMonth=new Date(Date.UTC(y,m,0)).getUTCDate();
  const totalCells=Math.ceil((startDow+daysInMonth)/7)*7;
  const byDate=new Map();
  for(const s of stories){
    if(!s.due||['Published','Declined'].includes(s.stage))continue;
    if(!byDate.has(s.due))byDate.set(s.due,[]);
    byDate.get(s.due).push(s);
  }
  const todayStr=today();
  const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=>`<div class="cal-head">${d}</div>`).join('');
  let cells='';
  for(let i=0;i<totalCells;i++){
    const dt=new Date(Date.UTC(y,m-1,i-startDow+1));
    const iso=dt.toISOString().slice(0,10);
    const inMonth=dt.getUTCMonth()===m-1;
    const pills=(byDate.get(iso)||[]).map(s=>`<button type="button" class="cal-pill ${esc(stageClass(s.stage))} ${late(s)?'cal-late':''}" data-cmd="open" data-id="${esc(s.id)}" title="${esc(s.title+' — '+s.stage)}">${esc(s.title)}</button>`).join('');
    cells+=`<div class="cal-cell ${inMonth?'':'cal-out'} ${iso===todayStr?'cal-today':''}"><span class="cal-day">${dt.getUTCDate()}</span>${pills}</div>`;
  }
  return `<div class="cal-bar"><div class="row">${btn('← Prev','calPrev')}${btn('Today','calToday')}${btn('Next →','calNext')}</div><h3>${esc(label)}</h3></div><div class="cal-grid">${days}${cells}</div>`;
}
function diffLines(oldText,newText){
  const a=String(oldText??'').split('\n');
  const b=String(newText??'').split('\n');
  let start=0;
  while(start<a.length&&start<b.length&&a[start]===b[start])start++;
  let endA=a.length-1,endB=b.length-1;
  while(endA>=start&&endB>=start&&a[endA]===b[endB]){endA--;endB--;}
  const out=[];
  for(let i=0;i<start;i++)out.push({type:'same',text:a[i]});
  const midA=a.slice(start,endA+1),midB=b.slice(start,endB+1);
  if(midA.length*midB.length>160000){
    for(const t of midA)out.push({type:'del',text:t});
    for(const t of midB)out.push({type:'add',text:t});
  }else{
    const n=midA.length,m=midB.length;
    const dp=Array.from({length:n+1},()=>new Uint16Array(m+1));
    for(let i=n-1;i>=0;i--){
      for(let j=m-1;j>=0;j--){
        dp[i][j]=midA[i]===midB[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
      }
    }
    let i=0,j=0;
    while(i<n&&j<m){
      if(midA[i]===midB[j]){out.push({type:'same',text:midA[i]});i++;j++;}
      else if(dp[i+1][j]>=dp[i][j+1]){out.push({type:'del',text:midA[i]});i++;}
      else{out.push({type:'add',text:midB[j]});j++;}
    }
    while(i<n)out.push({type:'del',text:midA[i++]});
    while(j<m)out.push({type:'add',text:midB[j++]});
  }
  for(let i=endA+1;i<a.length;i++)out.push({type:'same',text:a[i]});
  return out;
}
function renderDiffBlock(parent,label,oldText,newText){
  const wrap=document.createElement('div');
  wrap.className='diff-block';
  const heading=document.createElement('h4');
  heading.textContent=label;
  const pre=document.createElement('pre');
  pre.className='diff';
  const ops=diffLines(oldText,newText);
  if(!ops.some(op=>op.type!=='same')){
    const sameNote=document.createElement('span');
    sameNote.textContent='No changes.';
    pre.appendChild(sameNote);
  }else{
    for(const op of ops){
      const el=document.createElement(op.type==='add'?'ins':op.type==='del'?'del':'span');
      el.textContent=(op.type==='add'?'+ ':op.type==='del'?'- ':'  ')+op.text;
      pre.appendChild(el);
    }
  }
  wrap.appendChild(heading);
  wrap.appendChild(pre);
  parent.appendChild(wrap);
}
function snapshotEntries(history){
  const entries=[];
  for(const a of history||[]){
    if(!a.snapshot)continue;
    try{
      const snap=JSON.parse(a.snapshot);
      if(snap&&typeof snap==='object')entries.push({id:a.id,created:a.created,actor:a.actor,action:a.action,snap});
    }catch{}
  }
  return entries;
}
function renderStoryDiff(pairIndex=0){
  const box=$('story-diff');
  if(!box||!current)return;
  const snaps=snapshotEntries(current.history);
  if(snaps.length<2){box.innerHTML='';return;}
  const idx=Math.max(0,Math.min(snaps.length-2,Number(pairIndex)||0));
  const newer=snaps[idx],older=snaps[idx+1];
  const pairOptions=snaps.slice(0,-1).map((e,i)=>[i,time(snaps[i+1].created)+' → '+time(e.created)+' ('+e.action+')']);
  box.innerHTML=`<section><h2>Compare revisions</h2>${select('Revisions','diffPair',pairOptions,idx)}<div id="diff-output"></div></section>`;
  const out=$('diff-output');
  if(!out)return;
  if(older.snap.title!==undefined&&newer.snap.title!==undefined){
    renderDiffBlock(out,'Title',older.snap.title||'',newer.snap.title||'');
  }
  renderDiffBlock(out,'Summary',older.snap.summary||'',newer.snap.summary||'');
  renderDiffBlock(out,'Body',older.snap.body||'',newer.snap.body||'');
}
function auditRowHtml(ev){
  if(ev.source==='mail'){
    return `<div class="item"><div class="audit-meta"><span class="tag ${esc('badge-'+ev.status)}">${esc(ev.status)}</span><small>${esc(ev.kind)}</small>
      <time>${ev.sent>0?time(ev.sent):ev.started?time(ev.started):'Queued'}</time></div>
      <strong>${esc(ev.recipientName)}</strong> · <span class="muted">${esc(ev.recipientMasked)} · Attempts: ${esc(ev.attempts)}</span></div>`;
  }
  const heading=ev.storyTitle?`${esc(ev.action)} · ${esc(ev.storyTitle)}`:esc(ev.action);
  return `<div class="item"><div class="audit-meta"><span class="tag">story</span><time>${ev.created?time(ev.created):''}</time></div>
    <strong>${esc(ev.actorName)}</strong> · ${heading}${ev.note?'<p class="note">'+esc(ev.note)+'</p>':''}</div>`;
}
function auditViewHtml(){
  const tabs=[['all','All'],['story','Story activity'],['mail','Mail delivery']];
  const items=auditState?.events||[];
  const hasMore=Boolean(auditState?.nextBefore);
  const body=auditLoading&&!items.length?'<p class="muted">Loading audit log…</p>'
    :items.map(auditRowHtml).join('')||'<p class="muted">No audit entries found.</p>';
  return `<section><div class="tools"><h2>Audit log</h2><div class="row">${tabs.map(([k,l])=>btn(l,'auditType',k,auditType===k?'active':'')).join('')}${btn('Refresh','auditRefresh')}</div></div>
    ${body}${hasMore?'<div class="more-row"><span class="muted">Loaded '+items.length+' entries</span>'+btn('Load older entries','auditMore')+'</div>':''}</section>`;
}
async function loadAudit(append=false){
  if(append&&auditLoading)return;
  const request=++auditSeq;
  auditLoading=true;
  const params=new URLSearchParams({type:auditType,limit:'50'});
  if(append&&auditState?.nextBefore)params.set('before',auditState.nextBefore);
  try{
    const res=await apiPath('/api/audit?'+params.toString());
    if(request!==auditSeq || view!=='Audit Log')return;
    if(append&&auditState){
      const existing=new Set(auditState.events.map(e=>e.source+':'+e.id));
      const merged=[...auditState.events,...res.events.filter(e=>!existing.has(e.source+':'+e.id))];
      auditState={...res,events:merged};
    }else{
      auditState=res;
    }
    const box=$('audit-panel');
    if(box&&view==='Audit Log')box.innerHTML=auditViewHtml();
  }catch(err){
    if(request===auditSeq)feedback(err.message);
  }finally{
    if(request===auditSeq)auditLoading=false;
  }
}
async function dashboard(){
  const seq=++viewSeq;
  const nextData=await api('dashboard');
  if(seq!==viewSeq)return;
  revokePhoto();data=nextData;me=data.me;current=null;
  const edit=level(me)<4;
  const canAudit=level(me)<=0;
  const pages=['My desk','Stories','Calendar','Staff','Portfolio','Announcements',...(canAudit?['Audit Log']:[])];
  if(!pages.includes(view))view='My desk';
  $('user').innerHTML=`${name(me.id)} · ${esc(me.role)} ${btn('Change password','changePassword')} ${btn('Sign out','logout')}`;
  $('nav').innerHTML=pages.map(v=>`<button type="button" class="${v===view?'active':''}" data-cmd="view" data-view="${esc(v)}">${esc(v)}</button>`).join('')+link('Newspaper Builder','/admin/edition')+(edit?link('Decap CMS','/admin/'):'');
  const all=data.stories;
  const stories=all.filter(s=>!term||s.term===term);
  const mine=stories.filter(s=>s.writer===me.id||s.editor===me.id);
  const review=stories.filter(s=>['Submitted','Pitch'].includes(s.stage) && s.writer!==me.id && manages(me,s));
  let html=`<div class="tools"><div><small>${esc(me.desk)} · ${today()}</small><h1>${esc(view)}</h1></div><div class="row">
  ${view==='Staff'&&level(me)<2?btn('Invite staff','staff','',''):''}
  ${btn('Pitch a story','pitch')}${edit?btn('Assign story','assign','',''):''}</div></div>`;
  if(view==='Audit Log')html+='<div id="audit-panel">'+auditViewHtml()+'</div>';
  else if(view==='Announcements')html+='<section><div class="tools"><h2>Staff updates</h2>'+ (edit?btn('New announcement','compose','',''):'') +btn('Refresh','back')+'</div>'+noticeList()+'</section>';
  else if(view==='Staff')html+=directory();
  else {
    html+=select('Semester','termFilter',[['','All semesters'],...new Set(all.map(s=>s.term))],term);
    if(view==='My desk'){
      html+='<div class="stats">'+[['In progress',mine.filter(editing)],['To review',review],['Overdue',stories.filter(late)],['Published',stories.filter(s=>s.stage==='Published')]].map(([label,items])=>'<div><b>'+items.length+'</b>'+label+'</div>').join('')+'</div>';
      html+=`<div class="grid spread"><div>${edit?'<section><h2>Review queue</h2>'+list(review)+'</section>':''}
        <section><h2>My assignments</h2>${list(mine.filter(s=>!['Published','Declined'].includes(s.stage)).sort(byDue))}</section></div>
        <aside><section><h2>Announcements</h2><div class="row">${edit?btn('New announcement','compose','',''):''}${btn('View all','announcements')}</div>${noticeList(true)}</section>
        <section><h3>Reminders</h3>${data.mail?'Email notifications are enabled. Deadline reminders run daily.':'Email delivery is off. Check your desk for deadlines and review requests.'}</section></aside></div>`;
    }else if(view==='Calendar'){
      html+='<section><div class="tools"><h2>Coverage deadlines</h2>'+link('Campus events','/pages/events')+'</div>'+calendarGridHtml(stories)+'<h3>Upcoming list</h3>'+list(stories.filter(s=>s.due&&!['Published','Declined'].includes(s.stage)).sort(byDue))+'</section>';
    }else if(view==='Portfolio'){
      html+='<section><h2>My published work</h2>'+list(stories.filter(s=>s.writer===me.id&&s.stage==='Published'))+'</section>';
    }else{
      const tabs=['All','Pitch','Assigned','In progress','Submitted','Changes requested','Approved','Published','Declined'];
      const staffChoices=[['','Anyone'],...data.team.map(u=>[u.id,u.name])];
      html+=`<section><div class="tabs">${tabs.map(v=>btn(v,'filter',v,filter===v?'active':'')).join('')}</div>
        <div class="filters">
          <label>Search<input type="search" name="storySearch" maxlength="120" value="${esc(storySearch)}" placeholder="Title, summary, or author"></label>
          ${select('Section','storyDesk',[['','All sections'],...data.desks],storyDesk)}
          ${select('Writer or editor','storyPerson',staffChoices,storyPerson)}
          <label class="choice"><input type="checkbox" name="storyOverdue" ${storyOverdue?'checked':''}>Overdue only</label>
        </div>
        <div class="row">${btn('Clear filters','clearFilters')}</div>
        <div id="story-results">${storyResultsHtml(stories)}</div></section>`;
    }
  }
  app.innerHTML=html;window.scrollTo(0,0);
  if(view==='Audit Log'&&!auditState)loadAudit(false);
}
function staff(id){
  const u=person(id)||{};
  const emailSection=id&&level(me)<0?`<div class="danger-divider"><h3>Update email address</h3>
    <p class="muted">Changing the email signs this user out of all active sessions and invalidates existing password links.</p>
    ${form('staffEmail',input('New email address','email',u.email,'email',254)+
      '<label class="choice"><input type="checkbox" name="sendLink" '+(data.mail&&u.active?'checked':'disabled')+'>Email a new setup or reset link</label>'+
      submit('Update email','','alt'))}</div>`:'';
  popup(id?'Manage staff member':'Invite a staff member',form('staff',
    input('Full name','name',u.name,'text',90)+(id?'<p>'+esc(u.email)+'</p>':input('Email address','email','','email',254))+
    '<div class="grid">'+select('Position','role',data.roles.slice(level(me)<0?0:level(me)+2),u.role||'Writer')+select('Section','desk',data.desks,u.desk||me.desk)+'</div>'+
    select('Reports to','manager',[['','No supervisor'],...people(active().filter(p=>p.id!==id && level(p)<4))],u.manager)+
    (id?select('Account','active',[[1,'Active'],[0,'Deactivate']],u.active):'')+
    '<div class="row">'+submit(id?'Save changes':'Email invitation')+(id&&u.active?btn('Email password link','reset',id):'')+'</div>')+emailSection);
  for(const el of modal.querySelectorAll('form'))el.dataset.id=id;
}
function assignment(assign,id){
  const s=id?current.story:{};
  const year=today().slice(0,4),month=+today().slice(5,7);
  popup(assign?'Assign a story':'Pitch a story',form(assign?'assign':'create',
    input('Headline or working title','title',s.title,'text',200)+
    '<div class="grid">'+select('Section','desk',assign&&level(me)===3?[me.desk]:data.desks,s.desk||me.desk)+
    input('Semester','term',s.term||term||(month<6?'Spring ':month<9?'Summer ':'Fall ')+year,'text',45)+'</div>'+
    (assign?select('Assigned to','writer',people(active()),s.writer)+input('Due date (Eastern time)','due',s.due,'date'):'')+
    select('Reviewing editor','editor',people(active().filter(p=>level(p)<4)),s.editor||(assign?me.id:me.manager))+
    area(assign?'Brief or instructions':'Pitch','note')+submit(assign?'Assign story':'Send pitch')));
  modal.querySelector('form').dataset.id=id;
}
function snapshotHtml(raw){
  if(!raw)return '';
  try{
    const snap=JSON.parse(raw);
    return '<details><summary>View version</summary><pre>'+esc((snap?.summary||'')+'\n\n'+(snap?.body||''))+'</pre></details>';
  }catch{
    return '<p class="muted">Version snapshot unavailable.</p>';
  }
}
function historyHtml(history){
  return '<h2>History</h2>'+history.map(a=>`<div class="item"><strong>${name(a.actor)}</strong> · ${esc(a.action)}<br><time>${time(a.created)}</time>
    <p class="note">${esc(a.note)}</p>${snapshotHtml(a.snapshot)}</div>`).join('');
}
async function refreshHistory(storyId,seq,viewToken,expectedVersion){
  try{
    const res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'open',id:storyId})});
    if(!res.ok)return;
    const refreshed=await res.json().catch(()=>null);
    if(!refreshed?.story || seq!==draftSeq || viewToken!==viewSeq || current?.story.id!==storyId)return;
    if(refreshed.story.version!==expectedVersion){
      if(refreshed.story.version>expectedVersion){
        feedback('Draft saved, but a newer server version exists. Copy your text and reopen before saving again.');
      }
      return;
    }
    current.history=refreshed.history;
    const box=$('story-history');
    if(box)box.innerHTML=historyHtml(refreshed.history);
    renderStoryDiff();
  }catch{}
}
async function openStory(id){
  const seq=++viewSeq;
  const next=await api('open',{id});
  if(seq!==viewSeq)return;
  revokePhoto();current=next;
  const {story:s,history}=current;
  const canReview=manages(me,s)&&s.writer!==me.id;
  const writer=person(s.writer);
  const reminderUrl=writer?.email?'mailto:'+encodeURIComponent(writer.email)+'?subject='+encodeURIComponent('Panther Vision reminder — '+s.title)+'&body='+encodeURIComponent('Hi '+writer.name+',\n\nA quick reminder that “'+s.title+'” is due '+s.due+'. Please update your draft or leave a note if you need help.\n\nhttps://newsroom.thepanthervision.com/'):'';
  const reminder=canReview && editing(s) && reminderUrl
    ? '<p><a href="'+esc(reminderUrl)+'">Draft email reminder ↗</a></p>' : '';
  const writing=editing(s)&&me.id===s.writer;
  const publishing=level(me)<3&&s.stage==='Approved'&&canReview;
  app.innerHTML=`<div class="tools">${btn('← Back','back')}<span id="story-stage">${tag(s)}</span>
  ${manages(me,s)&&!['Published','Approved'].includes(s.stage)?btn('Assign or update','assign',id):''}</div>
  <div class="grid spread"><div><section><small>${esc(s.desk)} · ${esc(s.term)}</small><h1>${esc(s.title)}</h1>
  <p>${name(s.writer)} · Editor ${name(s.editor)} ${s.due?'· Due '+esc(s.due):''}</p>
  ${reminder}
  ${writing?form('draft',area('Summary','summary',s.summary,3,600)+area('Article draft · Markdown','body',s.body,16,65000)+
  '<div class="row">'+submit('Save draft','save','alt')+submit('Submit for review','submit')+'</div>'):
  '<p><strong>'+esc(s.summary)+'</strong></p><div class="copy">'+esc(s.body)+'</div>'}
  ${s.link?'<a href="'+esc(s.link)+'" target="_blank" rel="noopener">Read published story ↗</a>':''}
  </section>
  ${photoForm(current.photo,writing)}
  <div id="story-diff"></div>
  ${publishing?`<section><h2>Publishing handoff</h2><p>Copy the approved story into a new ${esc(s.desk)} entry in Decap. Review the formatting and publish there, then add the live article link below.</p>
  <div class="row">${btn('Copy article text','copyBody')}${btn('Download Markdown','download')}${decap(s,current.photo)}</div>
  ${form('published',input('Published URL','link','','url',600)+submit('Confirm publication'))}</section>`:''}
  </div><aside><section><h2>Review notes</h2>
  ${form('comment',area('Feedback','note')+'<div class="row">'+submit('Comment','comment','alt')+
    (canReview&&s.stage==='Pitch'?submit('Decline pitch','decline'):'')+
    (canReview&&['Submitted','Approved'].includes(s.stage)?submit('Request changes','revise','alt'):'')+
    (canReview&&s.stage==='Submitted'?submit('Approve','approve'):'')+'</div>')}
  </section><section id="story-history">${historyHtml(history)}</section></aside></div>`;
  renderStoryDiff();
  if(current.photo)await loadPhoto(id);
  window.scrollTo(0,0);
}
function download(){
  const s=current.story;
  const fields={title:s.title,author:person(s.writer)?.name||'Unknown',summary:s.summary,date:new Date().toISOString()};
  const md='---\n'+Object.entries(fields).map(([k,v])=>k+': '+JSON.stringify(v)).join('\n')+'\n---\n'+s.body+'\n';
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([md],{type:'text/markdown'}));
  a.download=(s.title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'story')+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
const unsaved=()=>dirty||savingDraft||submittingDraft;
const leave=()=>!unsaved()||confirm(savingDraft||submittingDraft?'A save is still in progress. Leave and discard unsaved draft changes?':'Discard unsaved draft changes?');
window.onbeforeunload=e=>{if(unsaved()){e.preventDefault();e.returnValue=''}};
document.oninput=e=>{
  if(e.target.closest('[data-action="draft"]')&&!submittingDraft)dirty=true;
  if(e.target.name==='storySearch'){storySearch=e.target.value;storyLimit=20;renderStoryResults();}
};
document.onchange=e=>{
  if(e.target.name==='showPasswords'){
    for(const box of e.target.form.querySelectorAll('input[name=password],input[name=repeat]'))box.type=e.target.checked?'text':'password';
  }
  if(e.target.name==='termFilter'){term=e.target.value;storyLimit=20;dashboard().catch(e=>feedback(e.message));}
  if(e.target.name==='storyDesk'){storyDesk=e.target.value;storyLimit=20;renderStoryResults();}
  if(e.target.name==='storyPerson'){storyPerson=e.target.value;storyLimit=20;renderStoryResults();}
  if(e.target.name==='storyOverdue'){storyOverdue=e.target.checked;storyLimit=20;renderStoryResults();}
  if(e.target.name==='diffPair'){renderStoryDiff(e.target.value);}
};
document.onclick=async e=>{
  const button=e.target.closest('button[data-cmd]');
  if(!button)return;
  const {cmd,id}=button.dataset;
  try{
    if(cmd==='compose')return composeNotice();
    if(cmd==='close')return close();
    if(cmd==='forgot')return forgot(document.querySelector('[name=email]')?.value);
    if(cmd==='backLogin')return login();
    if(cmd==='changePassword'){
      if(!confirm('Email a password reset link to '+me.email+'?'))return;
      await api('forgot',{email:me.email});
      return feedback('Check your inbox for a password link.');
    }
    if(cmd==='copyBody'){
      await navigator.clipboard.writeText(current.story.body);feedback('Copied');return;
    }
    if(cmd==='download')return download();
    if(cmd==='staff')return staff(+id);
    if(cmd==='reset'){
      const target=person(+id);
      if(!target?.email)return feedback('Staff email unavailable.');
      if(!confirm('Email a private password link to '+target.email+'?'))return;
      const result=await api('reset',{id});
      close();feedback(result.accepted?'Password email accepted for delivery.':'Could not send another link. Wait a minute and try again.');return;
    }
    if(cmd==='assign'){
      if(unsaved())return feedback('Save your draft first.');
      return assignment(true,+id);
    }
    if(cmd==='pitch'){
      if(unsaved())return feedback('Save your draft first.');
      return assignment(false,+id);
    }
    if(!leave())return;
    dirty=false;
    if(cmd==='moreStories'){storyLimit+=20;return renderStoryResults();}
    if(cmd==='clearFilters'){storySearch='';storyDesk='';storyPerson='';storyOverdue=false;filter='All';storyLimit=20;return await dashboard();}
    if(cmd==='calPrev'){calMonth=shiftMonth(calMonth||today().slice(0,7),-1);return await dashboard();}
    if(cmd==='calNext'){calMonth=shiftMonth(calMonth||today().slice(0,7),1);return await dashboard();}
    if(cmd==='calToday'){calMonth=today().slice(0,7);return await dashboard();}
    if(cmd==='auditType'){auditType=id;auditState=null;const box=$('audit-panel');if(box)box.innerHTML=auditViewHtml();return await loadAudit(false);}
    if(cmd==='auditRefresh'){auditState=null;const box=$('audit-panel');if(box)box.innerHTML=auditViewHtml();return await loadAudit(false);}
    if(cmd==='auditMore'){return await loadAudit(true);}
    if(cmd==='announcements'){view='Announcements';return await dashboard()}
    if(cmd==='acknowledge'||cmd==='closeNotice'){
      if(cmd==='closeNotice'&&!confirm('Close this announcement and stop outstanding reminders?'))return;
      await api(cmd,{noticeId:id});
      return await dashboard();
    }
    if(cmd==='logout'){await api('logout');return login()}
    if(cmd==='open')return await openStory(+id);
    if(cmd==='view'){view=button.dataset.view||view;filter='All';storyLimit=20;if(view==='Audit Log')auditState=null;}
    if(cmd==='filter'){filter=id;storyLimit=20;}
    await dashboard();
  }catch(err){feedback(err.message)}
};
document.onsubmit=async e=>{
  e.preventDefault();
  const f=e.target;
  const action=e.submitter?.value||f.dataset.action;
  if(['comment','photo','assign','create','notice','decline','revise','approve','published'].includes(action) && unsaved()){feedback('Save your draft first.');return}
  if(['save','submit'].includes(action) && (savingDraft||submittingDraft))return;
  const body=Object.fromEntries(new FormData(f));
  if(action==='notice'){
    body.people=new FormData(f).getAll('people').map(Number);
    body.ack=!!body.ack;body.emailStaff=!!body.emailStaff;
    const targets=active().filter(u=>u.id!==me.id&&(body.audience==='all'||(body.audience==='editors'&&level(u)<4)||(body.audience==='individual'&&body.people.includes(u.id))||body.audience===u.desk));
    if(!targets.length)return feedback('Choose at least one active recipient besides yourself.');
    if(!confirm((body.emailStaff?'Post and email':'Post in the newsroom for')+' '+targets.length+' staff member(s)?'))return;
  }
  if(f.dataset.id!==undefined)body.id=+f.dataset.id;
  else if(current)body.id=current.story.id;
  if(current)body.version=current.story.version;
  if(action==='staffEmail'){
    body.sendLink=!!body.sendLink;
    if(!confirm('Change this account email to '+body.email+'? This signs the user out of all sessions and invalidates existing password links.'))return;
  }
  if(action==='staff'&&!body.id&&data.mail){
    if(!confirm('Create this account and email the invitation to '+body.email+'?'))return;

  }
  if(action==='staff')body.active=body.active!=='0';
  if(action==='staff' && body.role==='Administrator'&&!confirm('Give this account full administrator access?'))return;
  if(action==='approve'&&!confirm('Approve this exact version for publication?'))return;
  const buttons=[...f.querySelectorAll('button')];
  buttons.forEach(b=>b.disabled=true);
  const summaryEl=action==='save'||action==='submit'?f.querySelector('[name=summary]'):null;
  const bodyEl=action==='save'||action==='submit'?f.querySelector('[name=body]'):null;
  const submittedStoryId=body.id,submittedVersion=body.version;
  const seq=(action==='save'||action==='submit')?++draftSeq:draftSeq;
  const viewToken=viewSeq;
  if(action==='save')savingDraft=true;
  if(action==='submit'){
    submittingDraft=true;
    if(summaryEl)summaryEl.disabled=true;
    if(bodyEl)bodyEl.disabled=true;
  }
  try{
    if(['login','setPassword','forgot'].includes(action))return await passwordAction(action,body);
    const result=action==='photo'?await uploadPhoto(body)
      :action==='staffEmail'?await apiPath('/api/staff/email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:body.id,email:body.email,sendLink:body.sendLink})})
      :await api(action,body);
    if(action==='save'){
      if(seq!==draftSeq || viewToken!==viewSeq || current?.story.id!==submittedStoryId || !f.isConnected)return;
      const nextVersion=Number.isInteger(result.version)?result.version:(Number(submittedVersion)||0)+1;
      current.story.version=nextVersion;
      current.story.summary=body.summary;
      current.story.body=body.body;
      current.story.stage='In progress';
      const stageBox=$('story-stage');
      if(stageBox)stageBox.innerHTML=tag(current.story);
      const same=(summaryEl?.value??'')===body.summary && (bodyEl?.value??'')===body.body;
      dirty=!same;
      feedback(same?'Saved':'Draft saved; newer edits are still unsaved.');
      refreshHistory(submittedStoryId,seq,viewToken,nextVersion);
      return;
    }
    if(action==='submit' && (seq!==draftSeq || viewToken!==viewSeq || current?.story.id!==submittedStoryId))return;
    if(action==='notice')view='Announcements';
    dirty=false;close();
    if(action==='staffEmail')await dashboard();
    else if(result.id)await openStory(result.id);
    else await dashboard();
    if(result.accepted)feedback('Resend accepted the invitation for delivery.');
    else if(result.accepted===false)feedback('Staff saved. Use Manage to retry the invitation.');
    else if(action!=='login')feedback('Saved');
  }catch(err){
    if(action==='submit'){
      if(summaryEl?.isConnected)summaryEl.disabled=false;
      if(bodyEl?.isConnected)bodyEl.disabled=false;
    }
    feedback(err.message);
  }finally{
    if(action==='save')savingDraft=false;
    if(action==='submit')submittingDraft=false;
    buttons.forEach(b=>b.disabled=false);
  }
};
window.addEventListener('hashchange',()=>{
  if(location.hash.startsWith('#password=') && leave())readLink();
});
if(location.hash.startsWith('#password='))readLink();
else dashboard().catch(e=>{login();if(!['Sign in to continue.','Sign in again to continue.'].includes(e.message))feedback(e.message)});


function photoForm(photo,writing){
  if(!writing&&!photo)return '';
  const item=photo?`<img id="photo" alt="${esc(photo.caption)}"><p>${esc(photo.caption)} · ${esc(photo.credit)}</p><p><a id="photoLink" download="story-photo.webp">Download photo</a></p>`:'';
  const upload=writing?form('photo','<label>Choose image<input required type="file" name="image" accept="image/jpeg,image/png,image/webp"></label>'+input('Caption','caption',photo?.caption,'text',300)+input('Photo credit','credit',photo?.credit,'text',100)+submit(photo?'Replace photo':'Attach photo')):'';
  return '<section><h2>Featured photo</h2>'+item+upload+'</section>';
}
let previousImage;
function revokePhoto(){
  if(previousImage){URL.revokeObjectURL(previousImage);previousImage=null;}
}
async function loadPhoto(id){
  try{
    const res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'image',id})});
    if(res.status===401){
      if(dirty)return feedback('Session expired. Copy your summary and article text before signing in again.');
      login();return feedback('Sign in again to continue.');
    }
    if(!res.ok || !$('photo') || current?.story.id!==id)return;
    const blob=await res.blob();
    if(!$('photo') || current?.story.id!==id)return;
    revokePhoto();
    previousImage=URL.createObjectURL(blob);
    $('photo').src=$('photoLink').href=previousImage;
  }catch{
    feedback('Could not load the featured photo.');
  }
}
async function uploadPhoto({image,...info}){
  if(!image||image.size>20000000)throw Error('Choose an image smaller than 20 MB.');
  let img,blob;
  try{
    img=await createImageBitmap(image);
    if(!img.width||!img.height||img.width*img.height>40000000)throw Error('Image dimensions are too large. Resize it first.');
    const ratio=Math.min(1,1800/Math.max(img.width,img.height));
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(img.width*ratio));
    c.height=Math.max(1,Math.round(img.height*ratio));
    const ctx2d=c.getContext('2d');
    if(!ctx2d)throw Error('Could not process this image in your browser.');
    ctx2d.drawImage(img,0,0,c.width,c.height);
    blob=await new Promise(resolve=>c.toBlob(resolve,'image/webp',0.82));
  }finally{
    img?.close?.();
  }
  if(!blob)throw Error('Could not convert this image to WebP in your browser.');
  let res;
  try{
    res=await fetch('/api',{method:'POST',headers:{'Content-Type':'image/webp','X-Photo':encodeURIComponent(JSON.stringify(info))},body:blob});
  }catch{
    throw Error('Network error while uploading the photo. Try again when connected.');
  }
  const result=await res.json().catch(()=>({}));
  if(res.status===401){
    if(dirty)throw Error('Session expired. Copy your summary and article text before signing in again.');
    login();throw Error('Sign in again to continue.');
  }
  if(!res.ok)throw Error(result.error||'Unable to upload photo ('+res.status+').');
  return result;
}
function decap(s,photo){
  const writerName=person(s.writer)?.name||'Unknown';
  const caption=photo?.caption||'',credit=photo?.credit||'';
  const params=new URLSearchParams({title:s.title,author:writerName,summary:s.summary,body:s.body,image_caption:caption,image_credit:credit});
  const base='/admin/#/collections/'+s.desk+'/new';
  const fragment=base+'?'+params.toString().replaceAll('+','%20');
  const fields=[s.title,writerName,s.summary,s.body,caption,credit];
  if(fragment.length>60000 || fields.some(v=>/<\/?[a-z]|javascript:|data:|vbscript:/i.test(String(v||''))))return link('Open Decap',base);
  return link('Fill in Decap',fragment)+'<p class="muted">Sign in to Decap first. This puts the approved text in the new tab’s address fragment and browser history. Upload the photo separately.</p>';
}

function composeNotice(){
  const choices=[['all','All staff'],['editors','Editors and administrators'],['individual','Choose people'],...data.desks];
  const options=active().filter(u=>u.id!==me.id).map(u=>`<label class="choice"><input type="checkbox" name="people" value="${u.id}">${name(u.id)} · ${esc(u.role)}</label>`).join('');
  popup('New announcement',form('notice',
    select('Audience','audience',choices,'all')+
    '<div id="recipients" hidden>'+options+'</div>'+
    area('Message','message','',6,2000)+
    '<p>Posts appear in the newsroom for the selected staff. You can track responses from Announcements.</p>'+
    '<label class="choice"><input name="ack" type="checkbox" checked>Require acknowledgment</label>'+
    '<label class="choice"><input name="emailStaff" type="checkbox" '+(data.mail?'checked':'disabled')+'>Email each recipient</label>'+
    '<p class="muted">'+(data.mail?'If both boxes are checked, staff who have not acknowledged will get reminders after 24 and 72 hours.':'Mail is off. This post will appear in the newsroom only.')+'</p>'+
    submit('Post announcement')));
  const menu=modal.querySelector('[name=audience]');
  menu.onchange=()=>{$('recipients').hidden=menu.value!=='individual'};
  modal.querySelector('textarea').required=true;
}
function noticeList(short=false){
  const pending=n=>n.recipient&&n.requires_ack&&!n.acknowledged&&!n.closed;
  const items=data.announcements.slice().sort((a,b)=>Number(Boolean(pending(b)))-Number(Boolean(pending(a))));
  const cards=(short?items.slice(0,3):items).map(n=>{
    const roster=n.tracking;
    const total=roster?.filter(t=>t.acknowledged).length;
    const status=n.closed?'Closed':n.acknowledged?'Acknowledged':pending(n)?'Action needed':n.author===me.id?'Posted':'Announcement';
    const progress=roster&&n.requires_ack?total+' of '+roster.length+' acknowledged':'';
    const tracking=roster&&!short?`<details><summary>${progress||'Recipients ('+roster.length+')'}</summary>
      ${roster.map(t=>{
        const mail=t.sent>0?'Email accepted':t.sent===-3?'Email failed':t.sent===-1?'Email unconfirmed':t.sent===-2?'Skipped':'Email queued';
        const ack=t.acknowledged?'Acknowledged '+time(t.acknowledged):n.closed?'Closed without response':'Pending';
        return `<div class="item"><strong>${name(t.person)}</strong> ${person(t.person)?.active?'':'· Inactive'}
          <div class="muted">${n.requires_ack?ack+' · ':''}${n.emailed?mail+' · Reminders sent '+t.reminders:'In-app only'}</div></div>`;
      }).join('')}
      ${n.closed?'':btn('Close announcement','closeNotice',n.id)}</details>`:'';
    return `<article class="item"><div class="row"><span class="tag">${status}</span><time>${time(n.created)}</time></div>
      <p><strong>${name(n.author)}</strong> · ${esc(n.audience)}</p><p class="note">${esc(n.message)}</p>
      ${pending(n)?btn('Acknowledge','acknowledge',n.id,''):''}
      ${short?esc(progress):tracking}</article>`;
  }).join('');
  const old=data.notices.slice(0,short?Math.max(0,3-items.length):12).map(n=>`<div class="item note">${esc(n.message)}<br><time>${name(n.author)} · ${time(n.created)}</time></div>`).join('');
  return cards+old||'<p class="muted">No announcements yet.</p>';
}
