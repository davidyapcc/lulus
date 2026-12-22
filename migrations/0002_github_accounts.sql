-- Which GitHub account signs in as which employee. GitHub's numeric ID never changes; a login can.
ALTER TABLE employees ADD COLUMN github_id INTEGER;

CREATE UNIQUE INDEX employees_by_github_id ON employees (github_id);
