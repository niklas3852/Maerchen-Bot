import { describe, expect, it } from 'vitest';

import {
  createHistoryButtonId,
  createReviewButtonId,
  createDraftButtonId,
  createIntakeModalId,
  parseDraftButtonId,
  parseHistoryButtonId,
  parseIntakeModalId,
  parseReviewButtonId
} from '../src/utils/interaction-id.js';

describe('review button signatures', () => {
  const secret = 'a-long-random-test-secret';

  it('accepts an authentic button payload', () => {
    const customId = createReviewButtonId(
      {
        action: 'approve',
        submissionId: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4',
        reviewVersion: 2
      },
      secret
    );

    expect(parseReviewButtonId(customId, secret)).toEqual({
      action: 'approve',
      submissionId: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4',
      reviewVersion: 2
    });
  });

  it('rejects a manipulated action', () => {
    const customId = createReviewButtonId(
      {
        action: 'approve',
        submissionId: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4',
        reviewVersion: 2
      },
      secret
    );

    expect(parseReviewButtonId(customId.replace('approve', 'reject'), secret)).toBeNull();
  });

  it('binds a history page to the intended Discord account', () => {
    const customId = createHistoryButtonId(
      {
        authorId: '123456789',
        page: 3
      },
      secret
    );

    expect(parseHistoryButtonId(customId, secret)).toEqual({
      authorId: '123456789',
      page: 3
    });
    expect(parseHistoryButtonId(customId.replace('123456789', '987654321'), secret)).toBeNull();
  });

  it('signs draft actions and intake modals with the intended account', () => {
    const draftButton = createDraftButtonId(
      {
        action: 'preview',
        authorId: '123456789',
        submissionId: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4'
      },
      secret
    );
    const modal = createIntakeModalId(
      {
        action: 'create',
        authorId: '123456789',
        submissionId: null
      },
      secret
    );

    expect(parseDraftButtonId(draftButton, secret)?.authorId).toBe('123456789');
    expect(parseDraftButtonId(draftButton.replace('preview', 'submit'), secret)).toBeNull();
    expect(parseIntakeModalId(modal, secret)).toEqual({
      action: 'create',
      authorId: '123456789',
      submissionId: null
    });
  });
});
