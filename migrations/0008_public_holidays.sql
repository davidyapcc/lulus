-- Where each person works, which decides their weekend and public holidays. Everyone already here
-- works in Kuala Lumpur. The default also lets the version before this one keep adding demos while
-- the new one is being deployed.
ALTER TABLE employees ADD COLUMN state TEXT NOT NULL DEFAULT 'Kuala Lumpur'
  CHECK (state IN ('Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Labuan', 'Melaka',
    'Negeri Sembilan', 'Pahang', 'Penang', 'Perak', 'Perlis', 'Putrajaya', 'Sabah', 'Sarawak',
    'Selangor', 'Terengganu'));

-- The public holidays left out of `days`, as JSON. NULL when they weren't looked up: leave saved
-- before this column existed, or in a year that Lulus has no list for.
ALTER TABLE leave_details ADD COLUMN holidays TEXT CHECK (json_valid(holidays));
