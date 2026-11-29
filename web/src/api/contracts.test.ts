import { describe, expect, it } from 'vitest';
import { matchesFilter, presentationFor, timelineFor, validationErrors, type Submission, type SubmissionDetail } from './contracts';

const draft: Submission = {
  id: 'draft-1', reference: 'M-2026-TEST', authorTag: 'Mila', origin: 'WEB_PORTAL', title: 'Winterlicht', embedColor: '#B52F52',
  status: 'DRAFT', draftStage: 'COMPLETE', createdAt: '2026-11-28T10:00:00Z', updatedAt: '2026-11-28T11:00:00Z',
  textPartCount: 1, attachmentCount: 0
};

describe('portal presentation helpers', () => {
  it('separates ready drafts from unfinished drafts', () => {
    expect(matchesFilter(draft, 'ready')).toBe(true);
    expect(matchesFilter(draft, 'draft')).toBe(false);
    expect(presentationFor(draft).label).toBe('Bereit zur Bestätigung');
  });

  it('keeps accepted submissions with the sent category', () => {
    const approved: Submission = { ...draft, id: 'approved-1', status: 'APPROVED' };
    expect(matchesFilter(approved, 'review')).toBe(true);
  });

  it('requires the same minimum content as the backend before submitting', () => {
    expect(validationErrors('', [], 0)).toContain('Gib deiner Einsendung einen Titel.');
    expect(validationErrors('Ein Titel', [], 0)).toContain('Füge mindestens einen Textteil oder einen Anhang hinzu.');
    expect(validationErrors('Ein Titel', ['Ein kleiner Text'], 0)).toHaveLength(0);
  });

  it('uses audit events for a user-readable timeline', () => {
    const detail: SubmissionDetail = {
      ...draft,
      parts: [],
      attachments: [],
      auditEvents: [{ eventType: 'WEB_SUBMITTED_FOR_REVIEW', createdAt: '2026-11-28T12:00:00Z' }]
    };
    expect(timelineFor(detail)[0]).toMatchObject({
      label: 'An das Team gesendet',
      detail: 'Unsere Moderatoren schauen sich deine Einsendung jetzt an und prüfen, ob sie unseren Richtlinien entspricht.'
    });
  });
});
