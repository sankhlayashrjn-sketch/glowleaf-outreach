import { neon } from "@neondatabase/serverless";

// One statement per entry; all idempotent. Timestamps are timestamptz.
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value text NOT NULL)`,
  `INSERT INTO settings (key, value) VALUES ('mode','auto') ON CONFLICT DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS campaigns (
     id serial PRIMARY KEY, campaign_date date, created_at timestamptz NOT NULL DEFAULT now(),
     summary_sent boolean NOT NULL DEFAULT false)`,
  `CREATE TABLE IF NOT EXISTS creators (
     id serial PRIMARY KEY, campaign_id int NOT NULL REFERENCES campaigns(id),
     creator_id text NOT NULL, name text, email text, niche text,
     standard_fee numeric NOT NULL, max_fee numeric NOT NULL, opted_out boolean NOT NULL DEFAULT false)`,
  `CREATE TABLE IF NOT EXISTS invites (
     id serial PRIMARY KEY, campaign_id int NOT NULL REFERENCES campaigns(id),
     invite_id text NOT NULL, creator_id text NOT NULL, campaign_name text, product text,
     deliverables text, post_deadline date, manager_email text, position int NOT NULL,
     copy_of text,                       -- invite_id this one copies (true duplicate)
     status text NOT NULL DEFAULT 'OPEN', -- OPEN | CONFIRMED | DECLINED | NO_RESPONSE | ESCALATED
     fee numeric, current_offer numeric,
     counter_sent boolean NOT NULL DEFAULT false, clarify_sent boolean NOT NULL DEFAULT false,
     reminder_sent boolean NOT NULL DEFAULT false,
     waiting_since timestamptz,           -- when the email at this waiting point was SENT
     waiting_kind text,                   -- invite | counter | clarify
     UNIQUE (campaign_id, invite_id))`,
  `CREATE TABLE IF NOT EXISTS emails (
     id serial PRIMARY KEY, campaign_id int, invite_id text, kind text, mode text,
     intended_to text, actual_to text, subject text, body text,
     state text NOT NULL DEFAULT 'sent',  -- pending_review | sent | failed
     send_result text, created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz)`,
  `CREATE TABLE IF NOT EXISTS replies (
     id serial PRIMARY KEY, campaign_id int, invite_id text, list text, -- processed | late | review | unmatched
     body text, note text, received_at timestamptz, dedupe_key text UNIQUE,
     created_at timestamptz NOT NULL DEFAULT now())`,
  `ALTER TABLE invites ADD COLUMN IF NOT EXISTS approved_note text`, // extra request the manager approved
  `ALTER TABLE invites ADD COLUMN IF NOT EXISTS questions_answered int NOT NULL DEFAULT 0`, // replies sent to creator questions
  `ALTER TABLE emails ADD COLUMN IF NOT EXISTS gmail_thread_id text`,
  `ALTER TABLE emails ADD COLUMN IF NOT EXISTS gmail_message_id text`,
  `ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS archived_at timestamptz`, // archived = stopped and hidden
  `ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS progress_sent boolean NOT NULL DEFAULT false`, // 2-hour progress summary sent
  `ALTER TABLE invites ADD COLUMN IF NOT EXISTS escalation_kind text`,        // 'question': the creator asked something the file can't answer
  `ALTER TABLE invites ADD COLUMN IF NOT EXISTS fee_cap numeric`,             // manager's hard cap for this invite (can only lower the max)
  `ALTER TABLE invites ADD COLUMN IF NOT EXISTS requested_fee numeric`,      // escalation: fee the creator asked for
  `ALTER TABLE invites ADD COLUMN IF NOT EXISTS requested_post_date date`,   // escalation: posting date the creator asked for
  `ALTER TABLE emails ADD COLUMN IF NOT EXISTS draft_input jsonb`,  // what the draft was built from (for redraft)
  `CREATE TABLE IF NOT EXISTS lessons (
     id serial PRIMARY KEY, email_type text, before_text text, after_text text, lesson text,
     editor text, active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS audit_log (
     id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), actor text, action text,
     invite_id text, detail text)`,
];

let ready: Promise<void> | null = null;

export function sql() {
  return neon(process.env.DATABASE_URL!);
}

export function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      const db = sql();
      for (const s of STATEMENTS) await db.query(s);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
