-- Source identity stays out of page metadata visible to shared readers.
CREATE TABLE claude_artifacts (
  account TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  url TEXT NOT NULL,
  page_id TEXT NOT NULL UNIQUE REFERENCES pages(id) ON DELETE CASCADE,
  PRIMARY KEY (account, artifact_id)
);
