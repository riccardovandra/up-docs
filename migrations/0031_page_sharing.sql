-- Authorizations refer to membership rows, so removing and reinviting
-- someone does not restore an old approval or writer assignment.
CREATE TABLE page_sharing (
 doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
 tab_id TEXT NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
 page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
 instance_id TEXT NOT NULL,
 grant_id TEXT NOT NULL UNIQUE,
 version INTEGER NOT NULL,
 digest TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('off','view','personal','shared')),
 doc_owner TEXT,
 page_owner TEXT,
 writers TEXT NOT NULL,
 schema_hash TEXT,
 saved TEXT NOT NULL DEFAULT '{}' CHECK(length(CAST(saved AS BLOB)) <= 8192),
 revision INTEGER NOT NULL DEFAULT 0,
 minute INTEGER NOT NULL DEFAULT 0,
 writes INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(doc_id,tab_id,page_id,instance_id)
);
CREATE VIEW active_page_sharing AS
 SELECT s.* FROM page_sharing s
 JOIN doc_members d ON d.id=s.doc_owner AND d.doc_id=s.doc_id AND d.role='owner'
 JOIN page_members p ON p.id=s.page_owner AND p.page_id=s.page_id AND p.role='owner'
 JOIN pages a ON a.id=s.page_id AND a.version=s.version
 JOIN page_versions v ON v.page_id=s.page_id AND v.version=s.version AND v.sha256=s.digest
 WHERE s.mode!='off';
