// Only enabled once a verified sender and API secret have been configured.
export async function notify(env,person,reason,dedup=crypto.randomUUID()){
  if(!env.MAIL_FROM || !env.RESEND_API_KEY)return;
  await env.DB.prepare('INSERT OR IGNORE INTO mail(person,reason,dedup) VALUES(?,?,?)').bind(person,reason,dedup).run();
}
export async function reminders(env){
  const db=env.DB;
  await db.prepare('DELETE FROM sessions WHERE expires<=unixepoch()').run();
  if(!env.MAIL_FROM || !env.RESEND_API_KEY)return;
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
  const {results}=await db.prepare("SELECT id,writer,due FROM stories WHERE stage IN ('Assigned','In progress','Changes requested') AND due<=date(?, '+2 days')").bind(today).all();
  for(const s of results){
    const overdue=s.due<today;
    await notify(env,s.writer,overdue?'An assignment is overdue.':'An assignment is due by '+s.due+'.',[s.id,s.writer,s.due,overdue].join('-'));
  }
  if(new Date(today).getUTCDay()===1){
    const {results:members}=await db.prepare('SELECT id FROM staff WHERE active=1 AND joined IS NOT NULL').all();
    for(const u of members)await notify(env,u.id,'Your weekly assignment board is ready.',today+'-'+u.id);
  }
  const batch=await db.prepare('SELECT m.*,s.email FROM mail m JOIN staff s ON m.person=s.id WHERE m.sent IS NULL AND s.active=1 AND s.expires IS NULL ORDER BY m.id LIMIT 30').all();
  for(const m of batch.results){
    const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{
      Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'newsroom-'+m.id
    },body:JSON.stringify({from:env.MAIL_FROM,to:[m.email],subject:'The Panther Vision newsroom',text:m.reason+'\n\nOpen your desk at https://thepanthervision.com/newsroom'})});
    if(!res.ok)throw Error('Mail service returned '+res.status);
    await db.prepare('UPDATE mail SET sent=unixepoch() WHERE id=?').bind(m.id).run();
  }
}
