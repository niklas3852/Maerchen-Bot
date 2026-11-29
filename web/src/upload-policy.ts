export const acceptedImageMimeTypes = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif'
] as const;

const acceptedImageExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'] as const;

export const imageUploadAccept = acceptedImageMimeTypes.join(',');
export const imageUploadDescription = 'JPEG, PNG, WebP, GIF oder AVIF';

/**
 * Browsers occasionally omit the MIME type for photos selected from a local
 * device. In that case the extension only unlocks the upload dialog; the API
 * still verifies the file signature before it can be stored.
 */
export function isSupportedImageUpload(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = file.type.toLowerCase();
  if ((acceptedImageMimeTypes as readonly string[]).includes(mime)) return true;
  if (mime !== '' && mime !== 'application/octet-stream') return false;

  const name = file.name.toLowerCase();
  return acceptedImageExtensions.some((extension) => name.endsWith(extension));
}
