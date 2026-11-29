package portal

import (
	"strings"
	"unicode/utf16"
)

// These are the current limits for Discord's Create Message endpoint. The
// portal deliberately reserves five MiB below Discord's 25 MiB request cap:
// multipart framing, filenames and the JSON payload must also fit in that
// request. Keep the source and verification links next to this policy:
// https://docs.discord.com/developers/resources/message#create-message
// https://support.discord.com/hc/en-us/articles/25444343291031-File-Attachments-FAQ
const (
	DiscordMaxMessageContentUTF16           = 2_000
	DiscordMaxEmbedTitleUTF16               = 256
	DiscordMaxEmbedDescriptionUTF16         = 4_096
	DiscordMaxEmbedCharactersUTF16          = 6_000
	DiscordMaxAttachmentsPerMessage         = 10
	DiscordMaxAttachmentFilenameUTF16       = 100
	DiscordMaxAttachmentBytes         int64 = 20 * 1024 * 1024
	DiscordMaxMessageRequestBytes     int64 = 25 * 1024 * 1024

	// The complete multipart request includes the embed, metadata and MIME
	// boundaries. Capping all portal images at 20 MiB keeps every bot request
	// safely below Discord's 25 MiB API request limit.
	DiscordMaxTotalAttachmentBytes int64 = 20 * 1024 * 1024
	PortalMaxTitleUTF16                  = 180
)

// utf16Length matches JavaScript's string-length accounting used by Discord
// and by the browser maxlength attribute. Counting Go runes would allow a
// string of astral-plane emoji that Discord can reject as too long.
func utf16Length(value string) int {
	return len(utf16.Encode([]rune(value)))
}

func combinedDraftText(parts []DraftPartInput) string {
	values := make([]string, 0, len(parts))
	for _, part := range parts {
		if content := strings.TrimSpace(part.Content); content != "" {
			values = append(values, content)
		}
	}
	return strings.Join(values, "\n\n")
}

func combinedStoredText(parts []TextPart) string {
	values := make([]string, 0, len(parts))
	for _, part := range parts {
		if content := strings.TrimSpace(part.Content); content != "" {
			values = append(values, content)
		}
	}
	return strings.Join(values, "\n\n")
}
