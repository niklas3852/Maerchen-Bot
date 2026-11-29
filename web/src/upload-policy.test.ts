import { describe, expect, it } from 'vitest';
import { imageUploadAccept, isSupportedImageUpload } from './upload-policy';

describe('image upload policy', () => {
  it('exposes only the supported image MIME types to the file picker', () => {
    expect(imageUploadAccept).toBe('image/jpeg,image/png,image/webp,image/gif,image/avif');
  });

  it('accepts supported image MIME types and a photo with an omitted MIME type', () => {
    expect(isSupportedImageUpload({ name: 'winter.jpg', type: 'image/jpeg' })).toBe(true);
    expect(isSupportedImageUpload({ name: 'laterne.PNG', type: '' })).toBe(true);
    expect(isSupportedImageUpload({ name: 'sternbild.avif', type: 'image/avif' })).toBe(true);
    expect(isSupportedImageUpload({ name: 'sternenhimmel.AVIF', type: '' })).toBe(true);
  });

  it('rejects PDFs and unrelated files before an upload request is sent', () => {
    expect(isSupportedImageUpload({ name: 'maerchen.pdf', type: 'application/pdf' })).toBe(false);
    expect(isSupportedImageUpload({ name: 'maerchen.pdf', type: '' })).toBe(false);
    expect(isSupportedImageUpload({ name: 'text.txt', type: 'text/plain' })).toBe(false);
  });
});
