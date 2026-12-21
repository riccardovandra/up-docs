CREATE TABLE page_memory (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
 tab_id TEXT NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
 page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
 instance_id TEXT NOT NULL,
 approved_version INTEGER NOT NULL,
 approved_digest TEXT NOT NULL,
 schema_hash TEXT NOT NULL,
 revision INTEGER NOT NULL,
 saved TEXT NOT NULL CHECK(length(CAST(saved AS BLOB)) <= 8192),
 minute INTEGER NOT NULL,
 writes INTEGER NOT NULL,
 PRIMARY KEY(user_id, doc_id, tab_id, page_id, instance_id)
);
CREATE INDEX page_memory_rate ON page_memory(user_id, minute);
