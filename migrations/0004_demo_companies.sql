-- Demos are counted before each new one and found by the hourly clean-up.
CREATE INDEX companies_by_expiry ON companies (expires_at) WHERE expires_at IS NOT NULL;
