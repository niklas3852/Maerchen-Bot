// Mirrors the server-side Discord delivery policy. The portal keeps all image
// bytes at 20 MiB in total so the bot's multipart request stays below
// Discord's 25 MiB Create Message limit.
export const discordLimits = {
  maxTextLength: 4_096,
  maxAttachments: 10,
  maxAttachmentBytes: 20 * 1024 * 1024,
  maxTotalAttachmentBytes: 20 * 1024 * 1024
} as const;

export function formatBinaryMegabytes(bytes: number): string {
  return `${bytes / (1024 * 1024)} MiB`;
}
