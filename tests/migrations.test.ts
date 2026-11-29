import { describe, expect, it } from 'vitest';

import { migrations } from '../src/db/migrations.js';

describe('database migrations', () => {
  it('adds the portal foundation without rewriting earlier migrations', () => {
    const portal = migrations.find((candidate) => candidate.id === '005_web_portal_foundation');

    expect(portal?.sql).toContain('DROP INDEX IF EXISTS submissions_one_open_draft_per_author_idx');
    expect(portal?.sql).toContain("origin IN ('DISCORD_DM', 'WEB_PORTAL')");
    expect(portal?.sql).toContain('source_id TEXT');
    expect(portal?.sql).toContain('CREATE TABLE web_sessions');
    expect(portal?.sql).toContain('CREATE TABLE oauth_login_attempts');
    expect(portal?.sql).toContain('CREATE TABLE portal_uploads');
    expect(portal?.sql).toContain('REVOKE ALL ON TABLE web_sessions, oauth_login_attempts, portal_uploads FROM PUBLIC');
    expect(portal?.sql).not.toContain('access_token');
    expect(portal?.sql).not.toContain('refresh_token');
  });

  it('keeps portal upload records valid after an attached file is removed', () => {
    const cleanup = migrations.find((candidate) => candidate.id === '006_portal_upload_attachment_cleanup');

    expect(cleanup?.sql).toContain('DROP CONSTRAINT');
    expect(cleanup?.sql).toContain("attachment_id IS NULL OR scan_status = 'CLEAN'");
  });

  it('adds a durable notification job when a portal submission is received', () => {
    const notification = migrations.find((candidate) => candidate.id === '007_submission_received_notification');

    expect(notification?.sql).toContain("'NOTIFY_SUBMITTED'");
  });

  it('persists one of the predefined Discord embed colours with each submission', () => {
    const embedColor = migrations.find((candidate) => candidate.id === '008_submission_embed_color');

    expect(embedColor?.sql).toContain("ADD COLUMN embed_color TEXT NOT NULL DEFAULT '#5865F2'");
    expect(embedColor?.sql).toContain("'#EB459E'");
  });

  it('refreshes the selectable embed colours without changing existing submissions', () => {
    const christmasColors = migrations.find((candidate) => candidate.id === '009_christmas_embed_colors');

    expect(christmasColors?.sql).toContain("SET DEFAULT '#B52F52'");
    expect(christmasColors?.sql).toContain("'#2F6FA3'");
    expect(christmasColors?.sql).toContain("'#D4A72C'");
    expect(christmasColors?.sql).toContain("'#5865F2'");
  });

  it('persists a unique attachment order for postcard uploads', () => {
    const attachmentOrdering = migrations.find((candidate) => candidate.id === '010_attachment_ordering');

    expect(attachmentOrdering?.sql).toContain('ADD COLUMN ordinal INTEGER');
    expect(attachmentOrdering?.sql).toContain('PARTITION BY submission_id ORDER BY created_at ASC, id ASC');
    expect(attachmentOrdering?.sql).toContain('UNIQUE (submission_id, ordinal)');
  });

  it('enforces Discord-safe image and text totals in the database too', () => {
    const limits = migrations.find((candidate) => candidate.id === '011_discord_publication_limits');

    expect(limits?.sql).toContain('size_bytes <= 20971520');
    expect(limits?.sql).toContain('attachment_count > 10 OR total_bytes > 20971520');
    expect(limits?.sql).toContain('total_characters > 4096');
  });

  it('adds durable storage cleanup jobs', () => {
    const resilience = migrations.find((candidate) => candidate.id === '012_functional_resilience');

    expect(resilience?.sql).toContain("'DELETE_STORAGE_OBJECTS'");
  });
});
