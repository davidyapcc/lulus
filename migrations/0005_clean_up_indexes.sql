-- Deleting an employee makes the database look for rows that still point to them. Without these it
-- reads both tables in full for each one, which uses up the free plan's daily reads.
CREATE INDEX audit_events_by_actor ON audit_events (actor_id);
CREATE INDEX requests_by_decider ON requests (decided_by) WHERE decided_by IS NOT NULL;
