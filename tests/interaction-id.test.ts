import { describe, expect, it } from 'vitest';

import {
  createHistoryButtonId,
  createReviewButtonId,
  createDraftButtonId,
  createIntakeModalId,
  createTextEditModalId,
  createTextSelectId,
  parseDraftButtonId,
  parseHistoryButtonId,
  parseIntakeModalId,
  parseTextEditModalId,
  parseTextSelectId,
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

  it('binds text editing controls to the author and protects them from tampering', () => {
    const select = createTextSelectId(
      {
        authorId: '123456789',
        submissionId: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4'
      },
      secret
    );
    const modal = createTextEditModalId(
      {
        authorId: '123456789',
        partId: 'e5ef87c6-4b07-40cf-8b01-2c580d93fd6a'
      },
      secret
    );

    expect(parseTextSelectId(select, secret)).toEqual({
      authorId: '123456789',
      submissionId: '9b51dc8e-d49f-4c8d-b817-e8497dd2dfe4'
    });
    expect(parseTextEditModalId(modal, secret)).toEqual({
      authorId: '123456789',
      partId: 'e5ef87c6-4b07-40cf-8b01-2c580d93fd6a'
    });
    expect(parseTextSelectId(select.replace('123456789', '987654321'), secret)).toBeNull();
    expect(parseTextEditModalId(modal.replace('text-edit', 'text-select'), secret)).toBeNull();
  });
});
