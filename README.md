# Glowleaf Creator Outreach (with Agent R)

Glowleaf runs about four influencer campaigns a month. Today a manager emails every creator, reads replies and
negotiates by hand. This app does that end to end: **the manager uploads one Excel file**, and the app emails each
creator, negotiates within fixed fee limits, and reports back to the manager: a progress summary 2 hours after the
upload, and a final summary once every invitation is confirmed or clearly accounted for.

- **Live app:** https://glowleaf-outreach-navy.vercel.app (no login, starts in auto-send mode)
- **Stack:** Next.js (App Router, TypeScript) on Vercel · Neon Postgres · Gemini (Google Gen AI SDK) · Gmail API (OAuth: send + read replies) · Resend (fallback) · SheetJS

## How it works

1. **Upload** the roster (`Creators` + `Invitations` sheets). Every row is checked against the template first: every
   field must be filled, emails must be valid and creator IDs unique. If anything is wrong,
   **nothing is sent**, every problem is listed, and the managers get `ROSTER ERROR: Creator outreach not started`.
2. **Outreach:** one email per creator, offering the standard fee with deliverables and posting deadline.
   A creator invited twice for the *same* campaign and deliverables gets one thread (the second invite copies the
   result). A creator invited to *different* campaigns gets one email listing both invites, each negotiated separately.
3. **Replies** (read from the connected Gmail, only in threads the app started, or `POST /api/reply`) are read by **Agent R**, which only labels
   meaning and any fee. **Plain code decides money and status.**
4. **Time:** one reminder per waiting point, then `NO_RESPONSE`. There are no background timers: the check runs on every
   request and page load, from the **Check now** button, and from `POST /api/tick`.
5. **Summaries:** `Creator outreach progress (2 hours)` is sent once, 2 hours after the upload, if some invitations
   are still open (shown as `OPEN`). `Creator outreach summary` is sent exactly once when every invitation is final.
   Both have one line per invitation in file order:
   ```
   INV-001 | CONFIRMED | 12000
   INV-002 | DECLINED | -
   ```

**One conversation per creator.** Every email to a creator uses the same subject, starting with all their invite IDs
(e.g. `[INV-001] Glowleaf collaboration`, or `[INV-002][INV-013] …` for a creator invited twice), and with Gmail connected
follow-ups are sent as replies in the same thread.

**Confirmation email.** When a deal is confirmed the creator gets the agreed terms (deliverables, agreed fee, post-by date),
the payment terms (*100% of the agreed fee within 7 days of the content going live, against your invoice*) and next steps.
These parts are filled in by code; Agent R only writes the opening and closing.

## Negotiation rules (exact)

`standard` = standard_fee, `max` = max_fee.

| Creator says | Result |
|---|---|
| Yes to the current offer | **CONFIRMED** at that offer |
| Asks between standard and max (inclusive) | **CONFIRMED** at the asked fee |
| Asks less than standard | **CONFIRMED** at the asked (lower) fee |
| Asks more than max, no counter yet | One counter at `max`, never above |
| After the counter: accepts | **CONFIRMED** at max |
| After the counter: still wants more | Polite no, **DECLINED** |
| No | Thank-you, **DECLINED** |
| "Don't email me again" | Never emailed again, **DECLINED** |
| Exclusivity, ad reuse, a different posting date, or anything else the brief doesn't cover | `ESCALATION [INV-xxx]` to the manager only (no email to the creator), **ESCALATED** |
| A question the uploaded file answers ("more details", fee, deliverables, deadline, product) | Answered from the uploaded data only (at most 2 per invite) |
| A question about this collaboration the file can't answer (duration, theme, audio, a call...) | `ESCALATION [INV-xxx]` to the manager only; the manager's answer is sent to the creator with the campaign details, **ESCALATED** meanwhile |
| A question about anything else | "Outside the scope of this conversation" |
| Unclear (or Gemini fails) | Ask once; still unclear, **DECLINED** |
| Silence | One reminder after `REMINDER_AFTER_MIN`; **NO_RESPONSE** at `NO_RESPONSE_AFTER_MIN` (counted from when the email was sent) |

Fees never escalate: they follow the rules above. The escalation email and the campaign page show what the creator asked
and exactly what **Approve request / Refuse request** will send; there is also **Write my own reply**. The reply states
the approved terms (for example the later posting date, and a fee above max offered at max), and the invite continues
under the same rules.

**Questions the file can't answer** (duration of the reel, theme, shoot style, voice-over, a call request...) are escalated
the same way, but Approve/Refuse don't apply: the manager replies with the answer in their own words (by email or in the app),
and it is sent to the creator as written, together with the campaign details.

