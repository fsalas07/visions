export async function post(db,author,message,audience,people,requiresAck,emailed){
  const id=crypto.randomUUID();
  const statements=[
    db.prepare('INSERT INTO announcements(id,author,message,audience,created,requires_ack,emailed,closed) VALUES(?,?,?,?,unixepoch(),?,?,NULL)')
      .bind(id,author,message,audience,+requiresAck,+emailed),
    db.prepare(`INSERT INTO recipients(announcement,person)
      SELECT ?,id FROM staff WHERE active=1 AND id IN (SELECT value FROM json_each(?))`)
      .bind(id,JSON.stringify(people))
  ];
  if(emailed)statements.push(db.prepare(`INSERT INTO mail(person,reason,dedup)
    SELECT person,'Announcement','notice:'||announcement||':'||person||':0'
    FROM recipients WHERE announcement=?`).bind(id));
  await db.batch(statements);
  return id;
}

export async function inbox(db,person,canTrack){
  const {results}=await db.prepare(`SELECT a.*,r.acknowledged,r.person AS recipient FROM announcements a
    LEFT JOIN recipients r ON a.id=r.announcement AND r.person=?
    WHERE a.author=? OR r.person IS NOT NULL ORDER BY a.created DESC,a.rowid DESC`).bind(person,person).all();
  if(canTrack){
    const {results:tracking}=await db.prepare(`SELECT r.*,m.sent,
      (SELECT count(*) FROM mail t WHERE t.person=r.person AND t.dedup IN
      ('notice:'||a.id||':'||r.person||':1','notice:'||a.id||':'||r.person||':3') AND t.sent>0) AS reminders
      FROM announcements a JOIN recipients r ON r.announcement=a.id
      LEFT JOIN mail m ON m.dedup='notice:'||a.id||':'||r.person||':0'
      WHERE a.author=?`).bind(person).all();
    for(const n of results)if(n.author===person)n.tracking=tracking.filter(t=>t.announcement===n.id);
  }
  return results;
}

export function acknowledge(db,id,person){
  return db.prepare(`UPDATE recipients SET acknowledged=coalesce(acknowledged,unixepoch())
    WHERE announcement=? AND person=? AND announcement IN
    (SELECT id FROM announcements WHERE requires_ack=1 AND closed IS NULL)`).bind(id,person).run();
}

export function queueReminders(db){
  // When a scheduled run was missed, queue only the most recent follow-up.
  return db.prepare(`INSERT OR IGNORE INTO mail(person,reason,dedup)
    SELECT r.person,'Acknowledgment reminder','notice:'||a.id||':'||r.person||':'||
      CASE WHEN unixepoch()-m.sent>=259200 THEN '3' ELSE '1' END
    FROM announcements a JOIN recipients r ON a.id=r.announcement
    JOIN staff s ON s.id=r.person JOIN mail m ON m.dedup='notice:'||a.id||':'||r.person||':0'
    WHERE a.emailed=1 AND a.closed IS NULL AND a.requires_ack=1 AND r.acknowledged IS NULL
      AND s.active=1 AND s.expires IS NULL AND m.sent>0 AND unixepoch()-m.sent BETWEEN 86400 AND 604800`).run();
}
