# Household Laundry/Appliance Timer — plan & checklist

Status: ACTIVE (verification phase) · Updated: 2026-12-17 · Signed: brandy-elara
Director: Elara · Coder lane: Piper (Codex on Aura) · Owner / final authority: Brandy

## Vision
Household app showing who started each timer, when it finished, and who emptied
the appliance; printed QR codes start timers; start/finish alerts by email and
push, plus a text when a cycle finishes.

## Evidence so far
- [x] All 33 app files + standard AGENTS.md rules in this repo (34 files, commit e8449e4, 2026-12-15)
- [x] Email + push finish alerts arrived for the 2026-12-16 12:36–1:36 a.m. CT dryer cycle (Proven)
- [ ] Google background (minute) check — Wired but unverified: no recent check seen as of 2026-12-15
- [ ] SMSGate completion text — Wired but unverified: delivery not yet evidenced
- [ ] Codex "Control other devices from this browser" authorization — left for Brandy to approve whenever she sees it (not a nag item)

## Checklist — next steps in order
1. [ ] Piper: add/confirm a read-only heartbeat evidence path for the Google minute check (last-check timestamp visible in Notifications panel; no secrets in repo) + test
2. [ ] Piper: SMSGate completion-text delivery evidence (provider acceptance vs handset delivery distinguished in logs/UI copy) + test with mocks
3. [ ] Elara: after Brandy approves Codex device authorization, reconnect Aura, reopen "Update Appliance Timer", send keep-going for Google check + completion text
4. [ ] Verify one full closed-browser cycle end-to-end: QR start → finish → email + push + text, with timestamps logged here
5. [ ] Update README/DEPLOYMENT with proven vs unverified status after step 4

## Rules
- Never commit household codes, contact details, gateway credentials, or signing keys.
- Evidence statuses: Proven / Wired but unverified / Stubbed / Blocked / Failed gate — never upgrade without evidence.
- No ordering/charging/cancelling; payment talk + hard ready-to-order first.

## Log
- 2026-12-17 (brandy-elara): Checklist created — repo had README/DEPLOYMENT/AGENTS but no plan/checklist tracking the two unverified items. No code changed.
