CREATE TABLE IF NOT EXISTS password_links (
 digest TEXT PRIMARY KEY, person INTEGER NOT NULL REFERENCES staff(id),
 epoch INTEGER NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS links_by_account ON password_links(person,created);
