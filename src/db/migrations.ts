export interface Migration {
  id: string;
  sql: string;
}

const initialSchema = [
  "CREATE TYPE submission_status AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHING', 'PUBLISHED', 'PUBLISH_FAILED', 'CANCELLED', 'EXPIRED');",
  "CREATE TYPE outbox_status AS ENUM ('PENDING', 'PROCESSING', 'RETRY', 'COMPLETED', 'DEAD');",
  "CREATE TABLE submissions (id UUID PRIMARY KEY, reference TEXT NOT NULL UNIQUE, guild_id TEXT NOT NULL, author_id TEXT NOT NULL, author_tag TEXT NOT NULL, title TEXT, status submission_status NOT NULL DEFAULT 'DRAFT', draft_stage TEXT NOT NULL DEFAULT 'TITLE' CHECK (draft_stage IN ('TITLE', 'CONTENT', 'COMPLETE')), review_version INTEGER NOT NULL DEFAULT 1 CHECK (review_version > 0), moderation_message_id TEXT UNIQUE, public_message_id TEXT UNIQUE, reviewed_by TEXT, reviewed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());",
  "CREATE INDEX submissions_author_open_idx ON submissions (author_id, created_at DESC) WHERE status = 'DRAFT';",
  "CREATE UNIQUE INDEX submissions_one_open_draft_per_author_idx ON submissions (author_id) WHERE status = 'DRAFT';",
  "CREATE INDEX submissions_status_created_idx ON submissions (status, created_at DESC);",
  "CREATE TABLE submission_parts (id UUID PRIMARY KEY, submission_id UUID NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, discord_message_id TEXT NOT NULL UNIQUE, content TEXT NOT NULL DEFAULT '', ordinal INTEGER NOT NULL CHECK (ordinal > 0), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (submission_id, ordinal));",
  "CREATE TABLE attachments (id UUID PRIMARY KEY, submission_id UUID NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, source_message_id TEXT NOT NULL, original_name TEXT NOT NULL, safe_name TEXT NOT NULL, declared_mime TEXT, detected_mime TEXT NOT NULL, size_bytes BIGINT NOT NULL CHECK (size_bytes > 0), sha256 TEXT NOT NULL, storage_key TEXT NOT NULL UNIQUE, scan_status TEXT NOT NULL CHECK (scan_status IN ('CLEAN')), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());",
  "CREATE INDEX attachments_submission_idx ON attachments (submission_id, created_at);",
  "CREATE TABLE review_decisions (id UUID PRIMARY KEY, submission_id UUID NOT NULL REFERENCES submissions(id) ON DELETE RESTRICT, action TEXT NOT NULL CHECK (action IN ('APPROVE', 'REJECT')), moderator_id TEXT NOT NULL, moderator_tag TEXT NOT NULL, reason TEXT, review_version INTEGER NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (submission_id));",
  "CREATE TABLE outbox_jobs (id UUID PRIMARY KEY, type TEXT NOT NULL CHECK (type IN ('SEND_MODERATION_CARD', 'PUBLISH_SUBMISSION', 'NOTIFY_REJECTION')), submission_id UUID NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, dedupe_key TEXT NOT NULL UNIQUE, payload JSONB NOT NULL DEFAULT '{}'::jsonb, status outbox_status NOT NULL DEFAULT 'PENDING', attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0), run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), locked_by TEXT, locked_until TIMESTAMPTZ, last_error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());",
  "CREATE INDEX outbox_claim_idx ON outbox_jobs (status, run_at) WHERE status IN ('PENDING', 'RETRY');",
  "CREATE TABLE audit_events (id UUID PRIMARY KEY, submission_id UUID REFERENCES submissions(id) ON DELETE SET NULL, actor_type TEXT NOT NULL CHECK (actor_type IN ('USER', 'MODERATOR', 'SYSTEM')), actor_id TEXT, event_type TEXT NOT NULL, metadata JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());",
  "CREATE INDEX audit_events_submission_idx ON audit_events (submission_id, created_at);",
  "CREATE TABLE worker_heartbeats (worker_id TEXT PRIMARY KEY, observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW());"
].join('\n');

