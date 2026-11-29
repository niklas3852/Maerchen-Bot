import { describe, expect, it } from 'vitest';

import { isAllowedMimeType, safeFileName } from '../src/domain/file-policy.js';

describe('file policy', () => {
  it('only permits the documented attachment types', () => {
    expect(isAllowedMimeType('image/png')).toBe(true);
    expect(isAllowedMimeType('image/avif')).toBe(true);
    expect(isAllowedMimeType('application/pdf')).toBe(false);
    expect(isAllowedMimeType('application/x-msdownload')).toBe(false);
  });

  it('removes path-like and unsafe filename characters', () => {
    expect(safeFileName('../../Wunschliste ✨.png')).toBe('Wunschliste-.png');
    expect(safeFileName(`winter.${'x'.repeat(150)}`)).toHaveLength(100);
  });
});
