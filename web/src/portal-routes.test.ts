import { describe, expect, it } from 'vitest';
import { parsePortalRoute, pathForFilter, pathForSubmission } from './portal-routes';

describe('portal routes', () => {
  it('keeps every overview filter addressable', () => {
    expect(parsePortalRoute('/submissions/approved')).toEqual({ kind: 'hub', filter: 'approved' });
    expect(parsePortalRoute('/submissions/archived/')).toEqual({ kind: 'hub', filter: 'archived' });
    expect(pathForFilter('all')).toBe('/submissions');
    expect(pathForFilter('review')).toBe('/submissions/review');
  });

  it('uses a stable path for editable drafts and completed submissions', () => {
    expect(parsePortalRoute('/draft/draft-42')).toEqual({ kind: 'draft', id: 'draft-42' });
    expect(pathForSubmission('draft-42', 'DRAFT')).toBe('/draft/draft-42');
    expect(pathForSubmission('submission-42', 'IN_REVIEW')).toBe('/submission/submission-42');
  });

  it('falls back safely for malformed paths', () => {
    expect(parsePortalRoute('/draft/%E0%A4%A')).toEqual({ kind: 'hub', filter: 'all' });
    expect(parsePortalRoute('/something-else')).toEqual({ kind: 'hub', filter: 'all' });
  });
});
