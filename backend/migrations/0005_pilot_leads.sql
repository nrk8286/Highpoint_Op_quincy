-- Durable, consent-aware sales leads from the public HighPoints pilot form.

CREATE TABLE IF NOT EXISTS hp_pilot_leads (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  name TEXT NOT NULL,
  work_email TEXT NOT NULL,
  organization TEXT NOT NULL,
  role TEXT,
  facility_count TEXT NOT NULL,
  primary_challenge TEXT NOT NULL,
  timeline TEXT NOT NULL,
  contact_consent INTEGER NOT NULL DEFAULT 0 CHECK (contact_consent IN (0, 1)),
  source_page TEXT NOT NULL DEFAULT '/pricing',
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  owner_notification_status TEXT NOT NULL DEFAULT 'pending' CHECK (owner_notification_status IN ('pending', 'sent', 'failed', 'not_configured'))
);

CREATE INDEX IF NOT EXISTS idx_hp_pilot_leads_status_created
  ON hp_pilot_leads(status, created_at);

CREATE INDEX IF NOT EXISTS idx_hp_pilot_leads_email_created
  ON hp_pilot_leads(work_email, created_at);
