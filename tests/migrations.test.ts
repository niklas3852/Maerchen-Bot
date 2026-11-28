import { describe, expect, it } from 'vitest';

import { migrations } from '../src/db/migrations.js';

describe('database migrations', () => {
  it('persists one direct-message control panel per author', () => {
    const migration = migrations.find((candidate) => candidate.id === '004_direct_message_panels');

    expect(migration?.sql).toContain('CREATE TABLE direct_message_panels');
    expect(migration?.sql).toContain('author_id TEXT PRIMARY KEY');
  });

  it('enforces one open draft per author in the database itself', () => {
    const initial = migrations.find((candidate) => candidate.id === '001_initial_schema');

    expect(initial?.sql).toContain('CREATE UNIQUE INDEX submissions_one_open_draft_per_author_idx');
  });
});
