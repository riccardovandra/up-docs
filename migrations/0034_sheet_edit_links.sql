-- Edit links for sheets: an owner may let anyone with the public link edit,
-- once they have confirmed an email address.
--
-- People who edit by link live in a table of their own, never in
-- sheet_members. Every other check (agent tokens, MCP, lists, sharing,
-- sign-in) reads sheet_members, so a link gives none of them anything.

ALTER TABLE public_links ADD COLUMN access TEXT NOT NULL DEFAULT 'view'
  CHECK (access IN ('view', 'edit'));

-- An account first made through an edit link. Until its person is added to
-- something by name, it reaches the sheets it joined and nothing else.
ALTER TABLE users ADD COLUMN link_guest INTEGER NOT NULL DEFAULT 0;

-- `token` is the link they joined with: the row counts only while that link
-- exists and allows editing, so resetting or turning it off ends it at once.
-- `blocked` outlives the link, so a removed person cannot join again.
CREATE TABLE sheet_link_editors (
  sheet_id TEXT NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  blocked INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  last_edit_at INTEGER,
  minute INTEGER NOT NULL DEFAULT 0,
  minute_lists INTEGER NOT NULL DEFAULT 0,
  minute_cells INTEGER NOT NULL DEFAULT 0,
  day INTEGER NOT NULL DEFAULT 0,
  day_cells INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sheet_id, user_id)
);

-- Sign-in codes sent for one edit link in the current hour.
CREATE TABLE link_code_limits (
  token TEXT PRIMARY KEY REFERENCES public_links(token) ON DELETE CASCADE,
  hour INTEGER NOT NULL,
  sent INTEGER NOT NULL
);

-- The whole sheet as it was before a link editor's or an agent's edits, or
-- before a restore. `data` is gzipped JSON records in base64, in parts below
-- D1's 2 MB row limit.
CREATE TABLE sheet_restore_points (
  id TEXT PRIMARY KEY,
  sheet_id TEXT NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('link', 'agent', 'restore')),
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX sheet_restore_points_sheet ON sheet_restore_points(sheet_id, created_at DESC);

CREATE TABLE sheet_restore_parts (
  point_id TEXT NOT NULL REFERENCES sheet_restore_points(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (point_id, seq)
);