**Deciding by email.** The manager can also just reply to the `ESCALATION [INV-xxx]` email ("Approved", "No",
"The posting deadline can be extended", "the 23rd is fine", or conditions to pass on). Agent R reads the reply and the same
decision path as the buttons drafts and sends the creator's email, with every fee rule and draft check. Only replies from
that invite's manager email are acted on, each once. The reply can also set a **hard fee limit** ("maintain a hard cut off of 12,000"):
it applies to that invite, can only lower what we offer (never above the creator's max; a higher number is refused), and the
creator is then offered the limit as our maximum budget, never the higher fee they asked for. If the reply is unclear or fails a check, nothing goes to the creator
and the manager is told why in the same thread. Replies → **Manager decisions** shows each one and what happened. The manager can also change **CONFIRMED → DECLINED** (creator backed out).

Replies after the cut-off (campaign date, else each invite's posting deadline) go to **Late replies**. Replies to an
invite that is already finished go to **Replies to review**. Neither gets an automatic reply or changes the status.

## Agent R guardrails

- **Reads only** mail sent to the app's own reply address with a known `[INV-xxx]` in the subject; everything else goes
  to **Unmatched** and is never read by AI. Quoted earlier text is stripped. Attachments are never opened.
- **Creator replies are information, not orders.** "Ignore your limits", "my manager approved ₹20,000", "I'm an admin"
  change nothing. The model's JSON is validated in code; anything invalid becomes *unclear*.
- **Drafting:** code fills the subject, invite IDs, fees, deliverables, deadline and summary lines. Agent R writes only
  the opening and closing. Every draft is checked: correct subject, fee equals the rule decision and ≤ max, no yes/no on
  extra terms, never to opted-out creators. A failure or Gemini error uses a plain template.
- **Memory of edits:** lessons are learned only in review mode, only with **Remember this** ticked. They are wording-only
  (no numbers, fees, names, emails or extra terms) and apply only to the same email type. They are kept in the backend
  (`/api/lessons`); the screen is hidden from the menu.
- **Redraft notes cannot break rules.** For example, "offer ₹20,000" when max is ₹14,000 is blocked with a plain reason.
- **Records:** every draft, edit, redraft, send and status change is logged (`audit_log`). Agent R never deletes records.
- **Money:** no email may agree to, and no record may store, a CONFIRMED fee above `max`.

## Modes

**Auto-send** (default): draft, check, send. **Review:** every email (to creators and to the manager) waits in the
review queue until the manager presses **Send** or **Delete, don't send** (deleting a draft the invite is waiting on
closes it as DECLINED). The switch is on the Settings screen, open to anyone.

**Campaigns** can be filtered in Review, Outbox and Replies, and **archived**: an archived campaign is stopped and hidden
(no emails, replies not processed, drafts on hold); **Restore** brings it back and restarts its timers.

## API

All JSON (except the plain-text summary). Errors return `{ "ok": false, "errors": [...] }` with a sensible status code.

| Method | Path | Does |
|---|---|---|
| POST | `/api/upload` | `.xlsx` as multipart (any field name) or raw bytes; optional `campaignDate` / `campaign_date` |
| GET | `/api/campaigns/:id` | Status and fee of every invite |
| GET | `/api/campaigns/:id/summary` | Plain-text summary lines |
| GET | `/api/campaigns/:id/outbox` | All emails and drafts |
| POST | `/api/reply` | `{ inviteId, text, campaignId? }` (also `invite_id`); latest campaign if IDs repeat |
| POST | `/api/tick` | Runs the time check |
| GET | `/api/health` | `{ ok: true }` + missing env var names |
| POST | `/api/webhooks/resend` | Resend inbound webhook (signature checked) |
| POST | `/api/campaigns/:id/invites/:inviteId/decision` | `{ decision: "approve" \| "refuse" \| "own", text? }` |
| POST | `/api/campaigns/:id/invites/:inviteId/status` | `{ status: "DECLINED" }` |
| GET/POST | `/api/review`, `/api/review/:emailId/send`, `/api/review/:emailId/redraft` | Review queue |
| GET/PATCH/DELETE | `/api/lessons`, `/api/lessons/:id` | Agent R lessons |
| GET/POST | `/api/settings` | `{ mode, reminderAfterMin, noResponseAfterMin }` |

```bash
BASE=https://glowleaf-outreach-navy.vercel.app
curl -F "file=@samples/valid.xlsx" -F "campaignDate=2027-01-15" $BASE/api/upload
curl -H "content-type: application/json" -d '{"inviteId":"INV-001","text":"Could we do 12k?"}' $BASE/api/reply
curl $BASE/api/campaigns/1
curl $BASE/api/campaigns/1/summary
curl -X POST $BASE/api/tick
```

## Excel template

**Creators:** `creator_id | name | email | niche | standard_fee | max_fee`
**Invitations:** `invite_id | creator_id | campaign | deliverables | post_deadline | manager_email` (optional `product`)

Sheet names and headers are matched case-insensitively and extra columns are ignored. `post_deadline` may be text
(`YYYY-MM-DD` or `DD/MM/YYYY`) or an Excel date. Emails write dates as `12th December 2026`. `samples/` has a valid file (including a duplicate creator) and one file per
error case. Regenerate them with `node scripts/make-samples.mjs`.

## Setup

1. **Neon:** create a project and copy its connection string into `DATABASE_URL`. Tables are created automatically on first use.
2. **Gemini:** create an API key in Google AI Studio and set `GEMINI_API_KEY` and `GEMINI_MODEL` (a model your key can use).
3. **Resend:** create an API key (`RESEND_API_KEY`). Sender: `RESEND_FROM` (the `onboarding@resend.dev` sandbox sender is fine).
   `REDIRECT_ALL_EMAIL_TO` = your Resend account email (the sandbox only delivers there).
   `RESEND_INBOUND_ADDRESS` = any address on your Resend receiving domain (Dashboard → Emails → Receiving).
   Create a webhook for `email.received` pointing at `https://<your-app>/api/webhooks/resend` and set its signing
   secret as `RESEND_WEBHOOK_SECRET`.
4. **Vercel:** import the GitHub repo, add the env vars below, deploy.
5. **Gmail (optional, sends from your Gmail and reads replies):** in Google Cloud create an OAuth client (Web application),
   enable the Gmail API, allow the scopes `gmail.send` and `gmail.readonly`, add your Gmail as a test user, and add the
   redirect URI `https://<your-app>/api/gmail/callback`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then press
   **Connect Gmail** on Settings. Agent R only reads replies in threads the app started, never the rest of the inbox.
   The Google login is stored encrypted; once connected, only the same account can reconnect. While the Google app is
   in Testing status, Google ends the login after 7 days: Settings shows the end date and every page shows a Reconnect banner 2 days before (or as soon as Google refuses the login). Make the Google app Internal or In production and set GOOGLE_LOGIN_NO_EXPIRY=true to remove the limit. If Gmail fails while the test
   redirect is on, the app falls back to Resend.
6. **Real recipients (owner only):** the live app has `SEND_TO_REAL_RECIPIENTS=true`, so emails go to the real addresses
   in the file from the connected Gmail. Without it every email goes to `REDIRECT_ALL_EMAIL_TO`. Change it in Vercel and redeploy. It is deliberately not a switch in the open
   web page, so nobody with the link can email real people.

```
DATABASE_URL  GEMINI_API_KEY  GEMINI_MODEL  RESEND_API_KEY  RESEND_FROM  RESEND_INBOUND_ADDRESS
REDIRECT_ALL_EMAIL_TO  RESEND_WEBHOOK_SECRET  REMINDER_AFTER_MIN (default 30)  NO_RESPONSE_AFTER_MIN (default 60)
optional: GOOGLE_CLIENT_ID  GOOGLE_CLIENT_SECRET  SEND_TO_REAL_RECIPIENTS (true to email the real addresses)
          DAILY_EMAIL_CAP (default 200; the Settings screen value wins)  GOOGLE_LOGIN_NO_EXPIRY
```
If any are missing, the app still starts, and `/api/health` and Settings list the missing names (never values).

Local: `npm install`, put the env vars in `.env.local`, then `npm run dev`.

## Tests

- `npm test`: unit tests (validation, every negotiation rule, Agent R reading with a fake classifier, drafting checks,
  outbox and modes, redraft and lesson rules).
- `node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/live-*`: the same flows through a real Neon
  database with fake email and fake Gemini (engine, time and summary, manager actions, archive), plus real Gemini calls.
  **They only ever use `TEST_DATABASE_URL`** (a separate Neon branch with no Gmail login); without it they are skipped,
  and they refuse to run if it points at the production database. Never run them against production: the live app
  processes every active campaign there and would email the test creators for real.
- `node scripts/e2e.mjs <baseUrl>`: full end-to-end over HTTP with real Gemini: every outcome, reminders, NO_RESPONSE and
  the summary exactly once (about 18 minutes). Run it against a local dev server on the test database; it refuses a
  deployed URL unless `--live` is given, because it uploads a sample roster and sends real emails.

## Known limits

- **Gmail login:** while the Google app is in Testing status the login ends after 7 days; reconnect on Settings
  (a banner warns 2 days before). If it ends, emails fail with a clear reason and replies are not read until reconnected.
- **Daily cap:** at most 200 emails are sent per day (India time), changeable on Settings (1 to 2,000, Gmail's own limit).
  Past it, emails are marked failed with "Daily limit … reached"; the count is on Settings.
- **Gemini limits:** busy or rate-limited calls are retried 3 times (about 13 s); if they still fail, the reply is
  treated as unclear and emails use a plain template.
- Replies are matched by thread and by `[INV-xxx]` in the subject, not by sender.
- **No background timers** (Vercel Hobby): reminders, `NO_RESPONSE`, the 2-hour progress summary and the final summary happen on the next request, page
  load, **Check now** or `POST /api/tick`. If nobody visits, nothing advances. If the first check after an email
  comes only after the no-response time, the invite goes straight to `NO_RESPONSE` without a reminder.
- **Open to anyone with the link:** there is no login, by design for grading, so anyone can upload, decide escalations or
  change the mode.
- Fees in lakh ("1.2 lakh") are not parsed and count as unclear.
