package portal

import (
	"strings"
	"time"
)

const DefaultEmbedColor = "#B52F52"

var allowedEmbedColors = map[string]struct{}{
	"#B52F52": {}, // Marmeladenrot
	"#2F6FA3": {}, // Winterblau
	"#D4A72C": {}, // Kerzengold
	"#286B52": {}, // Tannengrün
	"#7A3E63": {}, // Pflaumenbeere
	"#C86F3C": {}, // Mandarinenorange

	// Keep past drafts and published contributions unchanged when they are read,
	// edited, or re-published after the seasonal palette refresh.
	"#5865F2": {},
	"#57F287": {},
	"#FEE75C": {},
	"#EB459E": {},
	"#ED4245": {},
	"#00B0F4": {},
	"#9B59B6": {},
	"#1ABC9C": {},
	"#E67E22": {},
	"#2F3136": {},
}

func NormalizeEmbedColor(value string) (string, bool) {
	color := strings.ToUpper(strings.TrimSpace(value))
	if color == "" {
		return DefaultEmbedColor, true
	}
	_, valid := allowedEmbedColors[color]
	return color, valid
}

type SubmissionStatus string

const (
	StatusDraft         SubmissionStatus = "DRAFT"
	StatusInReview      SubmissionStatus = "IN_REVIEW"
	StatusApproved      SubmissionStatus = "APPROVED"
	StatusRejected      SubmissionStatus = "REJECTED"
	StatusPublishing    SubmissionStatus = "PUBLISHING"
	StatusPublished     SubmissionStatus = "PUBLISHED"
	StatusPublishFailed SubmissionStatus = "PUBLISH_FAILED"
	StatusCancelled     SubmissionStatus = "CANCELLED"
	StatusExpired       SubmissionStatus = "EXPIRED"
)

type SubmissionOrigin string

const (
	OriginDiscordDM SubmissionOrigin = "DISCORD_DM"
	OriginWebPortal SubmissionOrigin = "WEB_PORTAL"
)

type User struct {
	ID        string `json:"id"`
	Tag       string `json:"tag"`
	AvatarURL string `json:"avatarUrl,omitempty"`
}

type Session struct {
	User      User
	CSRFToken string
	ExpiresAt time.Time
}

type OAuthAttempt struct {
	PKCEVerifier string
	ReturnPath   string
	ExpiresAt    time.Time
}

type Submission struct {
	ID                  string           `json:"id"`
	Reference           string           `json:"reference"`
	GuildID             string           `json:"-"`
	AuthorID            string           `json:"-"`
	AuthorTag           string           `json:"authorTag"`
	Origin              SubmissionOrigin `json:"origin"`
	Title               *string          `json:"title"`
	EmbedColor          string           `json:"embedColor"`
	Status              SubmissionStatus `json:"status"`
	DraftStage          string           `json:"draftStage"`
	ReviewVersion       int              `json:"-"`
	ModerationMessageID *string          `json:"moderationMessageId,omitempty"`
	PublicMessageID     *string          `json:"publicMessageId,omitempty"`
	PublicPostURL       *string          `json:"publicPostUrl,omitempty"`
	ReviewedBy          *string          `json:"-"`
	ReviewedAt          *time.Time       `json:"reviewedAt,omitempty"`
	CreatedAt           time.Time        `json:"createdAt"`
	UpdatedAt           time.Time        `json:"updatedAt"`
	TextPartCount       int              `json:"textPartCount"`
	AttachmentCount     int              `json:"attachmentCount"`
}

type TextPart struct {
	ID        string    `json:"id"`
	Content   string    `json:"content"`
	Ordinal   int       `json:"ordinal"`
	CreatedAt time.Time `json:"createdAt"`
}

type Attachment struct {
	ID           string    `json:"id"`
	OriginalName string    `json:"originalName"`
	SafeName     string    `json:"safeName"`
	Mime         string    `json:"mime"`
	SizeBytes    int64     `json:"sizeBytes"`
	Ordinal      int       `json:"ordinal"`
	CreatedAt    time.Time `json:"createdAt"`
	PreviewURL   string    `json:"previewUrl,omitempty"`
}

type SubmissionDetail struct {
	Submission
	Parts       []TextPart   `json:"parts"`
	Attachments []Attachment `json:"attachments"`
	AuditEvents []AuditEvent `json:"auditEvents"`
}

// AuditEvent is intentionally reduced to information that the submitting user may see.
// Moderator identities and event metadata remain private to the operational audit log.
type AuditEvent struct {
	EventType string    `json:"eventType"`
	CreatedAt time.Time `json:"createdAt"`
}

func (detail SubmissionDetail) ReadyToSubmit() bool {
	if detail.Status != StatusDraft || detail.Title == nil || len(*detail.Title) == 0 {
		return false
	}
	for _, part := range detail.Parts {
		if part.Content != "" {
			return true
		}
	}
	return len(detail.Attachments) > 0
}

type DraftPartInput struct {
	Content string `json:"content"`
}

type UpdateDraftInput struct {
	Title      string           `json:"title"`
	Parts      []DraftPartInput `json:"parts"`
	EmbedColor string           `json:"embedColor"`
}

type ReorderAttachmentsInput struct {
	AttachmentIDs []string `json:"attachmentIds"`
}

type UploadedAsset struct {
	ID           string
	StorageKey   string
	OriginalName string
	SafeName     string
	Mime         string
	SizeBytes    int64
	SHA256       string
}

type SubmissionPreview struct {
	Reference   string       `json:"reference"`
	Title       string       `json:"title"`
	Author      string       `json:"author"`
	Text        string       `json:"text"`
	Attachments []Attachment `json:"attachments"`
	EmbedColor  string       `json:"embedColor"`
	CreatedAt   time.Time    `json:"createdAt"`
}

func Preview(detail SubmissionDetail) SubmissionPreview {
	text := ""
	for index, part := range detail.Parts {
		if part.Content == "" {
			continue
		}
		if text != "" && index > 0 {
			text += "\n\n"
		}
		text += part.Content
	}
	title := "Ohne Titel"
	if detail.Title != nil && *detail.Title != "" {
		title = *detail.Title
	}
	// Keep the JSON contract stable for fresh drafts: an empty attachment
	// collection is represented as [] rather than null.
	attachments := make([]Attachment, 0, len(detail.Attachments))
	attachments = append(attachments, detail.Attachments...)
	return SubmissionPreview{
		Reference:   detail.Reference,
		Title:       title,
		Author:      detail.AuthorTag,
		Text:        text,
		Attachments: attachments,
		EmbedColor:  previewEmbedColor(detail.EmbedColor),
		CreatedAt:   detail.CreatedAt,
	}
}

func previewEmbedColor(value string) string {
	color, valid := NormalizeEmbedColor(value)
	if !valid {
		return DefaultEmbedColor
	}
	return color
}
