# Removed pending cases

Pending Amounts offers Remove case for membership periods, historical PT periods and PT contracts. Admins and receptionists can review the member and current amount in a dialog, optionally enter a reason, and save. The case leaves the active table, pending totals and payment-selection list. A Removed cases section at the bottom of Pending Amounts retains its original charge, paid amount, pending amount at removal, expiry date, staff name, removal date and reason.

Removal does not change charges, membership status, receipts, collection totals or access dates. PT and membership records remain in their registers. Removed snapshots remain unchanged if later receipts or corrections alter the original record. Unreconciled amounts are recorded as unknown, never zero. Removing one membership period does not remove other periods or future renewals.

## Database and release

Apply `supabase/migrations/20261202091409_pending_case_removals.sql` before enabling this feature. It requires migrations 001 through 006. The application remains readable without the new migration, with removal actions hidden and a setup notice shown.

The new table has RLS and SELECT access for active admins and receptionists in the same gym. Direct client writes are denied. A public invoker RPC calls a private checked function to lock the selected membership/contract, recompute its outstanding amount, reject stale balances and record the snapshot plus an audit event. Repeated removal requests return the existing case without duplicating it. Snapshots and staff identity are computed inside the database rather than accepted from the client.

## Verification

Run `npm test` for metric, API, UI, role and regression checks. Run `supabase/tests/pending_cases_smoke.sql` as postgres after the migration for SQL coverage; it rolls back all fixtures. The smoke check validates stale balances, refunds, opening balances, PT, unknown accounting, retry safety, receptionist access, trainer denial, RLS, audit entries and unchanged receipts/membership charges. It has been verified against PostgreSQL 16 using the actual schema migrations in an isolated container.
