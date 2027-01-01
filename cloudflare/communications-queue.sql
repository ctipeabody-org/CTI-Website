-- Additive installation on canonical CTI V2. No existing delivery rows changed.
CREATE TABLE IF NOT EXISTS comm_email_campaigns(
 campaign_key TEXT PRIMARY KEY,
 category TEXT NOT NULL,
 subject TEXT NOT NULL,
 review_fingerprint TEXT NOT NULL,
 payload_json TEXT NOT NULL,
 recipient_count INTEGER NOT NULL CHECK(recipient_count BETWEEN 1 AND 500),
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','paused','complete','cancelled')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS comm_email_campaigns_queue ON comm_email_campaigns(status,created_at,campaign_key);
-- An optional release timestamp is stored with the immutable D1 campaign.
CREATE TABLE IF NOT EXISTS comm_email_schedule(
 campaign_key TEXT PRIMARY KEY REFERENCES comm_email_campaigns(campaign_key) ON DELETE RESTRICT,
 release_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS comm_email_schedule_release ON comm_email_schedule(release_at,campaign_key);
CREATE TABLE IF NOT EXISTS comm_email_attachment_chunks(
 campaign_key TEXT NOT NULL REFERENCES comm_email_campaigns(campaign_key) ON DELETE RESTRICT,
 attachment_index INTEGER NOT NULL CHECK(attachment_index>=0),
 chunk_index INTEGER NOT NULL CHECK(chunk_index>=0),
 content TEXT NOT NULL,
 PRIMARY KEY(campaign_key,attachment_index,chunk_index)
);
CREATE TABLE IF NOT EXISTS comm_provider_outcomes(
 delivery_id TEXT PRIMARY KEY REFERENCES comm_delivery_history(delivery_id) ON DELETE RESTRICT,
 provider_id TEXT NOT NULL,
 last_event TEXT NOT NULL CHECK(last_event IN ('sent','delivered','delivery_delayed','bounced','complained','failed','opened','clicked','scheduled','canceled')),
 checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS comm_delivery_campaign_status ON comm_delivery_history(occurrence_key,status,delivery_id);
