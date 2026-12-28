# Direct QR label sheet and deployment

The new direct-link build is prepared for the public Laundry Timer site. Print the provided QR sheet on ordinary paper or on printable label stock; cut each square and place it over the corresponding Setyl QR. The PT-N10 prints text but does not print QR codes or barcodes.

## Configure this public source copy

This snapshot uses sample member names, a placeholder Site project ID and the example origin `https://laundry-timer.example`. Set your own project ID in `.openai/hosting.json`, and replace the example origin in `scripts/minute-check.gs` and `worker/push.js` before deploying. Configure real household details and service credentials through the deployment secrets, not the repository.

## Direct link map

- Cold Wash — `/#/start/washer-cold` — 37 min
- Warm Wash — `/#/start/washer-warm` — 41 min
- Hot Wash — `/#/start/washer-hot` — 57 min
- Dryer — `/#/start/dryer` — 60 min
- Dishwasher — `/#/start/dishwasher` — 115 min
- Freezer Drink — `/#/start/drink` — 15 min

The QR image links open Laundry Timer and start the appropriate timer automatically. The new links are direct; the Setyl asset codes themselves cannot be redirected from the ordinary phone camera to this site.

## Hosting

Retain the public project, origin and hash links. This is a dependency-free Worker ESM build. Edit public/ and worker/, then run node scripts/build.mjs, node scripts/validate-artifact.mjs and node tests/check.mjs with Node 24. The preview uses a fresh SQLite database and temporary signing key. Package through the Sites source helper with the existing D1 binding DB and append-only migrations in drizzle/.

PUSH_JWK holds a server-only P-256 private JWK in the Sites secret store. Changing it requires resubscribing phones. CLOCK_PROJECT holds the base64url SHA-256 digest of the string “Appliance Timer/” followed by the private Apps Script project ID. The script creates its own random key in Script Properties. The first authorized clock call pins a digest of that key in D1. Keep both projects and their keys private.

The standalone Google Apps Script is mirrored in scripts/minute-check.gs. Run installClock once in that project after deployment and approve the script’s external requests and scheduling permissions. Re-running it preserves the existing timer trigger. It calls the Site every minute, even if all browsers are closed. Check the live Notifications panel for a recent heartbeat. To pause, remove the checkTimers trigger from the Apps Script Triggers page.

The server stores device-scoped subscriptions and jobs. Cancelling or extending a timer updates the schedule for that browser. Turn off push alerts to remove the subscription and its jobs. Unused push registrations expire after 90 days. The service worker caches only app assets and a bounded receipt history. Active timers and member selections retain the existing local storage keys.

## Household configuration

The public URL and QR labels carry no household access. An invitation is a private, reusable 128-bit random code passed in the URL fragment, consumed by the browser before any timer action. HOUSEHOLD_ACCESS maps verified names to SHA-256 base64url digests of the normalized codes. Replace a member’s digest and redeploy to revoke that invitation and its existing sessions. Sessions require both a random device key and a session key. Only joined timers are written to household_cycles, along with the verified starter and the member who emptied or cancelled the timer. History remains until removed by the owner. A phone that has never joined can only view its local timers.

Keep HOUSEHOLD_PHONES as a secret array of approved E.164 numbers. Keep HOUSEHOLD_MAILBOXES as a secret object mapping each verified member name (the same names used as HOUSEHOLD_ACCESS keys) to that member's approved Gmail address, for example `{"Owner":"owner@example.test","MemberTwo":"member@example.test"}` with real addresses only in the deployment secret store, never in this repository. The first mapped recipient is the To address and the rest are blind copied. A legacy HOUSEHOLD_MAILBOXES array still works, but because its addresses are not mapped to members, every address receives every timer email and per-member email preferences cannot filter it; convert it to the object form to enable preferences.

Each member chooses their own timer email preference in My household: everyone's timers, only timers they set, selected people's timers, or no timer emails. Choices are stored per member in household_email_preferences (migration 0002). A member who has not chosen uses HOUSEHOLD_EMAIL_DEFAULTS if configured — a secret object mapping member names to `none`, `own`, `everyone`, or `{"mode":"selected","sources":["Owner"]}` — and otherwise receives everyone's timer emails, preserving the previous behavior. Set a member's deployment default to `own` before deploy if they should only be emailed about timers they set themselves; the owner needs no entry because the fallback already sends the owner everyone's timer emails. Email preferences do not affect push alerts or completion texts. Update the private Apps Script project from scripts/minute-check.gs when deploying: it now sends to however many recipients a notice carries instead of requiring exactly four. The private Apps Script check requires permission to send email. Google quotas, network and clock availability affect delivery. Delivery records are keyed by cycle, event and target to handle repeated checks. Only a finish can go through SMSGate. The owner’s setup verifies one sending device with the public cloud service. Credentials are encrypted in D1 using SMSGATE_STORAGE_KEY, a separate random 256-bit base64url secret. Changing it requires reconnecting the Android. SMSGate processes message text and recipient numbers over HTTPS. A successful provider response confirms acceptance, not delivery to a handset.

The authenticated dashboard reads all open cycles independently of history pagination. The database checks appliance availability in the same statement that saves a start. Only the source device can extend or cancel. After the deadline any household member can clear the timer. Any foreground household dashboard may signal a deadline, which the server checks against its own clock before dispatch. The Google trigger runs the same delivery checks independently of the phones.

Run tests/check.mjs after building. Local fixtures create isolated fake users with a different temporary database and mock all external messaging. For a manual two-browser check, run node scripts/preview.mjs --household and open /two-phones on the preview origin. Public assets must never include actual codes, contact details, gateway credentials or signing keys.

The browser needs an internet connection to register and update alerts. Browser permissions, power settings, connectivity and Google trigger delays can affect delivery. Check the physical labels, iOS pairing and real notification delivery on each household phone.