export const migrations: Migration[] = [
  {
    id: '001_initial_schema',
    sql: initialSchema
  },
  {
    id: '002_retention_and_rate_limits',
    sql: [
      'ALTER TABLE submissions ADD COLUMN content_purged_at TIMESTAMPTZ;',
      "CREATE INDEX submissions_purge_idx ON submissions (status, updated_at) WHERE content_purged_at IS NULL AND status IN ('EXPIRED', 'REJECTED');",
      'CREATE TABLE dm_rate_events (id UUID PRIMARY KEY, author_id TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());',
      'CREATE INDEX dm_rate_events_author_created_idx ON dm_rate_events (author_id, created_at);'
    ].join('\n')
  },
  {
    id: '003_cancelled_content_cleanup',
    sql: [
      'ALTER TABLE outbox_jobs DROP CONSTRAINT outbox_jobs_type_check;',
      "ALTER TABLE outbox_jobs ADD CONSTRAINT outbox_jobs_type_check CHECK (type IN ('SEND_MODERATION_CARD', 'PUBLISH_SUBMISSION', 'NOTIFY_REJECTION', 'PURGE_CANCELLED_CONTENT'));"
    ].join('\n')
  },
  {
    id: '004_direct_message_panels',
    sql: [
      'CREATE TABLE direct_message_panels (author_id TEXT PRIMARY KEY, message_id TEXT NOT NULL, submission_id UUID REFERENCES submissions(id) ON DELETE SET NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());',
      'CREATE UNIQUE INDEX direct_message_panels_submission_idx ON direct_message_panels (submission_id) WHERE submission_id IS NOT NULL;'
    ].join('\n')
  },
  {
    id: '005_web_portal_foundation',
    sql: [
      'DROP INDEX IF EXISTS submissions_one_open_draft_per_author_idx;',
      "ALTER TABLE submissions ADD COLUMN origin TEXT NOT NULL DEFAULT 'DISCORD_DM' CHECK (origin IN ('DISCORD_DM', 'WEB_PORTAL'));",
      "CREATE INDEX submissions_author_origin_open_idx ON submissions (author_id, origin, created_at DESC) WHERE status = 'DRAFT';",
      "ALTER TABLE submission_parts ADD COLUMN origin TEXT NOT NULL DEFAULT 'DISCORD_DM' CHECK (origin IN ('DISCORD_DM', 'WEB_PORTAL'));",
      'ALTER TABLE submission_parts ADD COLUMN source_id TEXT;',
      'UPDATE submission_parts SET source_id = discord_message_id WHERE source_id IS NULL;',
      'ALTER TABLE submission_parts ALTER COLUMN source_id SET NOT NULL;',
      'CREATE UNIQUE INDEX submission_parts_source_id_idx ON submission_parts (source_id);',
      "ALTER TABLE attachments ADD COLUMN origin TEXT NOT NULL DEFAULT 'DISCORD_DM' CHECK (origin IN ('DISCORD_DM', 'WEB_PORTAL'));",
      'ALTER TABLE attachments ADD COLUMN source_id TEXT;',
      'UPDATE attachments SET source_id = source_message_id WHERE source_id IS NULL;',
      'ALTER TABLE attachments ALTER COLUMN source_id SET NOT NULL;',
      'CREATE INDEX attachments_source_id_idx ON attachments (source_id);',
      'CREATE TABLE web_sessions (session_hash TEXT PRIMARY KEY, author_id TEXT NOT NULL, author_tag TEXT NOT NULL, avatar_url TEXT, csrf_token TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), CHECK (expires_at > created_at));',
      'CREATE INDEX web_sessions_author_idx ON web_sessions (author_id, expires_at DESC);',
      'CREATE INDEX web_sessions_expiry_idx ON web_sessions (expires_at);',
      'CREATE TABLE oauth_login_attempts (state_hash TEXT PRIMARY KEY, pkce_verifier TEXT NOT NULL, return_path TEXT NOT NULL DEFAULT \'/\', expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), CHECK (return_path LIKE \'/%\'), CHECK (expires_at > created_at));',
      'CREATE INDEX oauth_login_attempts_expiry_idx ON oauth_login_attempts (expires_at);',
      "CREATE TABLE portal_uploads (id UUID PRIMARY KEY, submission_id UUID NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, attachment_id UUID REFERENCES attachments(id) ON DELETE SET NULL, storage_key TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL, detected_mime TEXT, size_bytes BIGINT CHECK (size_bytes > 0), sha256 TEXT, scan_status TEXT NOT NULL CHECK (scan_status IN ('PENDING', 'CLEAN', 'REJECTED', 'FAILED')), expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), CHECK ((scan_status = 'CLEAN') = (attachment_id IS NOT NULL)));",
      'CREATE INDEX portal_uploads_submission_idx ON portal_uploads (submission_id, created_at);',
      'CREATE INDEX portal_uploads_expiry_idx ON portal_uploads (expires_at) WHERE attachment_id IS NULL;',
      'REVOKE ALL ON TABLE web_sessions, oauth_login_attempts, portal_uploads FROM PUBLIC;'
    ].join('\n')
  },
  {
    id: '006_portal_upload_attachment_cleanup',
    sql: [
      "DO $$ DECLARE constraint_name TEXT; BEGIN FOR constraint_name IN SELECT conname FROM pg_constraint WHERE conrelid = 'portal_uploads'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%attachment_id%' LOOP EXECUTE format('ALTER TABLE portal_uploads DROP CONSTRAINT %I', constraint_name); END LOOP; END $$;",
      "ALTER TABLE portal_uploads ADD CONSTRAINT portal_uploads_attachment_clean_check CHECK (attachment_id IS NULL OR scan_status = 'CLEAN');"
    ].join('\n')
  },
  {
    id: '007_submission_received_notification',
    sql: [
      'ALTER TABLE outbox_jobs DROP CONSTRAINT outbox_jobs_type_check;',
      "ALTER TABLE outbox_jobs ADD CONSTRAINT outbox_jobs_type_check CHECK (type IN ('SEND_MODERATION_CARD', 'PUBLISH_SUBMISSION', 'NOTIFY_SUBMITTED', 'NOTIFY_REJECTION', 'PURGE_CANCELLED_CONTENT'));"
    ].join('\n')
  },
  {
    id: '008_submission_embed_color',
    sql: [
      "ALTER TABLE submissions ADD COLUMN embed_color TEXT NOT NULL DEFAULT '#5865F2';",
      "ALTER TABLE submissions ADD CONSTRAINT submissions_embed_color_check CHECK (embed_color IN ('#5865F2', '#57F287', '#FEE75C', '#EB459E', '#ED4245', '#00B0F4', '#9B59B6', '#1ABC9C', '#E67E22', '#2F3136'));"
    ].join('\n')
  },
  {
    id: '009_christmas_embed_colors',
    sql: [
      "ALTER TABLE submissions ALTER COLUMN embed_color SET DEFAULT '#B52F52';",
      'ALTER TABLE submissions DROP CONSTRAINT submissions_embed_color_check;',
      "ALTER TABLE submissions ADD CONSTRAINT submissions_embed_color_check CHECK (embed_color IN ('#B52F52', '#2F6FA3', '#D4A72C', '#286B52', '#7A3E63', '#C86F3C', '#5865F2', '#57F287', '#FEE75C', '#EB459E', '#ED4245', '#00B0F4', '#9B59B6', '#1ABC9C', '#E67E22', '#2F3136'));"
    ].join('\n')
  },
  {
    id: '010_attachment_ordering',
    sql: [
      'ALTER TABLE attachments ADD COLUMN ordinal INTEGER;',
      'WITH ranked AS (SELECT id, ROW_NUMBER() OVER (PARTITION BY submission_id ORDER BY created_at ASC, id ASC)::INTEGER AS ordinal FROM attachments) UPDATE attachments SET ordinal = ranked.ordinal FROM ranked WHERE attachments.id = ranked.id;',
      'ALTER TABLE attachments ALTER COLUMN ordinal SET NOT NULL;',
      'ALTER TABLE attachments ADD CONSTRAINT attachments_submission_ordinal_key UNIQUE (submission_id, ordinal);',
      'DROP INDEX IF EXISTS attachments_submission_idx;'
    ].join('\n')
  },
  {
    id: '011_discord_publication_limits',
    sql: [
      'ALTER TABLE attachments ADD CONSTRAINT attachments_discord_file_size_check CHECK (size_bytes <= 20971520);',
      `CREATE OR REPLACE FUNCTION enforce_discord_attachment_limits() RETURNS TRIGGER AS $$
        DECLARE attachment_count INTEGER;
        DECLARE total_bytes BIGINT;
        BEGIN
          SELECT COUNT(*), COALESCE(SUM(size_bytes), 0) INTO attachment_count, total_bytes FROM attachments WHERE submission_id = NEW.submission_id;
          IF attachment_count > 10 OR total_bytes > 20971520 THEN
            RAISE EXCEPTION 'submission exceeds Discord attachment limits' USING ERRCODE = 'check_violation';
          END IF;
          RETURN NEW;
        END;
      $$ LANGUAGE plpgsql;`,
      'CREATE CONSTRAINT TRIGGER attachments_discord_submission_limit AFTER INSERT OR UPDATE OF submission_id, size_bytes ON attachments DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION enforce_discord_attachment_limits();',
      `CREATE OR REPLACE FUNCTION enforce_discord_submission_text_limit() RETURNS TRIGGER AS $$
        DECLARE total_characters INTEGER;
        BEGIN
          SELECT COALESCE(SUM(length(content)), 0) + GREATEST(COUNT(*) - 1, 0) * 2 INTO total_characters FROM submission_parts WHERE submission_id = NEW.submission_id;
          IF total_characters > 4096 THEN
            RAISE EXCEPTION 'submission exceeds Discord embed text limit' USING ERRCODE = 'check_violation';
          END IF;
          RETURN NEW;
        END;
      $$ LANGUAGE plpgsql;`,
      'CREATE CONSTRAINT TRIGGER submission_parts_discord_text_limit AFTER INSERT OR UPDATE OF submission_id, content ON submission_parts DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION enforce_discord_submission_text_limit();'
    ].join('\n')
  },
  {
    id: '012_functional_resilience',
    sql: [
      'ALTER TABLE outbox_jobs DROP CONSTRAINT outbox_jobs_type_check;',
      "ALTER TABLE outbox_jobs ADD CONSTRAINT outbox_jobs_type_check CHECK (type IN ('SEND_MODERATION_CARD', 'PUBLISH_SUBMISSION', 'NOTIFY_SUBMITTED', 'NOTIFY_REJECTION', 'PURGE_CANCELLED_CONTENT', 'DELETE_STORAGE_OBJECTS'));"
    ].join('\n')
  },
  {
    // Operations events have no associated submission.  This is an expand-only
    // migration: older workers simply never claim the new job type.
    id: '013_durable_admin_notifications',
    sql: [
      'ALTER TABLE outbox_jobs ALTER COLUMN submission_id DROP NOT NULL;',
      'ALTER TABLE outbox_jobs DROP CONSTRAINT outbox_jobs_type_check;',
      "ALTER TABLE outbox_jobs ADD CONSTRAINT outbox_jobs_type_check CHECK (type IN ('SEND_MODERATION_CARD', 'PUBLISH_SUBMISSION', 'NOTIFY_SUBMITTED', 'NOTIFY_REJECTION', 'NOTIFY_ADMIN', 'PURGE_CANCELLED_CONTENT', 'DELETE_STORAGE_OBJECTS'));"
    ].join('\n')
  }
];
