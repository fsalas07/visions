import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {deliver,invitation,notify,reminders} from './mail.js';
const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('schema.sql',import.meta.url),'utf8'));
const env={DB:{prepare(sql){
  const stmt=db.prepare(sql);
  let args=[];
  return {bind(...values){args=values;return this},all:()=>({results:stmt.all(...args)}),first:()=>stmt.get(...args),run:()=>({meta:stmt.run(...args)})};
}}};
let sent=[],calls=0;
const code='temporary-secret',to='writer@example.com';
const keys=await crypto.subtle.generateKey({name:'RSA-PSS',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const fake=async(url,init)=>{
  calls++;
  if(url.startsWith('https://login.microsoftonline.com/')){
    const [header,body,sig]=init.body.get('client_assertion').split('.');
    assert.equal(JSON.parse(Buffer.from(body,'base64url')).aud,url);
    assert(await crypto.subtle.verify({name:'RSA-PSS',saltLength:32},keys.publicKey,Buffer.from(sig,'base64url'),Buffer.from(header+'.'+body)));
    return Response.json({access_token:'mock'});
  }
  assert.equal(url,'https://graph.microsoft.com/v1.0/users/visions%40pccc.edu/sendMail');
  assert.equal(init.headers.Authorization,'Bearer mock');
  const {message}=JSON.parse(init.body);
  assert.deepEqual(message.toRecipients,[{emailAddress:{address:to}}]);
  sent.push(message.body.content);
  return new Response(null,{status:202});
};
globalThis.fetch=fake;
await reminders(env);
assert.deepEqual(await invitation(env,to,code,true),{code});
assert.equal(calls,0);
Object.assign(env,{MAIL_ENABLED:'true',MS_CLIENT_ID:crypto.randomUUID(),MS_TENANT_ID:crypto.randomUUID(),MS_CERT_HASH:'test',MS_SIGNING_KEY:Buffer.from(await crypto.subtle.exportKey('pkcs8',keys.privateKey)).toString('base64')});
await invitation(env,to,code,false);
assert.equal(calls,0);
assert.deepEqual(await invitation(env,to,code,true),{accepted:true});
assert(sent.pop().includes(code));
globalThis.fetch=async()=>new Response(null,{status:403});
assert.deepEqual(await invitation(env,to,code,true),{code,unconfirmed:true});
globalThis.fetch=fake;
db.exec(`INSERT INTO staff(name,email,role,desk,credential,joined) VALUES('Test','writer@example.com','Writer','news','a',1),('Other','inactive@example.com','Writer','news','b',1);
UPDATE staff SET active=0 WHERE id=2;
INSERT INTO stories(title,desk,term,writer,due,stage,modified) VALUES
('One','news','Spring',1,date('now','+1 day'),'Assigned',0),
('Two','news','Spring',1,date('now','-4 days'),'In progress',0),
('Three','news','Spring',1,date('now','+1 day'),'Approved',0);`);
await notify(env,1,'Review ready');
await notify(env,2,'Inactive recipient');
await reminders(env);
assert(sent.includes('')===false && sent.some(s=>s.includes('overdue')) && sent.some(s=>s.includes('due by')) && sent.some(s=>s.includes('Review ready')));
const count=sent.length;
await reminders(env);
assert.equal(sent.length,count);
await notify(env,1,'Single delivery');
await Promise.all([deliver(env),deliver(env)]);
assert.equal(sent.length,count+1);
assert(!JSON.stringify(db.prepare('select * from mail').all()).includes(code));
console.log('Simulated Microsoft mail checks passed.');
