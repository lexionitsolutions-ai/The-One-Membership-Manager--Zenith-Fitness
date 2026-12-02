# Portal loading and enquiry conversion

The staff portal opens Admissions by default (trainers retain their Overview). Admissions, Renewals, Renewed Members, Enquiries and PT load only the tables they need. Other reports retain the full report response. The API still verifies the current staff assignment and uses the staff token for RLS on every request.

Navigation groups memberships, enquiries/follow-ups, finance/reports and administration. Recently opened sections are cached in memory for up to one minute. Saving, manual refresh, automatic refresh and form-save notifications invalidate cached sections. No member records are stored in browser local storage.

## Release

Deploy the Node application and static assets together. Apply `supabase/migrations/20261202090016_enquiry_admission_conversion.sql` after migration 017 to enable automatic conversion. This migration also reconciles existing enquiries with confirmed admissions. It preserves enquiry records and history; matched records move to the Converted view and leave the default enquiry register and daily follow-ups.

Matching is restricted to the same gym. Phone punctuation is ignored; Indian +91 and leading-zero variants match a ten-digit number. A confirmed admission converts every matching enquiry and clears its follow-up dates. Cancelled admissions and renewal transactions do not trigger conversion. Conversion runs in the same database transaction as admission, so a failed admission cannot leave a converted enquiry. An authenticated conversion writes a follow-up history entry. Reconciliation of older admissions preserves their existing history without inventing a staff actor.

## Validation

Run `npm test`. The performance regression test verifies exactly which tables each primary page requests for administrators and receptionists. Rendering tests check grouped navigation, the default page, separate active/converted enquiry views, and exports.

For the SQL checks, use an empty disposable PostgreSQL database only. Execute these files in order with `psql -v ON_ERROR_STOP=1`:

1. `supabase/tests/enquiry_conversion_isolated.sql` (creates test-only schemas and tables).
2. `supabase/migrations/20261202090016_enquiry_admission_conversion.sql`.
3. `supabase/tests/enquiry_conversion_assertions.sql`.

The isolated test checks reconciliation, phone formats, gym isolation, exclusions, history, retry idempotence and transactional rollback. It must never run against the live gym database.
