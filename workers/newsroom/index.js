import {authenticate,issueLink} from './passwords.js';
import { post, inbox, acknowledge } from './announcements.js';
import { notify, reminders, deliver, mailEnabled } from './mail.js';
const roles = ['Administrator','Advisor','Editor-in-Chief','Managing Editor','Section Editor','Writer','Photographer','Contributor'];
const desks = ['news','sports','features','opinion','arts-culture','off-campus','multimedia','data','campus-announcements'];
const senior = u => roles.slice(0,4).includes(u.role);
const admin = u => roles.slice(0,3).includes(u.role);
const canManage = (u,target) => admin(u) && (u.role==="Administrator" || roles.indexOf(u.role)<roles.indexOf(target.role));
const editor = u => senior(u) || u.role === 'Section Editor';
const manages = (u,s) => senior(u) || (editor(u) && u.desk === s.desk);
const visible = (u,s) => manages(u,s) || u.id === s.writer;
const key = () => crypto.randomUUID().replaceAll('-','') + crypto.randomUUID().slice(0,8);
async function hash(text) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
}
function check(ok,message='You do not have permission for this action.',status=403){
  if(!ok) throw Response.json({error:message},{status});
}
function field(value,max=150,optional=false){
  check(value===undefined||value===null||typeof value==='string','Check required fields and length limits.',400);
  const s=(value??'').trim();
  check((optional||s) && s.length<=max,'Check required fields and length limits.',400);
  return s;
}
const emailOf = v => {
  check(typeof v==='string' && !/[\x00-\x1f\x7f]/.test(v),'Enter one email address.',400);
  const s=field(v,254).toLowerCase();
  check(!/[\x00-\x1f\x7f]/.test(s) && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s),'Enter one email address.',400);
  return s;
};
function validDate(due){
  const m=due.match(/^(\d{4})-(\d\d)-(\d\d)$/);
  if(!m)return false;
  const y=+m[1],mo=+m[2],d=+m[3];
  const dt=new Date(Date.UTC(y,mo-1,d));
  return dt.getUTCFullYear()===y && dt.getUTCMonth()===mo-1 && dt.getUTCDate()===d;
}
async function readBoundedBytes(stream,max,errorStatus=413,errorMessage='Request too large.'){
  if(!stream)return new Uint8Array(0);
  const reader=stream.getReader();
  const chunks=[];
  let total=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    total+=value.byteLength;
    if(total>max){
      await reader.cancel().catch(()=>{});
      throw Response.json({error:errorMessage},{status:errorStatus});
    }
    chunks.push(value);
  }
  const out=new Uint8Array(total);
  let offset=0;
  for(const c of chunks){out.set(c,offset);offset+=c.byteLength;}
  return out;
}
function checkContentLength(req,max){
  const raw=req.headers.get('Content-Length');
  if(raw===null)return;
  const n=Number(raw);
  check(raw.trim()!=='' && Number.isInteger(n) && n>=0,'Invalid Content-Length.',400);
  check(n<=max,'Request too large.',413);
}
function parseObjectJson(text,label){
  let value;
  try{value=JSON.parse(text);}catch{throw Response.json({error:'Invalid '+label+'.'},{status:400});}
  check(value!==null && typeof value==='object' && !Array.isArray(value),'Invalid '+label+'.',400);
  return value;
}
function isValidWebp(bytes){
  if(bytes.byteLength<16)return false;
  const ascii=(start,end)=>String.fromCharCode(...bytes.subarray(start,end));
  if(ascii(0,4)!=='RIFF' || ascii(8,12)!=='WEBP')return false;
  const chunkSize=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true);
  if(chunkSize!==bytes.byteLength-8)return false;
  const vp8=ascii(12,16);
  return vp8==='VP8 '||vp8==='VP8L'||vp8==='VP8X';
}
const now=()=>Math.floor(Date.now()/1000);
const cookie=(token,age)=>({'Set-Cookie':'__Host-newsroom='+token+'; Max-Age='+age+'; Secure; HttpOnly; Path=/; SameSite=Strict'});
function maskEmail(email){
  const s=String(email||'');
  const at=s.indexOf('@');
  if(at<1)return '***';
  return s[0]+'***'+s.slice(at);
}
function mailKind(dedup,reason){
  const d=String(dedup||'');
  if(d.startsWith('notice:'))return d.endsWith(':0')?'announcement':'announcement_reminder';
  if(/^\d+-\d+-\d{4}-\d{2}-\d{2}-(true|false)$/.test(d))return 'deadline_reminder';
  if(/^\d{4}-\d{2}-\d{2}-\d+$/.test(d))return 'weekly_board';
  const r=String(reason||'');
  if(r.startsWith('A comment '))return 'comment';
  if(r.startsWith('Story update')||r.includes('assignment')||r.includes('pitch'))return 'story_update';
  return 'notification';
}
function mailStatus(sent){
  if(sent>0)return 'accepted';
  if(sent===-1)return 'unconfirmed';
  if(sent===-2)return 'skipped';
  if(sent===-3)return 'failed';
  return 'queued';
}
async function requireSession(req,env){
  const cookieToken=req.headers.get('Cookie')?.match(/(?:^|; *)__Host-newsroom=([a-f0-9]{40}|[a-f0-9]{64})(?:;|$)/)?.[1]||'';
  const digest=cookieToken?await hash(cookieToken):'';
  check(digest,'Sign in to continue.',401);
  const me=await env.DB.prepare('SELECT s.id,name,email,role,desk,manager FROM sessions t JOIN staff s ON t.person=s.id WHERE digest=? AND t.expires>? AND active=1 AND s.epoch=t.epoch').bind(digest,now()).first();
  check(me,'Sign in to continue.',401);
  return {me,digest};
}
async function updateStaffEmail(req,env){
  check(req.method==='POST','Method not allowed.',405);
  check(req.headers.get('Origin')===new URL(req.url).origin &&
    req.headers.get('Content-Type')==='application/json');
  checkContentLength(req,160000);
  const rawBytes=await readBoundedBytes(req.body,160000);
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(rawBytes);}catch{throw Response.json({error:'Invalid request body.'},{status:400});}
  const b=parseObjectJson(text,'request body');
  const {me}=await requireSession(req,env);
  check(me.role==='Administrator','Only administrators can change staff email addresses.',403);
  const id=Number(b.id);
  check(Number.isInteger(id) && id>0,'Invalid staff ID.',400);
  check(id!==me.id,'Use another administrator account to change your own email.',403);
  const email=emailOf(b.email);
  const db=env.DB;
  const q=(sql,...params)=>db.prepare(sql).bind(...params);
  const target=await q('SELECT id,email,active,joined FROM staff WHERE id=?',id).first();
  check(target,'Staff member not found.',404);
  check(target.email.toLowerCase()!==email,'Enter a different email address.',400);
  const dupe=await q('SELECT id FROM staff WHERE email=? AND id<>?',email,id).first();
  check(!dupe,'This email is already registered.',409);
  const result=await db.batch([
    q('UPDATE staff SET email=?,epoch=epoch+1 WHERE id=? AND NOT EXISTS(SELECT 1 FROM staff WHERE email=? AND id<>?)',email,id,email,id),
    q('DELETE FROM password_links WHERE person=? AND EXISTS(SELECT 1 FROM staff WHERE id=? AND email=?)',id,id,email),
    q('DELETE FROM sessions WHERE person=? AND EXISTS(SELECT 1 FROM staff WHERE id=? AND email=?)',id,id,email),
    q("INSERT INTO activity(story,actor,action,note,created) SELECT NULL,?,'Staff email updated',?,? WHERE EXISTS(SELECT 1 FROM staff WHERE id=? AND email=?)",me.id,'Account #'+id+' email updated',now(),id,email)
  ]);
  check(result[0].meta.changes,'This email is already registered.',409);
  if(b.sendLink===true && target.active){
    const mailResult=await issueLink(env,email,!target.joined);
    return {ok:true,id,email,accepted:mailResult.accepted};
  }
  return {ok:true,id,email};
}
async function auditLog(req,env){
  check(req.method==='GET','Method not allowed.',405);
  const {me}=await requireSession(req,env);
  check(me.role==='Administrator'||me.role==='Advisor','You do not have permission for this action.',403);
  const url=new URL(req.url);
  const type=url.searchParams.get('type')||'all';
  check(['story','mail','all'].includes(type),'Invalid audit type.',400);
  const rawLimit=url.searchParams.get('limit');
  let limit=50;
  if(rawLimit!==null && rawLimit!==''){
    check(/^\d+$/.test(rawLimit),'Invalid limit parameter.',400);
    limit=Number(rawLimit);
    check(Number.isSafeInteger(limit) && limit>=1,'Invalid limit parameter.',400);
    if(limit>100)limit=100;
  }
  // A single ordering and cursor keep equally timed events from both tables
  // together. Delivery time can differ from the order mail entered the queue.
  const cursor=url.searchParams.get('before');
  const match=cursor?.match(/^(\d+):(story|mail):(\d+)$/);
  if(cursor)check(match && Number.isSafeInteger(+match[1]) && Number.isSafeInteger(+match[3]),
    'Invalid before parameter.',400);
  const {results}=await env.DB.prepare(`
    WITH events AS (
      SELECT coalesce(a.created,0) AS stamp,'story' AS source,a.id,a.actor AS person,
        a.story,a.action,a.note,NULL AS sent,NULL AS attempts,NULL AS started,NULL AS dedup,NULL AS reason
        FROM activity a WHERE ? IN ('all','story')
      UNION ALL
      SELECT CASE WHEN m.sent>0 THEN m.sent ELSE coalesce(ma.started,0) END,
        'mail',m.id,m.person,NULL,NULL,NULL,m.sent,ma.attempts,ma.started,m.dedup,m.reason
        FROM mail m LEFT JOIN mail_attempts ma ON ma.mail_id=m.id WHERE ? IN ('all','mail')
    )
    SELECT e.*,u.name,u.email,s.title FROM events e
      LEFT JOIN staff u ON u.id=e.person LEFT JOIN stories s ON s.id=e.story
      WHERE (e.stamp,e.source,e.id) < (?,?,?)
      ORDER BY e.stamp DESC,e.source DESC,e.id DESC LIMIT ?`)
    .bind(type,type,match?+match[1]:Number.MAX_SAFE_INTEGER,match?.[2]||'story',match?+match[3]:0,limit+1).all();
  const last=results[limit-1];
  const nextBefore=results.length>limit?last.stamp+':'+last.source+':'+last.id:null;
  const events=results.slice(0,limit).map(row=>row.source==='story'?{
    source:'story',id:row.id,storyId:row.story,storyTitle:row.title||null,
    actorId:row.person,actorName:row.name||'Unknown',action:row.action||'',created:row.stamp,
    note:row.action==='Staff email updated'?row.note:''
  }:{
    source:'mail',id:row.id,recipientId:row.person,recipientName:row.name||'Unknown',
    recipientMasked:maskEmail(row.email),kind:mailKind(row.dedup,row.reason),
    status:mailStatus(row.sent),sent:row.sent,attempts:row.attempts||0,started:row.started||null
  });
  return {type,limit,events,nextBefore};
}
async function api(req,env,ctx){
  const db=env.DB;
  const q=(sql,...params)=>db.prepare(sql).bind(...params);
  const rows=async (...args)=>(await q(...args).all()).results;
  const uploading=req.headers.get('Content-Type')==='image/webp';
  check(req.method==='POST' && req.headers.get('Origin')===new URL(req.url).origin &&
    (uploading || req.headers.get('Content-Type')==='application/json'));
  checkContentLength(req,uploading?800000:160000);
  let b;
  if(uploading){
    const rawMeta=req.headers.get('X-Photo');
    check(rawMeta!==null && rawMeta.length<=8192,'Missing photo metadata.',400);
    let decodedMeta;
    try{decodedMeta=decodeURIComponent(rawMeta);}catch{throw Response.json({error:'Invalid photo metadata.'},{status:400});}
    b={...parseObjectJson(decodedMeta,'photo metadata'),action:'photo'};
  }else{
    const rawBytes=await readBoundedBytes(req.body,160000);
    let text;
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(rawBytes);}catch{throw Response.json({error:'Invalid request body.'},{status:400});}
    b=parseObjectJson(text,'request body');
  }
  const action=b.action;
  if(action==='logout'){
    const cookieToken=req.headers.get('Cookie')?.match(/(?:^|; *)__Host-newsroom=([a-f0-9]{40}|[a-f0-9]{64})(?:;|$)/)?.[1]||'';
    const digest=cookieToken?await hash(cookieToken):'';
    if(digest)await q('DELETE FROM sessions WHERE digest=?',digest).run();
    return Response.json({},{headers:cookie('',0)});
  }
  if(['salt','login','forgot','link','setPassword'].includes(action)){
    return authenticate(req,env,ctx,b,hash,cookie,emailOf);
  }
  const {me}=await requireSession(req,env);
  const team=await rows('SELECT id,name,role,desk,manager,active,joined'+(admin(me)?',email,expires':'')+' FROM staff');
  const member=id=>team.find(u=>u.id===Number(id));
  const rawId=b.id;
  const id=(rawId===undefined||rawId===null||rawId===''||rawId===0||rawId==='0')?0:Number(rawId);
  check(Number.isInteger(id) && id>=0,'Invalid record ID.',400);
  if(action==='dashboard'){
    const stories=await rows('SELECT id,title,summary,desk,writer,editor,stage,due,term,version,modified,link FROM stories WHERE ? OR writer=? OR (? AND desk=?) ORDER BY modified DESC,id DESC',+senior(me),me.id,+editor(me),me.desk);
    const notices=await rows('SELECT * FROM notices ORDER BY id DESC LIMIT 12');
    return {me,team,stories,notices,announcements:await inbox(db,me.id,editor(me)),roles,desks,mail:mailEnabled(env)};
  }
  if(['staff','reset'].includes(action)){
    check(admin(me) && id!==me.id);
    const target=member(id);
    check(!id || (target && canManage(me,target)));
    if(action==='reset'){
      check(target?.active);
      return issueLink(env,target.email,!target.joined);
    }
    const role=field(b.role),desk=field(b.desk),name=field(b.name,90),manager=Number(b.manager)||null;
    check(roles.includes(role) && canManage(me,{role}) && desks.includes(desk));
    const visited=new Set([id]);
    for(let p=manager;p;p=member(p).manager){
      check(!visited.has(p) && member(p)?.active && editor(member(p)),'Choose an active supervisor without circular reporting.',400);
      visited.add(p);
    }
    if(id){
      const active=+!!b.active;
      if(!active||!editor({role})) check(!team.some(u=>u.active && u.manager===id),'Reassign direct reports first.',409);
      const pending=await rows("SELECT * FROM stories WHERE stage NOT IN ('Published','Declined') AND (writer=? OR editor=?)",id,id);
      check(pending.every(s=>active && (s.editor!==id||manages({role,desk},s))),'Reassign open stories first.',409);
      await q('UPDATE staff SET name=?,role=?,desk=?,manager=?,active=?,epoch=epoch+1 WHERE id=?',name,role,desk,manager,active,id).run();
      return {};
    }
    const email=emailOf(b.email);
    const result=await q('INSERT OR IGNORE INTO staff(name,email,role,desk,manager,credential,expires) VALUES(?,?,?,?,?,?,?)',name,email,role,desk,manager,await hash(key()),now()+172800).run();
    check(result.meta.changes,'This email is already registered.',409);
    return issueLink(env,email,true);
  }
  if(action==='notice'){
    check(editor(me));
    const audience=field(b.audience);
    const selected=Array.isArray(b.people)?b.people.map(Number):[];
    const targets=team.filter(u=>u.active && u.id!==me.id && (
      audience==='all' || (audience==='editors' && editor(u)) ||
      (audience==='individual' && selected.includes(u.id)) ||
      (desks.includes(audience) && u.desk===audience)));
    check(targets.length,'Choose at least one other active staff member.',400);
    check(!b.emailStaff||mailEnabled(env),'Email is unavailable. Choose in-app only.',409);
    await post(db,me.id,field(b.message,2000),audience,targets.map(u=>u.id),b.ack===true,b.emailStaff===true);
    return {};
  }
  if(action==='acknowledge'){
    const result=await acknowledge(db,field(b.noticeId),me.id);
    check(result.meta.changes);
    return {};
  }
  if(action==='closeNotice'){
    check(editor(me));
    const canOverride=me.role==='Administrator'||me.role==='Advisor';
    const result=canOverride
      ? await q('UPDATE announcements SET closed=unixepoch() WHERE id=? AND closed IS NULL',field(b.noticeId)).run()
      : await q('UPDATE announcements SET closed=unixepoch() WHERE id=? AND author=? AND closed IS NULL',field(b.noticeId),me.id).run();
    check(result.meta.changes);
    return {};
  }
  const s=id?await q('SELECT * FROM stories WHERE id=?',id).first():null;
  if(id)check(s && visible(me,s));
  if(action==='photo'){
    check(s && s.writer===me.id && ['Assigned','In progress','Changes requested'].includes(s.stage));
    const bytes=await readBoundedBytes(req.body,800000);
    check(isValidWebp(bytes),'Upload a valid WebP image (800 KB max).',400);
    const image=bytes.buffer;
    const result=await db.batch([
      q('UPDATE stories SET version=version+1,modified=? WHERE id=? AND version=?',now(),id,+b.version),
      q('INSERT OR REPLACE INTO photos(story,image,caption,credit) SELECT ?,?,?,? WHERE changes()=1',id,image,field(b.caption,300),field(b.credit,100)),
      q("INSERT INTO activity(story,actor,action,created) SELECT ?,?,'Updated photo',? WHERE changes()=1",id,me.id,now())
    ]);
    check(result[0].meta.changes,'Story updated. Reopen it and retry.',409);
    return {id,version:(+b.version||0)+1};
  }
  if(action==='image'){
    check(s);
    const photo=await q('SELECT image FROM photos WHERE story=?',id).first();
    check(photo);
    return new Response(new Uint8Array(photo.image),{headers:{'Content-Type':'image/webp'}});
  }
  if(action==='open'){
    check(s);
    return {story:s,photo:await q('SELECT caption,credit FROM photos WHERE story=?',id).first(),history:await rows('SELECT * FROM activity WHERE story=? ORDER BY id DESC LIMIT 80',id)};
  }
  const note=field(b.note,3000,true);
  if(action==='comment'){
    check(s && note);
    await q("INSERT INTO activity(story,actor,action,note,created) VALUES(?,?,'Comment',?,?)",id,me.id,note,now()).run();
    await notify(env,s.writer===me.id?s.editor:s.writer,'A comment was added to your story.');
    return {id};
  }
  if(action==='create'||action==='assign'){
    const desk=field(b.desk), title=field(b.title,200),term=field(b.term,45);
    const assign=action==='assign';
    check(assign ? (!s || (manages(me,s)&& !['Published','Approved'].includes(s.stage))) : !id);
    check(!(assign && s && me.id===s.writer && s.stage==='Submitted'),'Another editor must handle a submitted story.');
    check(desks.includes(desk) && (!assign||manages(me,{desk})));
    const writer=assign?Number(b.writer):me.id;
    const reviewer=member(b.editor);
    check(member(writer)?.active && reviewer?.active && manages(reviewer,{desk}) && reviewer.id!==writer,'Choose a different, active editor who manages this section.',400);
    const due=assign?field(b.due):'';
    check(!assign||validDate(due),'Choose a valid deadline.',400);
    const stage=assign?'Assigned':'Pitch';
    if(!s){
      const result=await db.batch([
        q('INSERT INTO stories(title,desk,term,writer,editor,due,stage,modified) VALUES(?,?,?,?,?,?,?,?)',title,desk,term,writer,reviewer.id,due,stage,now()),
        q('INSERT INTO activity(story,actor,action,note,created,snapshot) VALUES(last_insert_rowid(),?,?,?,?,?)',me.id,stage,note,now(),JSON.stringify({title,summary:'',body:''}))
      ]);
      await notify(env,assign?writer:reviewer.id,assign?'You have a new assignment.':'A pitch is waiting for review.');
      return {id:result[0].meta.last_row_id,version:1};
    }
    const nextStage=['In progress','Changes requested','Submitted'].includes(s.stage)?s.stage:stage;
    return update({desk,title,term,writer,editor:reviewer.id,due,stage:nextStage},writer);
  }
  check(s);
  const reviewing=manages(me,s) && me.id!==s.writer;
  if(['save','submit'].includes(action)){
    check(me.id===s.writer && ['Assigned','In progress','Changes requested'].includes(s.stage));
    const submit=action==='submit';
    const body=field(b.body,65000,!submit),summary=field(b.summary,600,!submit);
    return update({body,summary,stage:submit?'Submitted':'In progress'},submit?s.editor:null);
  }
  if(action==='decline'){
    check(reviewing && s.stage==='Pitch' && note,'Only an editor can decline a pitch with feedback.');
    return update({stage:'Declined'},s.writer);
  }
  if(action==='revise'||action==='approve'){
    check(reviewing && (s.stage==='Submitted'||(action==='revise' && s.stage==='Approved')));
    check(action==='approve'||note,'Include feedback with your revision request.',400);
    return update({stage:action==='approve'?'Approved':'Changes requested'},s.writer);
  }
  if(action==='published'){
    check(senior(me)&&s.stage==='Approved'&&s.writer!==me.id);
    const link=field(b.link,600);
    let parsed;
    try{parsed=new URL(link);}catch{throw Response.json({error:'Use the live story URL in this section.'},{status:400});}
    const slugRe=new RegExp('^/'+s.desk+'/[a-z0-9-]+$');
    check(parsed.origin==='https://thepanthervision.com' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && slugRe.test(parsed.pathname),'Use the live story URL in this section.',400);
    const page=await fetch(parsed.href,{redirect:'manual',signal:AbortSignal.timeout(8000)});
    check(page.ok,'The story is not live yet.',400);
    const htmlBytes=await readBoundedBytes(page.body,2000000,400,'Unable to verify story page.');
    check(new TextDecoder().decode(htmlBytes).includes('id="article-body"'),'The story is not live yet.',400);
    return update({stage:'Published',link:parsed.href},s.writer);
  }
  check(false);
  async function update(fields,recipient){
    const result=await db.batch([
      q('UPDATE stories SET '+Object.keys(fields).map(k=>k+'=?').join(',')+',version=version+1,modified=? WHERE id=? AND version=?',...Object.values(fields),now(),id,Number(b.version)||0),
      q('INSERT INTO activity(story,actor,action,note,created,snapshot) SELECT ?,?,?,?,?,? WHERE changes()=1',id,me.id,fields.stage,note,now(),fields.body!==undefined||fields.title!==undefined?JSON.stringify({title:s.title,summary:s.summary,body:s.body,...fields}):null)
    ]);
    check(result[0].meta.changes,'This story changed. Copy your text and reopen before saving.',409);
    if(recipient)await notify(env,recipient,'Story update — '+fields.stage);
    return {id,version:(Number(b.version)||0)+1};
  }
}
export default {
  async fetch(req,env,ctx){
    const url=new URL(req.url);
    let res;
    try{
      if(url.pathname==='/api') {
        const data=await api(req,env,ctx);
        res=data instanceof Response?data:Response.json(data);
      }else if(url.pathname==='/api/staff/email'){
        res=Response.json(await updateStaffEmail(req,env));
      }else if(url.pathname==='/api/audit'){
        res=Response.json(await auditLog(req,env));
      }else res=await env.ASSETS.fetch(req);
    }catch(e){
      if(e instanceof Response)res=e;
      else{
        console.error('Unhandled newsroom error',e?.name||'Error');
        res=Response.json({error:'Unable to complete this request. Refresh and retry.'},{status:500});
      }
    }
    const nullBody=[101,204,205,304].includes(res.status);
    const out=new Response(nullBody?null:res.body,res);
    // The staff UI only runs first-party scripts. Preserve its HTML at the edge.
    const html=out.headers.get('Content-Type')?.toLowerCase().startsWith('text/html');
    out.headers.set('Cache-Control',html?'no-store, no-transform':'no-store');
    out.headers.set('Content-Security-Policy',"default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
    out.headers.set('Referrer-Policy','no-referrer');
    out.headers.set('X-Content-Type-Options','nosniff');
    out.headers.set('X-Frame-Options','DENY');
    out.headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    out.headers.set('Cross-Origin-Opener-Policy','same-origin');
    out.headers.set('Cross-Origin-Resource-Policy','same-origin');
    out.headers.set('Strict-Transport-Security','max-age=31536000; includeSubDomains');
    out.headers.set('X-Robots-Tag','noindex, nofollow');
    return out;
  },
  async scheduled(event,env){
    await env.DB.prepare('DELETE FROM password_links WHERE expires<=unixepoch() OR NOT EXISTS(SELECT 1 FROM staff WHERE id=password_links.person AND epoch=password_links.epoch)').run();
    if(event.cron==='15 14 * * *')await reminders(env);
    else await deliver(env);
  }
};
