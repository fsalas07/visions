CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY, author INTEGER NOT NULL REFERENCES staff(id),
  message TEXT NOT NULL, audience TEXT NOT NULL, created INTEGER NOT NULL,
  requires_ack INTEGER NOT NULL, emailed INTEGER NOT NULL, closed INTEGER
);
CREATE TABLE IF NOT EXISTS recipients (
  announcement TEXT NOT NULL REFERENCES announcements(id), person INTEGER NOT NULL REFERENCES staff(id),
  acknowledged INTEGER, PRIMARY KEY(announcement,person)
);
CREATE INDEX IF NOT EXISTS inbox ON recipients(person,announcement);
CREATE INDEX IF NOT EXISTS pending_mail ON mail(sent,id);
CREATE TABLE IF NOT EXISTS mail_attempts (
  mail_id INTEGER PRIMARY KEY REFERENCES mail(id), attempts INTEGER NOT NULL, started INTEGER NOT NULL
);
