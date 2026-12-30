-- The library counts each doc's members. Both doc_id indexes on doc_members are
-- partial (one for people, one for pending invites), so SQLite cannot use them
-- for a plain `WHERE doc_id = ?` and read the whole table once per doc.
CREATE INDEX doc_members_doc ON doc_members(doc_id);
