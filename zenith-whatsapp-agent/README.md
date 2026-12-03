# Zenith Fitness WhatsApp agent

An independently deployed Node.js 24 service for the existing Zenith portal. There is no second frontend and no duplicate Zenith business database. Conversations, scheduling, trial bookings, callbacks, controls and audit events live in Supabase. The existing portal remains usable if this service is stopped.

## Current delivery status

An OCI Always Free AMD Micro host in Mumbai was deployed on 2 December 2026 after both A1 allocation requests were rejected for capacity. The agent, Evolution Go and both provider PostgreSQL databases pass process health checks. The production portal integration secret is configured, the WhatsApp migration is applied to the existing Supabase project, and all ten new tables have RLS with browser-role access denied. An encrypted provider backup was created and copied off the host with its checksum verified.

Evolution Go community activation is free (https://docs.evolutionfoundation.com.br/licensing). Its licence is active and the configured Zenith business number is paired and verified. The guided business flows are deployed; 129 tests pass. One owner-authorised test message was sent successfully through the protected outbox. Payment-media and full customer conversation acceptance tests still need owner review. Production outreach remains disabled; process health alone does not establish end-to-end acceptance.

## Free guided assistant

`REPLY_MODE=guided` uses fixed conversation flows and authorised backend tools. No AI account, API key, model or AI usage charges are required. The menu offers packages, timings, directions, facilities, PT, buying, renewal, a free trial, callbacks and complaints. Joining enquiry and receptionist are not menu options. Explicit requests for a person still go to staff.

Approved information is published from `scripts/whatsapp-business-knowledge.json`. Prices, payment instructions and offers are never inferred. Membership flows collect a name, category and package, then send the payment QR, UPI ID and GPay number. Screenshots are image evidence for staff verification; they never create payments, admissions or renewals. The QR asset was generated from the owner-supplied UPI ID and independently decoded for verification; it reproduces the payment destination, not the attached decorative design.

Trial booking collects a name and trial date; there is no arrival-time question, fitness-goal questionnaire or SKIP step. Customers may choose a trial date on Monday-Saturday, within today and the next two India calendar days. Sundays are excluded even though the gym is open. Saving a trial request confirms the arrival directly; no capacity or one-on-one PT commitment is invented. These flexible arrivals appear separately from the older fixed-slot trial bookings.

Callbacks, admission/renewal requests, payment proofs and trials notify Sonali and Rajvardhan. Complaints and unanswered questions alert only Rajvardhan and pause automated conversation after the acknowledgement. Staff use Resume automation in the portal to restart a paused chat. Staff alerts have stable dedupe keys and obey manual-send pacing, caps, connection and emergency-stop controls.

An owner-approved team group can also receive saved trial schedules. Its separate durable outbox uses destination validation, a per-group sender lease and final stop/eligibility checks. Ambiguous sends are held for review. Incoming group chats remain ignored. Set `GROUP_ALERTS_ENABLED=true` only after configuring the exact group route.

Hi and Hello show a greeting with services, Instagram and options in one message. Customer-facing messages do not use the word MENU. Common questions about fees, PT, timings, location and facilities can interrupt a booking without discarding it; Instagram questions are answered directly. Turn bootstrap is fetched in one request, and an incoming webhook wakes a busy worker as soon as its current cycle ends, rather than waiting for fallback polling.

Requests, flow state, staff routes and encrypted WhatsApp media metadata reuse the existing service-role-only `wa_events` journal; no schema migration or new public grants are required. The portal shows membership verification requests, trial arrivals and complaints. Mark handled is an operational status, not a financial transaction. Customer image bytes are downloaded from WhatsApp only while forwarding and are not uploaded to public storage.

English, Marathi and Hindi menus are available. Detailed flow prompts and the owner-approved facts currently use English. This is a guided assistant, not a language model: unsupported questions go to staff. STOP, refusal, takeover, knowledge validity, test mode, emergency stop, leases and delivery-uncertainty checks remain enforced. General customer outreach remains subject to separate production approval.

## Verified upstream facts (2 December 2026)

- Provider: **Evolution Go**, https://github.com/evolution-foundation/evolution-go, not Evolution API v2.
- Latest non-prerelease inspected: **0.7.3**, published 12 November 2026: https://github.com/evolution-foundation/evolution-go/releases/tag/0.7.3.
- Verified image: `evoapicloud/evolution-go:0.7.3`, pinned to the multi-platform digest in Compose. Docker manifest includes linux/amd64 and linux/arm64. Node's pinned base and PostgreSQL images also support ARM64. No emulated AMD64 provider is needed on A1.
- Use tagged Swagger/routes, not the README's abbreviated endpoint examples: https://github.com/evolution-foundation/evolution-go/blob/0.7.3/docs/swagger.json.
- Global `apikey`: `/instance/all`, `/instance/create`. Instance `apikey`: `/instance/connect`, `/instance/qr`, `/instance/status`, `/instance/reconnect`, `/send/text`. Creation includes a UUID `instanceId`, `name=zenith-fitness`, and a private instance token. Sending includes `number`, `text`, and the durable message ID in `id`.
- Relevant environment names: `GLOBAL_API_KEY`, `SERVER_PORT`, `POSTGRES_AUTH_DB`, `POSTGRES_USERS_DB`, `CONNECT_ON_STARTUP`, `WEBHOOK_URL`, `DATABASE_SAVE_MESSAGES`. Optional AMQP/NATS/MinIO are disabled.
- Evolution Go requires runtime licence registration/activation; API access may return 503 before activation. A public licence fee was not verified. **Do not assume the runtime licence is free. Obtain and approve the actual terms/price before activating or paying.** Its source licence does not establish the runtime activation cost. See upstream README/LICENSE.
- Tagged webhook producer does not attach a custom signature/header. Webhooks therefore stay on the private Docker network and use a strong secret path. Never expose that listener publicly. Protect/redact provider logs because upstream can log webhook URLs.
- Actual event payloads wrap `event` and `data`; direct-message fields include `data.Info.Chat`, `ID`, `IsFromMe`, and `data.Message.conversation`/`extendedTextMessage.text`. Receipt events carry MessageIDs and delivery state. Groups, status broadcasts and history sync are ignored. Unread media requests human review. LID-only/unmapped senders are ignored instead of guessing a phone number; test provider JID resolution with the secondary number.

## Architecture and durable behaviour

```
Existing Zenith portal + existing Supabase
        ^ authenticated HTTPS polling/tools/heartbeat
        |
Docker host: agent + scheduler --private HTTP--> Evolution Go
             ^ private webhook                      |
             |                                 provider PostgreSQL
       temporary transport journal
```

The provider's two internal databases contain its instance, licence and WhatsApp session state, not Zenith's member database. `evolution_pgdata` and `evolution_data` survive restarts. `agent_inbox` holds an incoming transport journal until the portal confirms durable ingestion. It is not an alternative business database. The journal is bounded, deduplicated and backed up. If the portal is unreachable, the sender cannot claim jobs. Incoming events stay journalled; old conversational turns expire instead of receiving late automated replies. Losing the entire Docker host before an unflushed journal is backed up can still lose those transport events; do not describe local persistence as cross-host replication.

Idle workers poll in one bundled portal request every 30 seconds. Webhooks wake the worker immediately. Heartbeats are sent approximately every minute; the portal shows offline after five minutes. Changing settings/commands may take up to one poll. Lowering the interval increases portal hosting/database requests; retain account usage limits.

## Portal installation

1. Deploy the updated existing portal source, including `gym-access-system/whatsappRoutes.js`, `whatsappPolicy.js`, and the dashboard script.
2. Apply `supabase/migrations/20261202120427_whatsapp_agent_infrastructure.sql` after the existing management/enquiry/review migrations. This creates empty `wa_*` tables with RLS and service-only RPCs. It does not opt in existing members, import a marketing list, or queue an old backlog.
3. Run `supabase/tests/whatsapp_agent_smoke.sql` in an isolated/test database first. It rolls back fixtures and never calls a provider.
4. Set `WHATSAPP_AGENT_TOKEN` on the portal server/Vercel, at least 32 random characters, matching the Docker server's `ZENITH_AGENT_TOKEN`. Keep the existing Supabase URL/server secret and gym UUID on the **portal server only**. No Supabase service-role key goes into the agent image or browser.
5. Reload the portal. Admins/receptionists see **WhatsApp Management**; only admins see settings, QR/provider commands, knowledge approval and target assignment. Trainers have no access. Existing sales reports stay where they are.

## Local Docker setup

From this directory:

```bash
python3 scripts/prepare-env.py
# Edit .env locally. Copy only the integration token to the portal's server environment.
# For a portal on the Docker host, use http://host.docker.internal:3001 and ALLOW_LOCAL_HTTP=1.
# For production, use the HTTPS portal URL and ALLOW_LOCAL_HTTP=0.
docker compose config --quiet
bash scripts/deploy.sh
# Subsequent deployment:
docker compose up -d --build
```

On Windows, `py scripts/prepare-env.py` prepares the environment; run Compose in PowerShell. The shell scripts target Ubuntu/Linux. Docker Desktop supplies host.docker.internal; a Linux-only local portal may need an explicit host-gateway mapping, never a public plaintext portal URL.

Set AI_API_KEY and a Responses-API-capable AI_MODEL that is available in your provider account. The endpoint defaults to OpenAI's Responses API, with store=false and whitelisted function tools. No model name or paid plan is assumed. A compatible alternative must support the same response/tool protocol. Without configured AI or published information, conversations go to reception. No membership/payment verification tool is exposed; private account questions always go to a human.

## Small-host fallback

The preferred A1 configuration remains 2 OCPUs / 12 GB. If only the Always Free AMD Micro is available, its 1 GB RAM requires conservative settings and secondary-number load testing. The deployed fallback has 2 GB host swap and the optional memory/PostgreSQL limits shown in `.env.example`. Agent/provider/PostgreSQL memory caps are 192/384/192 MiB; provider database shared buffers are 32 MB with 30 connections. These settings affect only the provider databases on the Docker host, not the existing Supabase business database.

Compose leaves memory limits unrestricted when the optional variables are unset, preserving the larger-host configuration. Monitor actual memory, queue latency and disk usage before production approval. This fallback has not passed production-load acceptance testing.

## Licence, connection and QR

1. Ask Evolution Foundation for current activation terms/price. Do not purchase or accept paid terms without owner approval.
2. Initially open the provider manager through an SSH tunnel only:

```bash
ssh -L 8080:127.0.0.1:8080 ubuntu@SERVER_IP
```

Open http://localhost:8080/manager/login on your computer. Enter the provider URL and its global API key locally, complete the owner's licence process, then close the tunnel. Never publish port 8080 in an OCI ingress rule.
3. In the Zenith portal, add a **secondary test phone** to Agent Settings. Keep production approval off, add approved gym information, and save conservative limits.
4. Select Connect WhatsApp. The agent creates exactly one named instance if it is missing, then subscribes to MESSAGE/READ_RECEIPT/CONNECTION/SEND_MESSAGE. Refresh, select Display pairing QR, and scan using the secondary account's linked-device screen. Provider passkey challenges may require the upstream documented browser flow; do not claim QR alone handles every account.
5. Clear emergency stop only for the test allowlist and enable desired test features. Send a test message through the portal. Verify inbound replies, opt-out and takeover before connecting the real business number.
6. Production activation requires an admin's explicit approval in the existing portal **after** acceptance testing. This implementation leaves it false by default. Do not enable it merely to make a health check green.

## Pacing and sending policy

Defaults, persisted across restart:

- One claimed/sending outbound job at a time.
- Scheduled/manual/test outbound messages keep at least **15 seconds between sends**, including after completion.
- Scheduled/manual/test outbound messages keep at least **60 seconds per contact**.
- Replies in active conversations bypass both fixed gaps, retain the final eligibility check, caps and single-sender lease, and are claimed immediately after generation rather than waiting for the next poll. Webhooks trigger a worker cycle; fallback polling runs every 5 seconds.
- Conservative limits: 20 outbound attempts/hour, 100/day (IST).
- Scheduled proactive messages: 09:00-20:00 IST; manual requests/replies still obey gaps/caps.
- Max three automatic attempts, delayed exponential backoff only for an explicit rate-limit rejection. Network/5xx ambiguity is held as uncertain, not automatically resent.
- Known receipt events can reconcile an uncertain delivery; read state never downgrades to delivered.
- No proactive messaging without recorded consent. Never infer consent from a new enquiry.
- Opt-outs, refusal, human takeover, conversion, renewal, trial validity and expiry are checked again at dispatch. Paused/disabled messages remain bounded by expiry.
- Customer bursts are combined into one pending conversational turn. New inbound messages supersede queued older replies.
- Backlogs are drained gradually; expired messages are cancelled. There is no catch-up blast.

These defaults are operational throttles, **not a promise against WhatsApp restrictions**. Recipient permission, message relevance, platform policies and provider/account limitations still matter: https://business.whatsapp.com/policy.

## Everyday portal operation

**Agent Settings:** connection, last heartbeat, AI and scheduler flags, emergency stop, allowlist, limits, IST hours and AI token reservations. QR commands require an online server. Emergency stop is stored centrally and blocks new sends even if a container restarts. A message already accepted by the provider cannot be recalled by this stop switch.

**Conversations:** recent contacts/history, delivery evidence, explicit consent records, opt-out and receptionist takeover. Replies from the staff WhatsApp device also trigger takeover; agent message IDs prevent treating its own echo as a staff reply. Resuming takeover does not lift an opt-out. Opt-out reversal requires admin permission plus new consent evidence through the protected API.

**Callbacks:** customer-requested date/time is stored persistently and shown for reception. Prospect callbacks also update the existing enquiry's next date. Existing-member callbacks are not fabricated as new sales enquiries or automatically marked as a staff phone call; reception sees them in the WhatsApp callback queue and can update the appropriate member review.

**Trials:** admins approve future slots/capacity; the agent or receptionist books atomically against those slots. Staff can book, mark attendance, miss or cancel using the portal even while the agent host is offline. Booking alone does not claim that a reminder was scheduled. Schedule an approved trial-reminder message against the saved trial reference when desired; the dispatcher rechecks its status/start time.

**Reminders:** reception/admin can select a published message template with a due time and an expiry. Choose prospect, old-member or saved-trial workflow. Publish templates under message:followup, message:member_review or message:trial_reminder; supported placeholders are {{member_name}}, {{follow_up_date}} and {{trial_time}}. Template approval/version and expiry are checked again at dispatch. Existing members never become duplicate prospect enquiries. Converted/refused prospects, opted-out contacts and renewed members are excluded at send time. No existing overdue lead was automatically enrolled.

**Daily call targets:** admin assigns a date and target to active reception/admin staff; staff see their own targets. Attempts/connected indicators derive from saved enquiry Call Done and review Call/CNR entries, not a verified dialler. AI WhatsApp messages do not count as phone calls. Existing admin sales reports are retained.

**Approved information:** publish only owner-approved rates, hours, location, facilities, class schedules and policies. Give offers an expiry. No prices/offers are seeded or invented. Only approved, currently valid records reach the AI.

**Costs:** templates do not call AI. The model runs only for inbound conversation intelligence. Daily conservative token reservations prevent oversubscription; failed/unknown requests retain their reservation. The portal shows used/reserved tokens, not a guaranteed currency bill. Set hard account spending controls with the AI provider as well. Exhausted AI budget routes to reception while manual/template jobs can continue if otherwise eligible.

## Operations

```bash
docker compose ps
docker compose logs --tail 100 agent
docker compose logs --tail 100 evolution-go
docker compose restart agent
docker compose restart evolution-go
bash scripts/health-check.sh
```

For an update, review the source/image change, then run deploy.sh. The script preserves volumes and retains the previous agent image for rollback. If needed, tag the ID in .previous-agent-image back to zenith-whatsapp-agent:local and run `docker compose up -d --no-build agent`. Never run `down -v` as routine maintenance.

The app process health check does not prove that a licence, QR account or AI key works. The portal heartbeat separately reports provider/WhatsApp/configuration state. JSON logs rotate at 10 MB x 3 per service. Never export raw provider logs publicly; upstream may include private webhook URLs/message information.

## Backups and recovery

Create a protected passphrase file outside the backup directory; keep a secure copy independent of this server. Then:

```bash
BACKUP_PASSPHRASE_FILE=/protected/backup-passphrase bash scripts/backup.sh
# Copy the encrypted result to independent storage.
```

The backup pauses running agent/provider services, dumps both provider databases, archives session data, incoming journal and configuration, encrypts with GPG AES256, then restores the previously running services. Business data/central scheduled jobs remain in Supabase and need the existing Supabase backup policy separately.

On a fresh replacement host with the same source:

```bash
BACKUP_PASSPHRASE_FILE=/protected/backup-passphrase bash scripts/restore.sh /secure/backup.tar.gpg --confirm-restore
```

Restore refuses nonempty provider databases and differing existing configuration; it never automatically drops data. Validate licence/session and queue controls before resuming. If the WhatsApp session was lost, pair again through the portal. If the OCI VM was reclaimed, move the same Compose project and encrypted backup to another supported Linux host. No OCI-only software is required.

## Tests and activation checklist

```bash
npm test                         # standalone service mocks, no external sends
# From repository root:
npm test                         # existing portal + agent tests
```

Also run the SQL smoke test against the actual base schema in an isolated PostgreSQL database. Local tests exercise authentication, role isolation, deduplication, tool failures, queue gates, gaps, opt-out, callback/trial writes, capacity, crash ambiguity, receipt ordering, AI budgeting and durable transport replay. They do not establish a successful real QR pairing or WhatsApp delivery.

Before any live outreach, verify on the secondary number: activation/QR; incoming English/Marathi/Hindi; approved answers; member/prospect distinction; no duplicate enquiry; saved callback; unavailable/full trial; scheduled trial reminder; explicit refusal; STOP with AI disabled; takeover/resume; conversion and renewal cancellation; provider/portal downtime; restart and session/journal persistence; uncertain delivery handling; budget exhaustion; heartbeat/offline status; and unchanged portal workflows while Docker is stopped.

Record the results and obtain owner production approval. Supply credentials only on their respective servers. No cloud server or working primary-number connection is claimed by this repository.

## Automated follow-ups

The separate once-per-minute planner runs when the host and central scheduler switches are enabled. It does not block conversational replies. Receptionist enquiry follow-up dates are treated as trial dates, without inventing a trial time. Reminders are queued at 9 AM on the previous day and 6 AM on the trial date. When activating late, today receives a catch-up reminder; yesterday receives an attendance/rescheduling check rather than a false upcoming-trial confirmation. Sunday trials are excluded. Reception-booked prospects require recorded WhatsApp consent. WhatsApp trial reservations authorise transactional booking reminders without being treated as marketing opt-in.

ZENITH2027 is restricted to eligible expired-member Review Members follow-ups due today or yesterday. It gives Rs. 500 off gym memberships of 3 months or longer, shown at reception. Each recipient has a 72-hour window from the delivery receipt when available; when a receipt is unavailable, the sent timestamp is the conservative fallback and reception must check the received message. No discount or renewal is automatically posted to the financial ledger. YES records rejoining interest, alerts reception and Team Zenith, and then hands over the conversation.

Scheduled jobs have stable dedupe keys and revalidate dates, conversions, renewals, consent, refusals, opt-outs and human takeover immediately before dispatch. A rescheduled or cancelled case is not sent with its old date. Cohort consent attestations record the owner's actual confirmation and source; no customer quote is fabricated.

## Next-day trial follow-up and rescheduling

Every trial has a next-day 9 AM IST check-in, in addition to the previous-day 9 AM and trial-day 6 AM reminders. The check-in invites membership enrolment and offers to reschedule a missed trial. JOIN opens membership selection; VISITED records customer-reported feedback without claiming verified attendance; RESCHEDULE reuses the known name and offers new trial dates. Ambiguous YES/NO replies ask which action the customer wants.

A saved reschedule updates the same enquiry's next_follow_up_date and follow_up_date, supersedes prior WhatsApp trial bookings, cancels outdated pending reminders and staff alerts, and sends the revised date to Team Zenith. The existing prospect remains on the selected day's Workspace follow-up list. All changes are phone- and gym-scoped, and callback/payment/complaint pauses remain enforced.

Customer messages omit the STOP footer at the owner's request. Explicit stop requests are still honoured by ingestion. Daily planning follows saved dates; it does not send the same member a marketing message every day. The owner-approved offer batch targets Review Members whose memberships expired in June, July or August 2026. Each valid consenting phone receives one offer, with existing send caps retained and validity starting on delivery.
