// Discord Create Message and rich-embed limits, verified against:
// https://docs.discord.com/developers/resources/message#embed-limits
// https://docs.discord.com/developers/resources/message#create-message
export const discordLimits = {
  maxMessageContent: 2_000,
  maxEmbeds: 10,
  maxEmbedCharacters: 6_000,
  maxEmbedTitle: 256,
  maxEmbedDescription: 4_096,
  maxEmbedAuthor: 256,
  maxEmbedFooter: 2_048,
  maxEmbedFields: 25,
  maxEmbedFieldName: 256,
  maxEmbedFieldValue: 1_024,
  maxAttachments: 10,
  maxAttachmentBytes: 20 * 1024 * 1024,
  maxTotalAttachmentBytes: 20 * 1024 * 1024,
  maxButtonLabel: 80
} as const;
