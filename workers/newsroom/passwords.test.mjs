import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {timingSafeEqual} from 'node:crypto';
import {authenticate,issueLink} from './passwords.js';

crypto.subtle.timingSafeEqual??=timingSafeEqual;
const db=new DatabaseSync(':memory:');
for(const file of ['schema','passwords'])db.exec(readFileSync(new URL(file+'.sql',import.meta.url),'utf8'));
const email='editor@example.com';
db.exec("INSERT INTO staff(email,name,role,desk,credential) VALUES('editor@example.com','Test','Writer','news','legacy')");
const limiter={limit:()=>({success:true})};
const env={PASSWORD_PEPPER:crypto.randomUUID(),RESEND_API_KEY:'fake',MAIL_ENABLED:'true',
  AUTH_LIMIT:limiter,RESET_LIMIT:limiter,DB:{prepare(sql){
    const stmt=db.prepare(sql);
    return {bind(...args){return {first:()=>stmt.get(...args),run:()=>({meta:stmt.run(...args)})}}};
  }}};
let token,lastMail,lastCookie;
globalThis.fetch=async(url,init)=>{
  const mail=JSON.parse(init.body);
  assert.deepEqual(mail.to,[email]);
  lastMail=mail;
  const match=mail.text.match(/https:\/\/newsroom\.thepanthervision\.com\/#password=([0-9a-f]{64})/);
  assert(match,'Expected newsroom.thepanthervision.com #password= URL in email');
  assert(!mail.text.includes('workers.dev') && !mail.text.includes('?password='),'Link must not use workers.dev or query string');
  token=match[1];
  return Response.json({id:'simulated'});
};
const work=[];
const api=body=>authenticate(new Request('https://newsroom.thepanthervision.com/'),env,{waitUntil:p=>work.push(p)},body,async()=>crypto.randomUUID(),(t,age)=>{lastCookie={t,age};return {'Set-Cookie':'__Host-newsroom='+t+'; Max-Age='+age+'; Secure; HttpOnly; Path=/; SameSite=Strict'};},s=>s);
assert.deepEqual(await api({action:'forgot',email:'unknown@example.com'}),{requested:true});
await Promise.all(work);
assert.equal(token,undefined);
assert((await issueLink(env,email,true)).accepted);
assert.equal(lastMail.subject,'Set up your Panther Vision newsroom account');
assert(lastMail.text.includes('48 hours'));
{
  const row=db.prepare('SELECT expires-created AS ttl FROM password_links ORDER BY created DESC LIMIT 1').get();
  assert.equal(row.ttl,172800);
}
assert.equal((await issueLink(env,email)).accepted,false);
assert.equal((await api({action:'link',token})).email,email);
assert(!JSON.stringify(db.prepare('SELECT * FROM password_links').all()).includes(token));
const proof='a'.repeat(64);
const save=()=>api({action:'setPassword',token,proof});
assert.equal((await save()).status,200);
assert.equal((await save()).status,400);
assert.equal((await api({action:'login',email,proof:'b'.repeat(64)})).status,401);
const loginRes=await api({action:'login',email,proof});
assert.equal(loginRes.status,200);
assert.equal(lastCookie.age,43200);
assert(loginRes.headers.get('Set-Cookie').startsWith('__Host-newsroom='));
assert(!loginRes.headers.get('Set-Cookie').includes('Domain='));
assert.equal((await api({action:'login',email,code:'legacy'})).status,401);
assert((await issueLink(env,email)).accepted);
assert.equal(lastMail.subject,'Set or reset your Panther Vision newsroom password');
assert(lastMail.text.includes('30 minutes'));
{
  const row=db.prepare('SELECT expires-created AS ttl FROM password_links ORDER BY rowid DESC LIMIT 1').get();
  assert.equal(row.ttl,1800);
}
db.exec('UPDATE password_links SET expires=0');
assert.equal((await save()).status,400);
db.exec('UPDATE password_links SET created=0');
assert((await issueLink(env,email)).accepted);
assert.equal((await save()).status,200);
assert.equal(db.prepare('SELECT count(*) AS n FROM sessions t JOIN staff s ON t.person=s.id AND s.epoch=t.epoch').get().n,0);
db.exec('UPDATE staff SET active=0');
assert.equal((await api({action:'login',email,proof})).status,401);
const redirects=readFileSync(new URL('../../_redirects',import.meta.url),'utf8').trim().split('\n');
assert.deepEqual(redirects,[
  '/newsroom https://newsroom.thepanthervision.com/ 302',
  '/newsroom/ https://newsroom.thepanthervision.com/ 302'
]);
console.log('Password creation, reset, expiry, replay, deactivation and session invalidation passed');
