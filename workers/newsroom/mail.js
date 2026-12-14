// Sending is opt-in. Keep credentials in Worker secrets, never in D1 or the browser.
const desk='https://thepanthervision.com/newsroom';
const sender='visions@pccc.edu';
const guid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function mailEnabled(env){
  return env.MAIL_ENABLED==='true' && !!(guid.test(env.MS_TENANT_ID) && guid.test(env.MS_CLIENT_ID) && env.MS_SIGNING_KEY && env.MS_CERT_HASH);
}

function base64url(bytes){
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}
const encode=obj=>base64url(new TextEncoder().encode(JSON.stringify(obj)));
async function assertion(env,aud){
  const key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(env.MS_SIGNING_KEY),c=>c.charCodeAt(0)),
    {name:'RSA-PSS',hash:'SHA-256'},false,['sign']);
  const iat=Math.floor(Date.now()/1000);
  const header=encode({alg:'PS256',typ:'JWT','x5t#S256':env.MS_CERT_HASH});
  const payload=encode({aud,iss:env.MS_CLIENT_ID,sub:env.MS_CLIENT_ID,iat,nbf:iat-30,exp:iat+300,jti:crypto.randomUUID()});
  const data=header+'.'+payload;
  const signature=await crypto.subtle.sign({name:'RSA-PSS',saltLength:32},key,new TextEncoder().encode(data));
  return data+'.'+base64url(new Uint8Array(signature));
}

async function transport(env){
  if(!mailEnabled(env))throw Error('Mail disabled');
  const endpoint='https://login.microsoftonline.com/'+env.MS_TENANT_ID+'/oauth2/v2.0/token';
  const auth=await fetch(endpoint,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    body:new URLSearchParams({client_id:env.MS_CLIENT_ID,client_assertion:await assertion(env,endpoint),
      client_assertion_type:'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      scope:'https://graph.microsoft.com/.default',grant_type:'client_credentials'})
  });
  if(!auth.ok)throw Error('Microsoft authentication failed ('+auth.status+')');
  const {access_token}=await auth.json();
  if(!access_token)throw Error('Microsoft authentication failed');
  return async (to,subject,content)=>{
    const response=await fetch('https://graph.microsoft.com/v1.0/users/'+encodeURIComponent(env.MS_MAILBOX_ID||sender)+'/sendMail',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json'},
      body:JSON.stringify({message:{subject,body:{contentType:'Text',content},
        toRecipients:[{emailAddress:{address:to}}]},saveToSentItems:false})
    });
    if(response.status!==202)throw Error('Microsoft sendMail failed ('+response.status+')');
  };
}

// Never queue an invitation key. On failure let the issuing editor share it privately.
export async function invitation(env,email,code,requested){
  if(!requested||!mailEnabled(env))return {code};
  try{
    const send=await transport(env);
    await send(email,'Your invitation to The Panther Vision newsroom',[
      'Welcome to The Panther Vision newsroom.','',
      'Open '+desk+' and sign in using this email address and the one-time key below.',
      '',code,'','This key expires in 48 hours. Save the personal key shown after your first sign-in in a password manager.',
      'Keep both keys private. If you were not expecting this invitation, contact '+sender+'.'
    ].join('\n'));
    return {accepted:true};
  }catch(error){
    console.error('Invitation submission could not be confirmed.');
    return {code,unconfirmed:true};
  }
}

export async function notify(env,person,reason,dedup=crypto.randomUUID()){
  if(!mailEnabled(env))return;
  await env.DB.prepare('INSERT OR IGNORE INTO mail(person,reason,dedup) VALUES(?,?,?)').bind(person,reason,dedup).run();
}

export async function reminders(env){
  const db=env.DB;
  await db.prepare('DELETE FROM sessions WHERE expires<=unixepoch()').run();
  if(!mailEnabled(env))return;
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
  const {results}=await db.prepare("SELECT id,writer,due FROM stories WHERE stage IN ('Assigned','In progress','Changes requested') AND due<=date(?, '+2 days')").bind(today).all();
  for(const s of results){
    const overdue=s.due<today;
    await notify(env,s.writer,'Assignment #'+s.id+(overdue?' is overdue.':' is due by '+s.due+'.'),[s.id,s.writer,s.due,overdue].join('-'));
  }
  if(new Date(today).getUTCDay()===1){
    const {results:members}=await db.prepare('SELECT id FROM staff WHERE active=1 AND joined IS NOT NULL').all();
    for(const u of members)await notify(env,u.id,'Your weekly assignment board is ready.',today+'-'+u.id);
  }
  await deliver(env);
}

export async function deliver(env){
  if(!mailEnabled(env))return;
  const db=env.DB;
  const batch=await db.prepare('SELECT m.*,s.email FROM mail m JOIN staff s ON m.person=s.id WHERE m.sent IS NULL AND s.active=1 AND s.expires IS NULL ORDER BY m.id LIMIT 15').all();
  if(!batch.results.length)return;
  const send=await transport(env);
  for(const m of batch.results){
    // Graph has no idempotency key. Claim atomically and hold ambiguous failures for review.
    const claim=await db.prepare('UPDATE mail SET sent=-1 WHERE id=? AND sent IS NULL').bind(m.id).run();
    if(!claim.meta.changes)continue;
    const match=m.dedup.match(/^(\d+)-(\d+)-(\d{4}-\d{2}-\d{2})-(true|false)$/);
    if(match){
      const open=await db.prepare("SELECT id FROM stories WHERE id=? AND writer=? AND due=? AND stage IN ('Assigned','In progress','Changes requested')").bind(+match[1],m.person,match[3]).first();
      const late=match[3]<new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
      if(!open||late!==(match[4]==='true')){
        await db.prepare('UPDATE mail SET sent=-2 WHERE id=?').bind(m.id).run();
        continue;
      }
    }
    await send(m.email,'The Panther Vision newsroom',m.reason+'\n\nOpen your desk at '+desk);
    await db.prepare('UPDATE mail SET sent=unixepoch() WHERE id=?').bind(m.id).run();
  }
}
