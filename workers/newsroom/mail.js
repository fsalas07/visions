import {queueReminders} from './announcements.js';
const desk='https://newsroom.thepanthervision.com/';
const sender='The Panther Vision <newsroom@thepanthervision.com>';
const reply='visions@pccc.edu';
export function mailEnabled(env){
  return env.MAIL_ENABLED==='true' && !!env.RESEND_API_KEY;
}

async function send(env,to,subject,text,identity){
  if(!mailEnabled(env))throw Error('Mail disabled');
  const response=await fetch('https://api.resend.com/emails',{
    method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
    headers:{'User-Agent':'PantherVisionNewsroom/1.0 (https://thepanthervision.com)',Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json',
      'Idempotency-Key':'pv-'+identity},
    body:JSON.stringify({from:sender,reply_to:reply,to:[to],subject,text})
  });
  if(!response.ok){
    const code=await response.json().then(x=>x.name).catch(()=>null);
    console.error('Mail provider status',response.status,/^[a-z_]{1,48}$/.test(code||'')?code:'unknown');
    const error=Error('Resend rejected submission ('+response.status+')');
    error.retry=response.status===429||response.status>=500;
    throw error;
  }
  if(!(await response.json()).id)throw Error('Missing message ID');
}

// The only copy of the raw URL travels directly to the recipient.
export function sendPasswordLink(env,email,url,invite){
  return send(env,email,invite?'Set up your Panther Vision newsroom account':'Set or reset your Panther Vision newsroom password',[
    invite?'Welcome to The Panther Vision newsroom.':'A password setup or reset was requested for your newsroom account.',
    '', 'Open this private link to choose a password.', '', url, '',
    'This single-use link expires in '+(invite?'48 hours.':'30 minutes.'),
    'This changes only your newsroom password. Your college email password stays the same.',
    'If you did not request this, ignore the message. Do not forward the link.'
  ].join('\n'),'password-'+crypto.randomUUID());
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
  const {results}=await db.prepare("SELECT id,writer,due FROM stories WHERE stage IN ('Assigned','In progress','Changes requested') AND due<>'' AND due<=date(?, '+2 days')").bind(today).all();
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
  await queueReminders(db);
  // Mark exhausted or expired uncertain submissions as failed instead of leaving them at -1.
  await db.prepare(`UPDATE mail SET sent=-3 WHERE sent=-1 AND id IN
    (SELECT mail_id FROM mail_attempts WHERE attempts>=4 OR started<unixepoch()-72000)`).run();
  // A timed-out Worker may have submitted a message before persisting the receipt.
  // Retry only inside Resend's 24-hour idempotency window.
  await db.prepare(`UPDATE mail SET sent=NULL WHERE sent=-1 AND id IN
    (SELECT mail_id FROM mail_attempts WHERE attempts<4 AND started BETWEEN unixepoch()-72000 AND unixepoch()-900)`).run();
  const batch=await db.prepare('SELECT m.*,s.email FROM mail m JOIN staff s ON m.person=s.id WHERE m.sent IS NULL AND s.active=1 AND s.expires IS NULL ORDER BY m.id LIMIT 15').all();
  if(!batch.results.length)return;

  for(let i=0;i<batch.results.length;i++){
    const m=batch.results[i];
    // Claim each message before submitting. Never send to a list in a single envelope.
    const claim=await db.prepare('UPDATE mail SET sent=-1 WHERE id=? AND sent IS NULL').bind(m.id).run();
    if(!claim.meta.changes)continue;
    const dedup=m.dedup||'';
    const match=dedup.match(/^(\d+)-(\d+)-(\d{4}-\d{2}-\d{2})-(true|false)$/);
    if(match){
      const open=await db.prepare("SELECT id FROM stories WHERE id=? AND writer=? AND due=? AND stage IN ('Assigned','In progress','Changes requested')").bind(+match[1],m.person,match[3]).first();
      const late=match[3]<new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
      if(!open||late!==(match[4]==='true')){
        await db.prepare('UPDATE mail SET sent=-2 WHERE id=?').bind(m.id).run();
        continue;
      }
    }
    let subject='The Panther Vision newsroom', text=m.reason+'\n\nOpen your desk at '+desk;
    if(dedup.startsWith('notice:')){
      const [,id,,step]=dedup.split(':');
      const item=await db.prepare(`SELECT a.message,a.requires_ack,r.acknowledged FROM announcements a
        JOIN recipients r ON r.announcement=a.id JOIN staff s ON s.id=r.person
        WHERE a.id=? AND r.person=? AND s.active=1 AND a.closed IS NULL AND a.emailed=1
        AND a.created>unixepoch()-604800`).bind(id,m.person).first();
      if(!item || (step!=='0' && item.acknowledged)){
        await db.prepare('UPDATE mail SET sent=-2 WHERE id=?').bind(m.id).run();
        continue;
      }
      subject=step==='0'?'The Panther Vision | Staff announcement':'The Panther Vision | Acknowledgment requested';
      const prompt=item.requires_ack&&!item.acknowledged?'Sign in, open Announcements and select Acknowledge.':'Open Announcements in your newsroom.';
      text=item.message+'\n\n'+prompt+'\n'+desk+'\n\nThe Panther Vision';
    }
    const attempt=await db.prepare(`INSERT INTO mail_attempts(mail_id,attempts,started) VALUES(?,1,unixepoch())
      ON CONFLICT(mail_id) DO UPDATE SET attempts=attempts+1 RETURNING attempts,started`).bind(m.id).first();
    if(attempt.attempts>4 || Date.now()/1000-attempt.started>72000){
      await db.prepare('UPDATE mail SET sent=-3 WHERE id=?').bind(m.id).run();
      console.error('Review newsroom mail item',m.id);
      continue;
    }
    try{
      await send(env,m.email,subject,text,'mail-'+m.id);
    }catch(error){
      if(error.retry===false || attempt.attempts>=4){
        await db.prepare('UPDATE mail SET sent=-3 WHERE id=?').bind(m.id).run();
        console.error('Review newsroom mail item',m.id);
      }
      continue;
    }
    await db.prepare('UPDATE mail SET sent=unixepoch() WHERE id=?').bind(m.id).run();
    if(i<batch.results.length-1)await new Promise(resolve=>setTimeout(resolve,550));
  }
}
