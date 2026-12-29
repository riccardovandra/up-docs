-- Plans: a goal that can be finished, with its tasks in ordered groups, as
-- library items of their own beside docs, diagrams, sheets, pages and designs.
-- `content` is the whole plan as JSON (PlanContent in src/shared/plans.ts): a
-- plan is small, and one value keeps each change and its undo atomic.
-- `revision` goes up by one with every change; a write names the revision it
-- was made from, so two writers never overwrite each other.
-- Like a sheet, a plan outlives its project (it moves to no project) and its
-- creator's account (then only the admin manages it).

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX plans_project ON plans(project_id, updated_at DESC);

-- The undo stack: one row per change, with the content from before it. Undo
-- restores the newest row's content and removes that row. `change_id` is the
-- sender's id for the change, so a retry after a lost reply is not applied twice.
CREATE TABLE plan_history (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  change_id TEXT NOT NULL,
  content TEXT NOT NULL,
  summary TEXT NOT NULL,
  by_name TEXT NOT NULL,
  by_kind TEXT NOT NULL CHECK (by_kind IN ('person', 'agent')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (plan_id, revision)
);
CREATE UNIQUE INDEX plan_history_change ON plan_history(plan_id, change_id);

-- People on a plan, in the shape of sheet_members.
CREATE TABLE plan_members (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'commenter', 'viewer')),
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  CHECK ((user_id IS NULL) <> (email IS NULL))
);
CREATE UNIQUE INDEX plan_members_plan_user ON plan_members(plan_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX plan_members_plan_email ON plan_members(plan_id, email) WHERE email IS NOT NULL;
CREATE INDEX plan_members_user ON plan_members(user_id);
CREATE INDEX plan_members_email ON plan_members(email);
