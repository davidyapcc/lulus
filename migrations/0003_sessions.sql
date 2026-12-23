-- Browser sessions. The cookie holds a random token; only its hash is stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  expires_at TEXT NOT NULL
) STRICT;

CREATE INDEX sessions_by_employee ON sessions (employee_id);
CREATE INDEX sessions_by_expiry ON sessions (expires_at);

-- Unlinking an account ends its sessions, as it already stops its agents' tokens.
CREATE TRIGGER sessions_end_when_unlinked
AFTER UPDATE OF github_id ON employees
WHEN OLD.github_id IS NOT NEW.github_id
BEGIN
  DELETE FROM sessions WHERE employee_id = NEW.id;
END;
