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

## Internal navigation regression fix - 2 December 2026

Pending Amounts and several other internal pages previously fell back to the full dashboard request. Navigation also emptied the view before checking the cache, and timed refresh cleared every cached section. Together these made internal screens wait for attendance/history repeatedly.

Every screen now has explicit table requirements in `gym-access-system/dashboardSections.js`. Attendance history and device-import status are requested only by attendance/trainer views (or the legacy full-report endpoint). Responses identify compatible screens so admissions/renewals and PT/pending can share already-loaded data. After the initial page renders, an idle background request prepares the working screens without attendance or device-status queries. Overview and Parameters retain their own report-range cache keys.

Navigation renders a compatible cached screen immediately, including while it refreshes after a minute. Timed refresh and report filters retain other cached screens. Manual refresh, saves, logout and form-save notifications invalidate cached data; an older in-flight request cannot put a removed case back into the cache. Duplicate requests are shared, and late responses may populate their own cache without replacing the currently viewed screen. Cache contents remain in memory only.

A single read-only local benchmark against the gym's live database measured the full-report path at 3,752 ms (36 requests, including 8 attendance-page requests), Pending Amounts at 1,190 ms (13 requests and no attendance), and the background working-screen bundle at 1,595 ms (21 requests and no attendance). These are server-request samples, not a guarantee of browser load times. The benchmark made GET requests only and did not change gym records. Rendered internal screens also skip the unused 30/90-day chart series, while the legacy full-report response retains it.

No database migration is required for this performance fix. Deploy the application and versioned dashboard assets together, then reload the portal once.

## Converted enquiries and old-member follow-ups

Converted enquiries are excluded from every Follow-ups view, including All leads, date filters and counts. Their history remains under Enquiries > Converted, where the update button is hidden to avoid accidentally reopening an admitted member as a prospect. The Old Gym Members follow-up filter shows scheduled member reviews independently of enquiry conversion. A member can therefore leave prospect follow-ups after admission and still appear in retention follow-ups once their membership expires and a review is scheduled.

Existing confirmed admissions can be reconciled by normalized phone within the same gym using the checked enquiry-follow-up RPC. This records Admission Done/converted and preserves conversation history; clear both follow-up date fields on converted matches. Existing member review records must remain unchanged. The admission-conversion SQL migration remains necessary for database-triggered conversion of future admissions.
