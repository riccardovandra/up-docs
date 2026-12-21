-- Keep one counter per writer, independent of changes to the writer list.
CREATE TABLE page_shared_rate (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 minute INTEGER NOT NULL,
 writes INTEGER NOT NULL
);
ALTER TABLE page_sharing ADD COLUMN last_writer TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE TRIGGER count_shared_page_write AFTER UPDATE OF revision ON page_sharing
BEGIN
 INSERT INTO page_shared_rate(user_id,minute,writes) VALUES(NEW.last_writer,NEW.minute,1)
 ON CONFLICT(user_id) DO UPDATE SET
 writes=CASE WHEN minute=NEW.minute THEN writes+1 ELSE 1 END,
 minute=NEW.minute;
END;
