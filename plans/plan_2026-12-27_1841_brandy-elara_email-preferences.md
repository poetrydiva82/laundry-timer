# Email preferences plan

- Status: COMPLETE (local branch only; not pushed/deployed)
- Baseline: e8449e4 on main, clean; branch brandy-elara/email-preferences
- Goal: per-member household timer email preferences (none / own only / selected members / everyone). Owner defaults to everyone's timers. A member whose deployment default is own-only gets email only for timers they set. Push and completion texts unchanged.
- Acceptance:
  - Authenticated member can view/change own email preference in My household; selected mode offers member checkboxes.
  - Mail dispatch filters mapped mailboxes by each recipient member's preference for the cycle starter.
  - No saved preference: deployment default if configured, otherwise everyone (preserves existing behavior; owner everyone satisfies all-mail requirement).
  - Legacy HOUSEHOLD_MAILBOXES array keeps working unfiltered (addresses unmapped) until converted to member-to-address object secret; documented.
  - Apps Script sends to 1..n recipients, quota checked against actual count.
  - Regression tests cover defaults, own-only, none, selected, invalid input, push/text unchanged.
- Owned paths: worker/household.js, public/history.js, public/app.css, scripts/minute-check.gs, drizzle/0002_email_preferences.sql, tests/household-test.mjs, README.md, DEPLOYMENT.md, this plan.
- Exclusions: no push/SMS changes, no real names/addresses in repo, no push/PR/deploy/secret changes.
- Risks: mailbox mapping must be configured as object secret at deploy; Apps Script mirror must be updated in private project; migration 0002 must run with deploy.
- Verification: node scripts/build.mjs, node scripts/validate-artifact.mjs, node tests/check.mjs; local preview interaction check if feasible.

- Evidence: node scripts/build.mjs, validate-artifact.mjs, tests/check.mjs all PASS Dec 27, 2026 (incl. new email-preference regression line); syntax checks PASS; local preview API join/preferences/list flow verified. No browser available in this environment, so no screenshot visual check.
- Remaining to go live: review/push/PR, deploy with migration 0002, convert HOUSEHOLD_MAILBOXES secret to member-to-address object, set HOUSEHOLD_EMAIL_DEFAULTS own-only entry for the member who asked, update private Apps Script from scripts/minute-check.gs, test one timer per starter.
