CREATE INDEX IF NOT EXISTS stories_desk_stage ON stories(desk, stage);
CREATE INDEX IF NOT EXISTS stories_writer ON stories(writer);
CREATE INDEX IF NOT EXISTS stories_editor ON stories(editor);
CREATE INDEX IF NOT EXISTS stories_stage_due ON stories(stage, due);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
CREATE INDEX IF NOT EXISTS announcements_author_created ON announcements(author, created);
