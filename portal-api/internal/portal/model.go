package portal

import "time"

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
	CreatedAt    time.Time `json:"createdAt"`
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
	Title string           `json:"title"`
	Parts []DraftPartInput `json:"parts"`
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
	Reference       string       `json:"reference"`
	Title           string       `json:"title"`
	Author          string       `json:"author"`
	Text            string       `json:"text"`
	Attachments     []Attachment `json:"attachments"`
	ModerationState string       `json:"moderationState"`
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
	return SubmissionPreview{
		Reference:       detail.Reference,
		Title:           title,
		Author:          detail.AuthorTag,
		Text:            text,
		Attachments:     detail.Attachments,
		ModerationState: "Entwurf – erst nach deiner Bestätigung wird die bekannte Discord-Moderationskarte erstellt.",
	}
}
