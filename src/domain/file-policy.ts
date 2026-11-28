const allowedMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf'
]);

export function isAllowedMimeType(mimeType: string): boolean {
  return allowedMimeTypes.has(mimeType);
}

export function safeFileName(value: string): string {
  const normalized = value
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');

  return normalized.slice(0, 120) || 'attachment';
}
