-- Companies, employees, requests and the audit log.

CREATE TABLE companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- Set only for demo sandboxes, which are deleted after this time.
  expires_at TEXT
) STRICT;

CREATE TABLE employees (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies (id),
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee', 'manager')),
  employment_start TEXT NOT NULL
) STRICT;

CREATE INDEX employees_by_company ON employees (company_id);

CREATE TABLE requests (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies (id),
  employee_id TEXT NOT NULL REFERENCES employees (id),
  status TEXT NOT NULL
    CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'discarded')),
  -- Goes up by one on every change. A write names the version it was based on.
  version INTEGER NOT NULL CHECK (version >= 1),
  -- The audit event that produced this version.
  last_event_id TEXT NOT NULL,
  note TEXT NOT NULL,
  -- Whether the current note was written by an agent or by a person in the browser.
  note_channel TEXT NOT NULL CHECK (note_channel IN ('agent', 'browser')),
  decided_by TEXT REFERENCES employees (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- Nobody decides their own request, and a decision always has a decider.
  CHECK (decided_by IS NULL OR decided_by <> employee_id),
  CHECK ((status IN ('approved', 'rejected')) = (decided_by IS NOT NULL))
) STRICT;

CREATE INDEX requests_by_employee ON requests (employee_id, status);
CREATE INDEX requests_by_company ON requests (company_id, status);

CREATE TABLE leave_details (
  request_id TEXT PRIMARY KEY REFERENCES requests (id),
  leave_type TEXT NOT NULL CHECK (leave_type IN ('annual', 'sick')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  -- Working days between the two dates, worked out by the server.
  days INTEGER NOT NULL CHECK (days >= 1),
  CHECK (start_date <= end_date),
  -- Leave comes out of one calendar year's balance.
  CHECK (substr(start_date, 1, 4) = substr(end_date, 1, 4))
) STRICT;

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES requests (id),
  version INTEGER NOT NULL,
  actor_id TEXT NOT NULL REFERENCES employees (id),
  channel TEXT NOT NULL CHECK (channel IN ('agent', 'browser')),
  action TEXT NOT NULL
    CHECK (action IN ('draft', 'edit', 'submit', 'withdraw', 'approve', 'reject', 'discard')),
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT,
  -- What the request said at this version, as JSON.
  snapshot TEXT NOT NULL,
  at TEXT NOT NULL,
  -- One event per version, so one version can't be decided twice.
  UNIQUE (request_id, version),
  -- An agent can only draft and discard.
  CHECK (channel = 'browser' OR action IN ('draft', 'discard'))
-- No hidden row number, so the two keys above are the only way to name a row.
) STRICT, WITHOUT ROWID;

-- The log is append-only. Deleting is allowed only to clear away a demo sandbox.
CREATE TRIGGER audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit events cannot be changed');
END;

-- INSERT OR REPLACE removes the old row without running the delete trigger, so it's refused here.
CREATE TRIGGER audit_events_no_replace
BEFORE INSERT ON audit_events
WHEN EXISTS (
  SELECT 1 FROM audit_events
  WHERE id = NEW.id OR (request_id = NEW.request_id AND version = NEW.version)
)
BEGIN
  SELECT RAISE(ABORT, 'audit events cannot be replaced');
END;

CREATE TRIGGER audit_events_no_delete
BEFORE DELETE ON audit_events
WHEN (
  SELECT c.expires_at
  FROM requests r JOIN companies c ON c.id = r.company_id
  WHERE r.id = OLD.request_id
) IS NULL
BEGIN
  SELECT RAISE(ABORT, 'audit events cannot be deleted');
END;
