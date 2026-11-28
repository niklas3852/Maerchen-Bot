import { createHmac, timingSafeEqual } from 'node:crypto';

export type ReviewAction = 'approve' | 'reject';

export interface ReviewButtonPayload {
  action: ReviewAction;
  submissionId: string;
  reviewVersion: number;
}

export interface HistoryButtonPayload {
  authorId: string;
  page: number;
}

export type DraftAction =
  | 'add'
  | 'addText'
  | 'addFiles'
  | 'editText'
  | 'preview'
  | 'back'
  | 'submit'
  | 'cancel'
  | 'rename';

export interface DraftButtonPayload {
  action: DraftAction;
  authorId: string;
  submissionId: string;
}

export interface IntakeModalPayload {
  action: 'create' | 'rename' | 'addText';
  authorId: string;
  submissionId: string | null;
}

export interface TextSelectPayload {
  authorId: string;
  submissionId: string;
}

export interface TextEditModalPayload {
  authorId: string;
  partId: string;
}

function signature(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url').slice(0, 16);
}

export function createReviewButtonId(payload: ReviewButtonPayload, secret: string): string {
  const body = ['review', payload.action, payload.submissionId, payload.reviewVersion].join(':');
  return [body, signature(body, secret)].join(':');
}

export function parseReviewButtonId(customId: string, secret: string): ReviewButtonPayload | null {
  const parts = customId.split(':');
  if (parts.length !== 5 || parts[0] !== 'review') {
    return null;
  }

  const action = parts[1];
  const submissionId = parts[2];
  const reviewVersion = Number(parts[3]);
  const suppliedSignature = parts[4];
  if (
    (action !== 'approve' && action !== 'reject') ||
    !submissionId ||
    !Number.isSafeInteger(reviewVersion) ||
    reviewVersion < 1 ||
    !suppliedSignature
  ) {
    return null;
  }

  const body = ['review', action, submissionId, reviewVersion].join(':');
  const expectedSignature = signature(body, secret);
  const expected = Buffer.from(expectedSignature);
  const supplied = Buffer.from(suppliedSignature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return null;
  }

  return { action, submissionId, reviewVersion };
}

export function createHistoryButtonId(payload: HistoryButtonPayload, secret: string): string {
  const body = ['history', payload.authorId, payload.page].join(':');
  return [body, signature(body, secret)].join(':');
}

export function parseHistoryButtonId(customId: string, secret: string): HistoryButtonPayload | null {
  const parts = customId.split(':');
  if (parts.length !== 4 || parts[0] !== 'history') {
    return null;
  }

  const authorId = parts[1];
  const page = Number(parts[2]);
  const suppliedSignature = parts[3];
  if (!authorId || !/^\d+$/.test(authorId) || !Number.isSafeInteger(page) || page < 1 || !suppliedSignature) {
    return null;
  }

  const body = ['history', authorId, page].join(':');
  const expectedSignature = signature(body, secret);
  const expected = Buffer.from(expectedSignature);
  const supplied = Buffer.from(suppliedSignature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return null;
  }

  return { authorId, page };
}

export function createDraftButtonId(payload: DraftButtonPayload, secret: string): string {
  const body = ['draft', payload.action, payload.authorId, payload.submissionId].join(':');
  return [body, signature(body, secret)].join(':');
}

export function parseDraftButtonId(customId: string, secret: string): DraftButtonPayload | null {
  const parts = customId.split(':');
  if (parts.length !== 5 || parts[0] !== 'draft') {
    return null;
  }

  const action = parts[1];
  const authorId = parts[2];
  const submissionId = parts[3];
  const suppliedSignature = parts[4];
  if (
    !['add', 'addText', 'addFiles', 'editText', 'preview', 'back', 'submit', 'cancel', 'rename'].includes(action ?? '') ||
    !authorId ||
    !/^\d+$/.test(authorId) ||
    !submissionId ||
    !suppliedSignature
  ) {
    return null;
  }

  const body = ['draft', action, authorId, submissionId].join(':');
  const expected = Buffer.from(signature(body, secret));
  const supplied = Buffer.from(suppliedSignature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return null;
  }

  return {
    action: action as DraftAction,
    authorId,
    submissionId
  };
}

export function createIntakeModalId(payload: IntakeModalPayload, secret: string): string {
  const body = ['intake-modal', payload.action, payload.authorId, payload.submissionId ?? 'new'].join(':');
  return [body, signature(body, secret)].join(':');
}

export function parseIntakeModalId(customId: string, secret: string): IntakeModalPayload | null {
  const parts = customId.split(':');
  if (parts.length !== 5 || parts[0] !== 'intake-modal') {
    return null;
  }

  const action = parts[1];
  const authorId = parts[2];
  const rawSubmissionId = parts[3];
  const suppliedSignature = parts[4];
  if (
    (action !== 'create' && action !== 'rename' && action !== 'addText') ||
    !authorId ||
    !/^\d+$/.test(authorId) ||
    !rawSubmissionId ||
    !suppliedSignature
  ) {
    return null;
  }

  const body = ['intake-modal', action, authorId, rawSubmissionId].join(':');
  const expected = Buffer.from(signature(body, secret));
  const supplied = Buffer.from(suppliedSignature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return null;
  }

  const submissionId = rawSubmissionId === 'new' ? null : rawSubmissionId;
  if (action === 'create' && submissionId !== null) {
    return null;
  }
  if ((action === 'rename' || action === 'addText') && submissionId === null) {
    return null;
  }

  return {
    action,
    authorId,
    submissionId
  };
}

export function createTextSelectId(payload: TextSelectPayload, secret: string): string {
  const body = ['text-select', payload.authorId, payload.submissionId].join(':');
  return [body, signature(body, secret)].join(':');
}

export function parseTextSelectId(customId: string, secret: string): TextSelectPayload | null {
  const parts = customId.split(':');
  if (parts.length !== 4 || parts[0] !== 'text-select') {
    return null;
  }

  const authorId = parts[1];
  const submissionId = parts[2];
  const suppliedSignature = parts[3];
  if (!authorId || !/^\d+$/.test(authorId) || !submissionId || !suppliedSignature) {
    return null;
  }

  const body = ['text-select', authorId, submissionId].join(':');
  const expected = Buffer.from(signature(body, secret));
  const supplied = Buffer.from(suppliedSignature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return null;
  }

  return { authorId, submissionId };
}

export function createTextEditModalId(payload: TextEditModalPayload, secret: string): string {
  const body = ['text-edit', payload.authorId, payload.partId].join(':');
  return [body, signature(body, secret)].join(':');
}

export function parseTextEditModalId(customId: string, secret: string): TextEditModalPayload | null {
  const parts = customId.split(':');
  if (parts.length !== 4 || parts[0] !== 'text-edit') {
    return null;
  }

  const authorId = parts[1];
  const partId = parts[2];
  const suppliedSignature = parts[3];
  if (!authorId || !/^\d+$/.test(authorId) || !partId || !suppliedSignature) {
    return null;
  }

  const body = ['text-edit', authorId, partId].join(':');
  const expected = Buffer.from(signature(body, secret));
  const supplied = Buffer.from(suppliedSignature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return null;
  }

  return { authorId, partId };
}
