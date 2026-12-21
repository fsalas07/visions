import {mailEnabled, sendPasswordLink} from './mail.js';

const encode=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const failure=(error,status=400)=>Response.json({error},{status});
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const digest=async value=>hex(await crypto.subtle.digest('SHA-256',encode.encode(value)));
const stale=()=>failure('This link is invalid, expired or already used. Request a new link.');
const valid=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const base='https://newsroom.thepanthervision.com/';
async function keyed(env,value){
  const key=await crypto.subtle.importKey('raw',encode.encode(env.PASSWORD_PEPPER),
    {name:'HMAC',hash:'SHA-256'},false,['sign']);
  return hex(await crypto.subtle.sign('HMAC',key,encode.encode(value)));
}

// One successful password change advances the account epoch. All links and
// previously issued sessions for that account become invalid in the same write.
export async function issueLink(env,email,invite=false){
  if(!mailEnabled(env))return {accepted:false};
  const token=random();
  const hash=await digest(token);
  const result=await env.DB.prepare(`INSERT INTO password_links(digest,person,epoch,created,expires)
    SELECT ?,id,epoch,unixepoch(),unixepoch()+? FROM staff WHERE active=1 AND email=?
    AND NOT EXISTS (SELECT 1 FROM password_links p WHERE p.person=staff.id AND p.epoch=staff.epoch AND p.created>unixepoch()-60)
    AND (SELECT count(*) FROM password_links p WHERE p.person=staff.id AND p.created>unixepoch()-3600)<5`)
    .bind(hash,invite?172800:1800,email).run();
  if(!result.meta.changes)return {accepted:false};
  try{
    await sendPasswordLink(env,email,base+'#password='+token,invite);
    return {accepted:true};
  }catch(error){
    if(error.retry===false){
      await env.DB.prepare('DELETE FROM password_links WHERE digest=?').bind(hash).run();
    }
    console.error('Password email submission not confirmed',error.name);
    return {accepted:false};
  }
}

export async function authenticate(req,env,ctx,b,sessionHash,cookie,emailOf){
  const q=(sql,...values)=>env.DB.prepare(sql).bind(...values);
  if(!env.PASSWORD_PEPPER)return failure('Login is temporarily unavailable.',503);
  const ip=req.headers.get('CF-Connecting-IP')||'local';
  const limiter=b.action==='forgot'?env.RESET_LIMIT:env.AUTH_LIMIT;
  if(!(await limiter.limit({key:ip})).success)return failure('Too many attempts. Wait a minute and try again.',429);
  if(b.action==='forgot'){
    const email=emailOf(b.email);
    if(!mailEnabled(env))return failure('Email is temporarily unavailable. Contact your editor.',503);
    ctx.waitUntil(issueLink(env,email).catch(()=>console.error('Unable to process password email')));
    return {requested:true};
  }
  if(b.action==='link'||b.action==='setPassword'){
    if(!valid(b.token))return stale();
    const hash=await digest(b.token);
    const user=await q(`SELECT s.id,s.email,s.epoch FROM staff s JOIN password_links p
      ON p.person=s.id AND p.epoch=s.epoch WHERE p.digest=? AND p.expires>unixepoch() AND s.active=1`,hash).first();
    if(!user)return stale();
    const salt=await keyed(env,'salt:'+hash);
    if(b.action==='link')return {email:user.email,salt};
    if(!valid(b.proof))return failure('Please enter a new password.');
    const credential='v1:'+salt+':'+await keyed(env,'verify:'+salt+':'+b.proof);
    const updated=await q(`UPDATE staff SET credential=?,epoch=epoch+1,expires=NULL,joined=coalesce(joined,unixepoch())
      WHERE id=? AND active=1 AND epoch=? AND EXISTS(SELECT 1 FROM password_links WHERE digest=?
      AND person=staff.id AND epoch=staff.epoch AND expires>unixepoch())`,credential,user.id,user.epoch,hash).run();
    if(!updated.meta.changes)return stale();
    return Response.json({saved:true},{headers:cookie('',0)});
  }
  const email=emailOf(b.email);
  const user=await q("SELECT id,credential,epoch FROM staff WHERE email=? AND active=1 AND credential LIKE 'v1:%'",email).first();
  const salt=user?.credential.split(':')[1]||await keyed(env,'unregistered:'+email);
  if(b.action==='salt')return {salt};
  const denied=()=>failure('Email or password not recognized. Use Forgot password to set up or reset your password.',401);
  if(!valid(b.proof))return denied();
  const expected='v1:'+salt+':'+await keyed(env,'verify:'+salt+':'+b.proof);
  const expBytes=encode.encode(expected);
  const credBytes=encode.encode(user?.credential||'');
  if(!user||expBytes.byteLength!==credBytes.byteLength||!crypto.subtle.timingSafeEqual(expBytes,credBytes))return denied();
  const session=random();
  const result=await q(`INSERT INTO sessions SELECT ?,id,epoch,unixepoch()+43200 FROM staff
    WHERE id=? AND epoch=? AND credential=? AND active=1`,await sessionHash(session),user.id,user.epoch,expected).run();
  if(!result.meta.changes)return denied();
  return Response.json({signedIn:true},{headers:cookie(session,43200)});
}
