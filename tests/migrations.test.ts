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
});
