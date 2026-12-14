import { post, inbox, acknowledge } from './announcements.js';
import { notify, reminders, deliver, invitation, mailEnabled } from './mail.js';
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
  const s=String(value??'').trim();
  check((optional||s) && s.length<=max,'Check required fields and length limits.',400);
  return s;
}
const emailOf = v => {
  const s=field(v,254).toLowerCase();
  check(/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s),'Enter one email address.',400);
  return s;
};
const now=()=>Math.floor(Date.now()/1000);
const cookie=(token,age)=>({'Set-Cookie':'__Host-newsroom='+token+'; Max-Age='+age+'; Secure; HttpOnly; Path=/; SameSite=Strict'});
async function api(req,env){
  const db=env.DB;
  const q=(sql,...params)=>db.prepare(sql).bind(...params);
  const rows=async (...args)=>(await q(...args).all()).results;
  const uploading=req.headers.get('Content-Type')==='image/webp';
  check(req.method==='POST' && req.headers.get('Origin')===new URL(req.url).origin &&
    (uploading || req.headers.get('Content-Type')==='application/json'));
  check(Number(req.headers.get('Content-Length'))<=(uploading?800000:160000),'Request too large.',413);
  const b=uploading?{...JSON.parse(decodeURIComponent(req.headers.get('X-Photo'))),action:'photo'}:await req.json();
  const action=b.action;
  const digest=await hash(req.headers.get('Cookie')?.match(/(?:^|; *)__Host-newsroom=([a-f0-9]{40})(?:;|$)/)?.[1]||'');
  if(action==='logout'){
    await q('DELETE FROM sessions WHERE digest=?',digest).run();
    return Response.json({},{headers:cookie('',0)});
  }
  if(action==='login'){
    const email=emailOf(b.email);
    const credential=await hash(field(b.code,128));
    const user=await q('SELECT * FROM staff WHERE email=? AND credential=? AND active=1 AND (expires IS NULL OR expires>?)',email,credential,now()).first();
    check(user,'Email or access key is invalid, expired or inactive.',401);
    const token=key(), personal=user.expires ? key() : null;
    const result=await db.batch([
      q('UPDATE staff SET credential=?,joined=coalesce(joined,?),expires=NULL WHERE id=? AND credential=? AND active=1 AND epoch=?',personal?await hash(personal):credential,now(),user.id,credential,user.epoch),
      q('INSERT INTO sessions SELECT ?,?,?,? WHERE changes()=1',await hash(token),user.id,user.epoch,now()+43200)
    ]);
    check(result[1].meta.changes===1);
    return Response.json({personal},{headers:cookie(token,43200)});
  }
  const me=await q('SELECT s.id,name,email,role,desk,manager FROM sessions t JOIN staff s ON t.person=s.id WHERE digest=? AND t.expires>? AND active=1 AND s.epoch=t.epoch',digest,now()).first();
  check(me,'Sign in to continue.',401);
  const team=await rows('SELECT id,name,role,desk,manager,active,joined'+(admin(me)?',email,expires':'')+' FROM staff');
  const member=id=>team.find(u=>u.id===Number(id));
  const id=Number(b.id)||0;
  if(action==='dashboard'){
    const stories=await rows('SELECT id,title,desk,writer,editor,stage,due,term,version,modified,link FROM stories WHERE ? OR writer=? OR (? AND desk=?) ORDER BY modified DESC,id DESC',+senior(me),me.id,+editor(me),me.desk);
    const notices=await rows('SELECT * FROM notices ORDER BY id DESC LIMIT 12');
    return {me,team,stories,notices,announcements:await inbox(db,me.id,editor(me)),roles,desks,mail:mailEnabled(env)};
  }
  if(['staff','reset'].includes(action)){
    check(admin(me) && id!==me.id);
    const target=member(id);
    check(!id || (target && canManage(me,target)));
    const code=key();
    if(action==='reset'){
      check(target?.active);
      await q('UPDATE staff SET credential=?,expires=?,epoch=epoch+1 WHERE id=?',await hash(code),now()+172800,id).run();
      return invitation(env,target.email,code,b.sendEmail===true);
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
    const result=await q('INSERT OR IGNORE INTO staff(name,email,role,desk,manager,credential,expires) VALUES(?,?,?,?,?,?,?)',name,email,role,desk,manager,await hash(code),now()+172800).run();
    check(result.meta.changes,'This email is already registered.',409);
    return invitation(env,email,code,b.sendEmail===true);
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
    const result=await q('UPDATE announcements SET closed=unixepoch() WHERE id=? AND author=? AND closed IS NULL',field(b.noticeId),me.id).run();
    check(result.meta.changes);
    return {};
  }
  const s=id?await q('SELECT * FROM stories WHERE id=?',id).first():null;
  if(id)check(s && visible(me,s));
  if(action==='photo'){
    check(s && s.writer===me.id && ['Assigned','In progress','Changes requested'].includes(s.stage));
    const image=await req.arrayBuffer();
    const sig=new TextDecoder().decode(image.slice(0,12));
    check(image.byteLength<=800000 && sig.startsWith('RIFF') && sig.endsWith('WEBP'),'Use a smaller image.',400);
    const result=await db.batch([
      q('UPDATE stories SET version=version+1,modified=? WHERE id=? AND version=?',now(),id,+b.version),
      q('INSERT OR REPLACE INTO photos(story,image,caption,credit) SELECT ?,?,?,? WHERE changes()=1',id,image,field(b.caption,300),field(b.credit,100)),
      q("INSERT INTO activity(story,actor,action,created) SELECT ?,?,'Updated photo',? WHERE changes()=1",id,me.id,now())
    ]);
    check(result[0].meta.changes,'Story updated. Reopen it and retry.',409);
    return {id};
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
    check(desks.includes(desk) && (!assign||manages(me,{desk})));
    const writer=assign?Number(b.writer):me.id;
    const reviewer=member(b.editor);
    check(member(writer)?.active && reviewer?.active && manages(reviewer,{desk}) && reviewer.id!==writer,'Choose a different, active editor who manages this section.',400);
    const due=assign?field(b.due):'';
    check(!assign||(/^\d{4}-\d\d-\d\d$/.test(due)&&Number.isFinite(Date.parse(due))),'Choose a deadline.',400);
    const stage=assign?'Assigned':'Pitch';
    if(!s){
      const result=await db.batch([
        q('INSERT INTO stories(title,desk,term,writer,editor,due,stage,modified) VALUES(?,?,?,?,?,?,?,?)',title,desk,term,writer,reviewer.id,due,stage,now()),
        q('INSERT INTO activity(story,actor,action,note,created) VALUES(last_insert_rowid(),?,?,?,?)',me.id,stage,note,now())
      ]);
      await notify(env,assign?writer:reviewer.id,assign?'You have a new assignment.':'A pitch is waiting for review.');
      return {id:result[0].meta.last_row_id};
    }
    return update({desk,title,term,writer,editor:reviewer.id,due,stage},writer);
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
    check(link.startsWith('https://thepanthervision.com/'+s.desk+'/') && new URL(link).pathname.split('/')[1]===s.desk,'Use the live story URL in this section.',400);
    const page=await fetch(link,{redirect:'manual'});
    check(page.ok && (await page.text()).includes('id="article-body"'),'The story is not live yet.',400);
    return update({stage:'Published',link},s.writer);
  }
  check(false);
  async function update(fields,recipient){
    const result=await db.batch([
      q('UPDATE stories SET '+Object.keys(fields).map(k=>k+'=?').join(',')+',version=version+1,modified=? WHERE id=? AND version=?',...Object.values(fields),now(),id,Number(b.version)||0),
      q('INSERT INTO activity(story,actor,action,note,created,snapshot) SELECT ?,?,?,?,?,? WHERE changes()=1',id,me.id,fields.stage,note,now(),fields.body!==undefined?JSON.stringify(fields):null)
    ]);
    check(result[0].meta.changes,'This story changed. Copy your text and reopen before saving.',409);
    if(recipient)await notify(env,recipient,'Story update — '+fields.stage);
    return {id};
  }
}
export default {
  async fetch(req,env){
    const url=new URL(req.url);
    let res;
    try{
      if(url.pathname==='/api') {
        const data=await api(req,env);
        res=data instanceof Response?data:Response.json(data);
      }else res=await env.ASSETS.fetch(req);
    }catch(e){res=e instanceof Response?e:Response.json({error:'Unable to complete this request. Refresh and retry.'},{status:500})}
    const out=new Response(res.body,res);
    out.headers.set('Cache-Control','no-store');
    out.headers.set('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
    out.headers.set('Referrer-Policy','no-referrer');
    out.headers.set('X-Content-Type-Options','nosniff');
    out.headers.set('X-Robots-Tag','noindex, nofollow');
    return out;
  },
  async scheduled(event,env){
    if(event.cron==='15 14 * * *')await reminders(env);
    else await deliver(env);
  }
};
