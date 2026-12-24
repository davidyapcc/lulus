-- Expense claims: a second kind of request, with the same statuses, versions and audit log. A request
-- has a row either here or in leave_details, and that is what makes it a claim or leave.
CREATE TABLE claim_details (
  request_id TEXT PRIMARY KEY REFERENCES requests (id),
  category TEXT NOT NULL
    CHECK (category IN ('travel', 'meals', 'accommodation', 'supplies', 'other')),
  -- The day the money was spent.
  spent_on TEXT NOT NULL,
  -- Whole sen, so amounts are never rounded.
  amount_sen INTEGER NOT NULL CHECK (amount_sen >= 1)
) STRICT;
