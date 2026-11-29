import { describe, expect, it } from 'vitest';
import { combinedSubmissionText, matchesFilter, presentationFor, submissionTextLength, timelineFor, validationErrors, type Submission, type SubmissionDetail } from './contracts';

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

  it('counts the final Discord embed text, including separators and UTF-16 emoji', () => {
    expect(combinedSubmissionText([' Erstes Kapitel ', '', ' Zweites Kapitel '])).toBe('Erstes Kapitel\n\nZweites Kapitel');
    expect(submissionTextLength(['🎄'])).toBe(2);
    expect(validationErrors('Ein Titel', ['a'.repeat(4_095), 'b'], 0)).toContain('Dein gesamter Text darf höchstens 4.096 Zeichen haben, damit er vollständig in die Discord-Nachricht passt.');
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
