import { describe, expect, it } from 'vitest';

import { createReviewButtonId, parseReviewButtonId } from '../src/utils/interaction-id.js';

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
});
