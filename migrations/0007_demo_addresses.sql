-- The IP address a demo was started from, to limit how many one address runs. It goes with the demo.
ALTER TABLE companies ADD COLUMN started_from TEXT;
