package portal

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrNotFound              = errors.New("portal resource not found")
	ErrInvalidState          = errors.New("portal resource is not editable")
	ErrUnsupportedAttachment = errors.New("portal attachment is not an allowed image")
	ErrDiscordTextLimit      = errors.New("portal submission exceeds Discord's text limit")
	ErrAttachmentLimit       = errors.New("portal submission exceeds Discord's attachment count")
	ErrAttachmentTotalLimit  = errors.New("portal submission exceeds Discord's attachment size limit")
	ErrExpired               = errors.New("portal token has expired")
)

type Store interface {
	Health(context.Context) error
	CreateOAuthAttempt(context.Context, string, string, string, time.Time) error
	ConsumeOAuthAttempt(context.Context, string) (OAuthAttempt, error)
	CreateSession(context.Context, string, User, string, time.Time) error
	FindSession(context.Context, string) (Session, error)
	DeleteSession(context.Context, string) error
	ListSubmissions(context.Context, string, []SubmissionStatus) ([]Submission, error)
	GetOwnedDetail(context.Context, string, string) (SubmissionDetail, error)
	GetOwnedAttachment(context.Context, string, string, string) (Attachment, string, error)
	CreateDraft(context.Context, User, string) (Submission, error)
	UpdateDraft(context.Context, string, string, UpdateDraftInput) (SubmissionDetail, error)
	AttachUploaded(context.Context, string, string, UploadedAsset, time.Time, int, int64) (Attachment, error)
	ReorderAttachments(context.Context, string, string, []string) (SubmissionDetail, error)
	RemoveAttachment(context.Context, string, string, string) (string, error)
	CancelDraft(context.Context, string, string) error
	SubmitDraft(context.Context, string, string) (Submission, bool, error)
}

type PostgresStore struct {
	pool *pgxpool.Pool
}

func NewPostgresStore(ctx context.Context, databaseURL string) (*PostgresStore, error) {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return nil, fmt.Errorf("connect portal database: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping portal database: %w", err)
	}
	return &PostgresStore{pool: pool}, nil
}

func (store *PostgresStore) Close() {
	store.pool.Close()
}

func (store *PostgresStore) Health(ctx context.Context) error {
	return store.pool.Ping(ctx)
}

func (store *PostgresStore) CreateOAuthAttempt(ctx context.Context, stateHash, verifier, returnPath string, expiresAt time.Time) error {
	_, err := store.pool.Exec(ctx, `
		INSERT INTO oauth_login_attempts (state_hash, pkce_verifier, return_path, expires_at)
		VALUES ($1, $2, $3, $4)
	`, stateHash, verifier, returnPath, expiresAt)
	return err
}

func (store *PostgresStore) ConsumeOAuthAttempt(ctx context.Context, stateHash string) (OAuthAttempt, error) {
	transaction, err := store.pool.Begin(ctx)
	if err != nil {
		return OAuthAttempt{}, err
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	var attempt OAuthAttempt
	err = transaction.QueryRow(ctx, `
		SELECT pkce_verifier, return_path, expires_at
		FROM oauth_login_attempts WHERE state_hash = $1 FOR UPDATE
	`, stateHash).Scan(&attempt.PKCEVerifier, &attempt.ReturnPath, &attempt.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return OAuthAttempt{}, ErrNotFound
	}
	if err != nil {
		return OAuthAttempt{}, err
	}
	if _, err := transaction.Exec(ctx, `DELETE FROM oauth_login_attempts WHERE state_hash = $1`, stateHash); err != nil {
		return OAuthAttempt{}, err
	}
	if err := transaction.Commit(ctx); err != nil {
		return OAuthAttempt{}, err
	}
	if !attempt.ExpiresAt.After(time.Now()) {
		return OAuthAttempt{}, ErrExpired
	}
	return attempt, nil
}

func (store *PostgresStore) CreateSession(ctx context.Context, sessionHash string, user User, csrfToken string, expiresAt time.Time) error {
	_, err := store.pool.Exec(ctx, `
		INSERT INTO web_sessions (session_hash, author_id, author_tag, avatar_url, csrf_token, expires_at)
		VALUES ($1, $2, $3, NULLIF($4, ''), $5, $6)
	`, sessionHash, user.ID, user.Tag, user.AvatarURL, csrfToken, expiresAt)
	return err
}

func (store *PostgresStore) FindSession(ctx context.Context, sessionHash string) (Session, error) {
	var session Session
	err := store.pool.QueryRow(ctx, `
		SELECT author_id, author_tag, COALESCE(avatar_url, ''), csrf_token, expires_at
		FROM web_sessions WHERE session_hash = $1 AND expires_at > NOW()
	`, sessionHash).Scan(&session.User.ID, &session.User.Tag, &session.User.AvatarURL, &session.CSRFToken, &session.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Session{}, ErrNotFound
	}
	if err != nil {
		return Session{}, err
	}
	_, _ = store.pool.Exec(ctx, `UPDATE web_sessions SET last_seen_at = NOW() WHERE session_hash = $1`, sessionHash)
	return session, nil
}

func (store *PostgresStore) DeleteSession(ctx context.Context, sessionHash string) error {
	_, err := store.pool.Exec(ctx, `DELETE FROM web_sessions WHERE session_hash = $1`, sessionHash)
	return err
}

func (store *PostgresStore) ListSubmissions(ctx context.Context, authorID string, statuses []SubmissionStatus) ([]Submission, error) {
	query := `
		SELECT s.id, s.reference, s.guild_id, s.author_id, s.author_tag, s.origin, s.title, s.embed_color, s.status::text,
		       s.draft_stage, s.review_version, s.moderation_message_id, s.public_message_id, s.reviewed_by,
		       s.reviewed_at, s.created_at, s.updated_at,
		       (SELECT COUNT(*) FROM submission_parts p WHERE p.submission_id = s.id),
		       (SELECT COUNT(*) FROM attachments a WHERE a.submission_id = s.id)
		FROM submissions s
		WHERE s.author_id = $1`
	arguments := []any{authorID}
	if len(statuses) > 0 {
		values := make([]string, 0, len(statuses))
		for _, status := range statuses {
			values = append(values, string(status))
		}
		query += ` AND s.status::text = ANY($2::text[])`
		arguments = append(arguments, values)
	}
	query += ` ORDER BY s.updated_at DESC, s.created_at DESC`
	rows, err := store.pool.Query(ctx, query, arguments...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Submission, 0)
	for rows.Next() {
		submission, err := scanSubmission(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, submission)
	}
	return items, rows.Err()
}

func (store *PostgresStore) GetOwnedDetail(ctx context.Context, submissionID, authorID string) (SubmissionDetail, error) {
	submission, err := scanSubmission(store.pool.QueryRow(ctx, `
		SELECT s.id, s.reference, s.guild_id, s.author_id, s.author_tag, s.origin, s.title, s.embed_color, s.status::text,
		       s.draft_stage, s.review_version, s.moderation_message_id, s.public_message_id, s.reviewed_by,
		       s.reviewed_at, s.created_at, s.updated_at,
		       (SELECT COUNT(*) FROM submission_parts p WHERE p.submission_id = s.id),
		       (SELECT COUNT(*) FROM attachments a WHERE a.submission_id = s.id)
		FROM submissions s WHERE s.id = $1 AND s.author_id = $2
	`, submissionID, authorID))
	if errors.Is(err, pgx.ErrNoRows) {
		return SubmissionDetail{}, ErrNotFound
	}
	if err != nil {
		return SubmissionDetail{}, err
	}
	return store.loadDetail(ctx, submission)
}

func (store *PostgresStore) GetOwnedAttachment(ctx context.Context, submissionID, authorID, attachmentID string) (Attachment, string, error) {
	var attachment Attachment
	var storageKey string
	err := store.pool.QueryRow(ctx, `
		SELECT a.id, a.original_name, a.safe_name, a.detected_mime, a.size_bytes, a.created_at, a.storage_key
		FROM attachments a
		JOIN submissions s ON s.id = a.submission_id
		WHERE a.id = $1 AND a.submission_id = $2 AND s.author_id = $3
	`, attachmentID, submissionID, authorID).Scan(
		&attachment.ID, &attachment.OriginalName, &attachment.SafeName, &attachment.Mime, &attachment.SizeBytes, &attachment.CreatedAt, &storageKey,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return Attachment{}, "", ErrNotFound
	}
	if err != nil {
		return Attachment{}, "", err
	}
	return attachment, storageKey, nil
}

func (store *PostgresStore) loadDetail(ctx context.Context, submission Submission) (SubmissionDetail, error) {
	parts, err := store.pool.Query(ctx, `
		SELECT id, content, ordinal, created_at FROM submission_parts
		WHERE submission_id = $1 ORDER BY ordinal
	`, submission.ID)
	if err != nil {
		return SubmissionDetail{}, err
	}
	defer parts.Close()
	detail := SubmissionDetail{Submission: submission, Parts: make([]TextPart, 0), Attachments: make([]Attachment, 0), AuditEvents: make([]AuditEvent, 0)}
	for parts.Next() {
		var part TextPart
		if err := parts.Scan(&part.ID, &part.Content, &part.Ordinal, &part.CreatedAt); err != nil {
			return SubmissionDetail{}, err
		}
		detail.Parts = append(detail.Parts, part)
	}
	if err := parts.Err(); err != nil {
		return SubmissionDetail{}, err
	}
	attachments, err := store.pool.Query(ctx, `
		SELECT id, original_name, safe_name, detected_mime, size_bytes, ordinal, created_at FROM attachments
		WHERE submission_id = $1 ORDER BY ordinal
	`, submission.ID)
	if err != nil {
		return SubmissionDetail{}, err
	}
	defer attachments.Close()
	for attachments.Next() {
		var attachment Attachment
		if err := attachments.Scan(&attachment.ID, &attachment.OriginalName, &attachment.SafeName, &attachment.Mime, &attachment.SizeBytes, &attachment.Ordinal, &attachment.CreatedAt); err != nil {
			return SubmissionDetail{}, err
		}
		detail.Attachments = append(detail.Attachments, attachment)
	}
	if err := attachments.Err(); err != nil {
		return SubmissionDetail{}, err
	}
	auditEvents, err := store.pool.Query(ctx, `
		SELECT event_type, created_at FROM audit_events
		WHERE submission_id = $1 ORDER BY created_at ASC, id ASC
	`, submission.ID)
	if err != nil {
		return SubmissionDetail{}, err
	}
	defer auditEvents.Close()
	for auditEvents.Next() {
		var event AuditEvent
		if err := auditEvents.Scan(&event.EventType, &event.CreatedAt); err != nil {
			return SubmissionDetail{}, err
		}
		detail.AuditEvents = append(detail.AuditEvents, event)
	}
	if err := auditEvents.Err(); err != nil {
		return SubmissionDetail{}, err
	}
	return detail, nil
}

func (store *PostgresStore) CreateDraft(ctx context.Context, user User, guildID string) (Submission, error) {
	id, err := newUUID()
	if err != nil {
		return Submission{}, err
	}
	reference, err := newReference()
	if err != nil {
		return Submission{}, err
	}
	transaction, err := store.pool.Begin(ctx)
	if err != nil {
		return Submission{}, err
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	submission, err := scanSubmission(transaction.QueryRow(ctx, `
		INSERT INTO submissions (id, reference, guild_id, author_id, author_tag, origin)
		VALUES ($1, $2, $3, $4, $5, 'WEB_PORTAL')
		RETURNING id, reference, guild_id, author_id, author_tag, origin, title, embed_color, status::text, draft_stage,
		          review_version, moderation_message_id, public_message_id, reviewed_by, reviewed_at, created_at,
		          updated_at, 0::bigint, 0::bigint
	`, id, reference, guildID, user.ID, user.Tag))
	if err != nil {
		return Submission{}, err
	}
	if err := audit(ctx, transaction, id, "USER", user.ID, "WEB_DRAFT_CREATED", map[string]any{"reference": reference}); err != nil {
		return Submission{}, err
	}
	if err := transaction.Commit(ctx); err != nil {
		return Submission{}, err
	}
	return submission, nil
}

func (store *PostgresStore) UpdateDraft(ctx context.Context, submissionID, authorID string, input UpdateDraftInput) (SubmissionDetail, error) {
	transaction, err := store.pool.Begin(ctx)
	if err != nil {
		return SubmissionDetail{}, err
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	var status SubmissionStatus
	err = transaction.QueryRow(ctx, `SELECT status::text FROM submissions WHERE id = $1 AND author_id = $2 FOR UPDATE`, submissionID, authorID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return SubmissionDetail{}, ErrNotFound
	}
	if err != nil {
		return SubmissionDetail{}, err
	}
	if status != StatusDraft {
		return SubmissionDetail{}, ErrInvalidState
	}
	title := strings.TrimSpace(input.Title)
	embedColor, validColor := NormalizeEmbedColor(input.EmbedColor)
	if !validColor {
		return SubmissionDetail{}, ErrInvalidState
	}
	if _, err := transaction.Exec(ctx, `DELETE FROM submission_parts WHERE submission_id = $1`, submissionID); err != nil {
		return SubmissionDetail{}, err
	}
	ordinal := 0
	for _, item := range input.Parts {
		content := strings.TrimSpace(item.Content)
		if content == "" {
			continue
		}
		ordinal++
		partID, err := newUUID()
		if err != nil {
			return SubmissionDetail{}, err
		}
		sourceID := "web:part:" + partID
		if _, err := transaction.Exec(ctx, `
			INSERT INTO submission_parts (id, submission_id, discord_message_id, origin, source_id, content, ordinal)
			VALUES ($1, $2, $3, 'WEB_PORTAL', $3, $4, $5)
		`, partID, submissionID, sourceID, content, ordinal); err != nil {
			return SubmissionDetail{}, err
		}
	}
	var attachmentCount int
	if err := transaction.QueryRow(ctx, `SELECT COUNT(*) FROM attachments WHERE submission_id = $1`, submissionID).Scan(&attachmentCount); err != nil {
		return SubmissionDetail{}, err
	}
	stage := draftStage(title, ordinal, attachmentCount)
	if _, err := transaction.Exec(ctx, `
		UPDATE submissions SET title = NULLIF($1, ''), draft_stage = $2, embed_color = $3, updated_at = NOW()
		WHERE id = $4
	`, title, stage, embedColor, submissionID); err != nil {
		return SubmissionDetail{}, err
	}
	if err := audit(ctx, transaction, submissionID, "USER", authorID, "WEB_DRAFT_UPDATED", map[string]any{"textParts": ordinal, "embedColor": embedColor}); err != nil {
		return SubmissionDetail{}, err
	}
	if err := transaction.Commit(ctx); err != nil {
		return SubmissionDetail{}, err
	}
	return store.GetOwnedDetail(ctx, submissionID, authorID)
}

func (store *PostgresStore) AttachUploaded(ctx context.Context, submissionID, authorID string, asset UploadedAsset, expiresAt time.Time, maximumFiles int, maximumTotalBytes int64) (Attachment, error) {
	if !IsAllowedImageMime(asset.Mime) {
		return Attachment{}, ErrUnsupportedAttachment
	}
	transaction, err := store.pool.Begin(ctx)
	if err != nil {
		return Attachment{}, err
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	var status SubmissionStatus
	var title string
	var textPartCount int
	err = transaction.QueryRow(ctx, `
		SELECT status::text, COALESCE(title, ''), (SELECT COUNT(*) FROM submission_parts WHERE submission_id = submissions.id)
		FROM submissions WHERE id = $1 AND author_id = $2 FOR UPDATE
	`, submissionID, authorID).Scan(&status, &title, &textPartCount)
	if errors.Is(err, pgx.ErrNoRows) {
		return Attachment{}, ErrNotFound
	}
	if err != nil {
		return Attachment{}, err
	}
	if status != StatusDraft {
		return Attachment{}, ErrInvalidState
	}
	var existing int
	var existingBytes int64
	if err := transaction.QueryRow(ctx, `SELECT COUNT(*), COALESCE(SUM(size_bytes), 0) FROM attachments WHERE submission_id = $1`, submissionID).Scan(&existing, &existingBytes); err != nil {
		return Attachment{}, err
	}
	if existing >= maximumFiles {
		return Attachment{}, ErrAttachmentLimit
	}
	if asset.SizeBytes > maximumTotalBytes || existingBytes > maximumTotalBytes-asset.SizeBytes {
		return Attachment{}, ErrAttachmentTotalLimit
	}
	var nextOrdinal int
	if err := transaction.QueryRow(ctx, `SELECT COALESCE(MAX(ordinal), 0) + 1 FROM attachments WHERE submission_id = $1`, submissionID).Scan(&nextOrdinal); err != nil {
		return Attachment{}, err
	}
	attachmentID, err := newUUID()
	if err != nil {
		return Attachment{}, err
	}
	sourceID := "web:upload:" + asset.ID
	var attachment Attachment
	err = transaction.QueryRow(ctx, `
		INSERT INTO attachments (id, submission_id, source_message_id, origin, source_id, original_name, safe_name,
		                         declared_mime, detected_mime, size_bytes, sha256, storage_key, scan_status, ordinal)
		VALUES ($1, $2, $3, 'WEB_PORTAL', $3, $4, $5, $6, $6, $7, $8, $9, 'CLEAN', $10)
		RETURNING id, original_name, safe_name, detected_mime, size_bytes, ordinal, created_at
	`, attachmentID, submissionID, sourceID, asset.OriginalName, asset.SafeName, asset.Mime, asset.SizeBytes, asset.SHA256, asset.StorageKey, nextOrdinal).Scan(
		&attachment.ID, &attachment.OriginalName, &attachment.SafeName, &attachment.Mime, &attachment.SizeBytes, &attachment.Ordinal, &attachment.CreatedAt,
	)
	if err != nil {
		return Attachment{}, err
	}
	if _, err := transaction.Exec(ctx, `
		INSERT INTO portal_uploads (id, submission_id, attachment_id, storage_key, original_name, detected_mime, size_bytes, sha256, scan_status, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'CLEAN', $9)
	`, asset.ID, submissionID, attachmentID, asset.StorageKey, asset.OriginalName, asset.Mime, asset.SizeBytes, asset.SHA256, expiresAt); err != nil {
		return Attachment{}, err
	}
	if _, err := transaction.Exec(ctx, `
		UPDATE submissions SET draft_stage = $1, updated_at = NOW() WHERE id = $2
	`, draftStage(title, textPartCount, existing+1), submissionID); err != nil {
		return Attachment{}, err
	}
	if err := audit(ctx, transaction, submissionID, "USER", authorID, "WEB_ATTACHMENT_ADDED", map[string]any{"attachmentID": attachmentID}); err != nil {
		return Attachment{}, err
	}
	if err := transaction.Commit(ctx); err != nil {
		return Attachment{}, err
	}
	return attachment, nil
}

func (store *PostgresStore) ReorderAttachments(ctx context.Context, submissionID, authorID string, attachmentIDs []string) (SubmissionDetail, error) {
	transaction, err := store.pool.Begin(ctx)
	if err != nil {
		return SubmissionDetail{}, err
	}
	defer func() { _ = transaction.Rollback(ctx) }()

	var status SubmissionStatus
	err = transaction.QueryRow(ctx, `SELECT status::text FROM submissions WHERE id = $1 AND author_id = $2 FOR UPDATE`, submissionID, authorID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return SubmissionDetail{}, ErrNotFound
	}
	if err != nil {
		return SubmissionDetail{}, err
	}
	if status != StatusDraft {
		return SubmissionDetail{}, ErrInvalidState
	}

	rows, err := transaction.Query(ctx, `SELECT id FROM attachments WHERE submission_id = $1 ORDER BY ordinal FOR UPDATE`, submissionID)
	if err != nil {
		return SubmissionDetail{}, err
	}
	defer rows.Close()
	current := make(map[string]struct{})
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return SubmissionDetail{}, err
		}
		current[id] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return SubmissionDetail{}, err
	}
	if len(current) != len(attachmentIDs) {
		return SubmissionDetail{}, ErrInvalidState
	}
	for _, attachmentID := range attachmentIDs {
		if _, found := current[attachmentID]; !found {
			return SubmissionDetail{}, ErrInvalidState
		}
		delete(current, attachmentID)
	}
	if len(current) != 0 {
		return SubmissionDetail{}, ErrInvalidState
	}

	// Move every current ordinal out of the target range before assigning the
	// requested order, so the unique per-submission constraint is never crossed.
	if _, err := transaction.Exec(ctx, `UPDATE attachments SET ordinal = ordinal + $2 WHERE submission_id = $1`, submissionID, len(attachmentIDs)+1); err != nil {
		return SubmissionDetail{}, err
	}
	for ordinal, attachmentID := range attachmentIDs {
		result, err := transaction.Exec(ctx, `UPDATE attachments SET ordinal = $1 WHERE id = $2 AND submission_id = $3`, ordinal+1, attachmentID, submissionID)
		if err != nil {
			return SubmissionDetail{}, err
		}
		if result.RowsAffected() != 1 {
			return SubmissionDetail{}, ErrInvalidState
		}
	}
	if _, err := transaction.Exec(ctx, `UPDATE submissions SET updated_at = NOW() WHERE id = $1`, submissionID); err != nil {
		return SubmissionDetail{}, err
	}
	if err := audit(ctx, transaction, submissionID, "USER", authorID, "WEB_ATTACHMENTS_REORDERED", map[string]any{"attachmentCount": len(attachmentIDs)}); err != nil {
		return SubmissionDetail{}, err
	}
	if err := transaction.Commit(ctx); err != nil {
		return SubmissionDetail{}, err
	}
	return store.GetOwnedDetail(ctx, submissionID, authorID)
}

func (store *PostgresStore) RemoveAttachment(ctx context.Context, submissionID, authorID, attachmentID string) (string, error) {
	transaction, err := store.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	var storageKey string
	err = transaction.QueryRow(ctx, `
		SELECT a.storage_key FROM attachments a
		JOIN submissions s ON s.id = a.submission_id
		WHERE a.id = $1 AND a.submission_id = $2 AND s.author_id = $3 AND s.status = 'DRAFT'
		FOR UPDATE OF a, s
	`, attachmentID, submissionID, authorID).Scan(&storageKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if _, err := transaction.Exec(ctx, `DELETE FROM attachments WHERE id = $1`, attachmentID); err != nil {
		return "", err
	}
	var title string
	var textPartCount, attachmentCount int
	if err := transaction.QueryRow(ctx, `
		SELECT COALESCE(title, ''),
		       (SELECT COUNT(*) FROM submission_parts WHERE submission_id = $1),
		       (SELECT COUNT(*) FROM attachments WHERE submission_id = $1)
		FROM submissions WHERE id = $1
	`, submissionID).Scan(&title, &textPartCount, &attachmentCount); err != nil {
		return "", err
	}
	if _, err := transaction.Exec(ctx, `UPDATE submissions SET draft_stage = $1, updated_at = NOW() WHERE id = $2`, draftStage(title, textPartCount, attachmentCount), submissionID); err != nil {
		return "", err
	}
	if err := audit(ctx, transaction, submissionID, "USER", authorID, "WEB_ATTACHMENT_REMOVED", map[string]any{"attachmentID": attachmentID}); err != nil {
		return "", err
	}
	if err := transaction.Commit(ctx); err != nil {
		return "", err
	}
	return storageKey, nil
}

func (store *PostgresStore) CancelDraft(ctx context.Context, submissionID, authorID string) error {
	transaction, err := store.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	command, err := transaction.Exec(ctx, `
		UPDATE submissions SET status = 'CANCELLED', draft_stage = 'COMPLETE', updated_at = NOW()
		WHERE id = $1 AND author_id = $2 AND status = 'DRAFT'
	`, submissionID, authorID)
	if err != nil {
		return err
	}
	if command.RowsAffected() != 1 {
		return ErrNotFound
	}
	if err := enqueue(ctx, transaction, submissionID, "PURGE_CANCELLED_CONTENT", "cancelled-content:"+submissionID); err != nil {
		return err
	}
	if err := audit(ctx, transaction, submissionID, "USER", authorID, "WEB_DRAFT_CANCELLED", map[string]any{}); err != nil {
		return err
	}
	return transaction.Commit(ctx)
}

func (store *PostgresStore) SubmitDraft(ctx context.Context, submissionID, authorID string) (Submission, bool, error) {
	transaction, err := store.pool.Begin(ctx)
	if err != nil {
		return Submission{}, false, err
	}
	defer func() { _ = transaction.Rollback(ctx) }()
	submission, err := scanSubmission(transaction.QueryRow(ctx, `
		SELECT s.id, s.reference, s.guild_id, s.author_id, s.author_tag, s.origin, s.title, s.embed_color, s.status::text,
		       s.draft_stage, s.review_version, s.moderation_message_id, s.public_message_id, s.reviewed_by,
		       s.reviewed_at, s.created_at, s.updated_at,
		       (SELECT COUNT(*) FROM submission_parts p WHERE p.submission_id = s.id),
		       (SELECT COUNT(*) FROM attachments a WHERE a.submission_id = s.id)
		FROM submissions s WHERE s.id = $1 AND s.author_id = $2 FOR UPDATE
	`, submissionID, authorID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Submission{}, false, ErrNotFound
	}
	if err != nil {
		return Submission{}, false, err
	}
	if submission.Status != StatusDraft {
		if err := transaction.Commit(ctx); err != nil {
			return Submission{}, false, err
		}
		return submission, true, nil
	}
	if submission.Title == nil || strings.TrimSpace(*submission.Title) == "" || (submission.TextPartCount+submission.AttachmentCount) == 0 {
		return Submission{}, false, ErrInvalidState
	}
	var unsupportedAttachmentCount int
	if err := transaction.QueryRow(ctx, `
		SELECT COUNT(*) FROM attachments
		WHERE submission_id = $1 AND detected_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif')
	`, submissionID).Scan(&unsupportedAttachmentCount); err != nil {
		return Submission{}, false, err
	}
	if unsupportedAttachmentCount > 0 {
		return Submission{}, false, ErrUnsupportedAttachment
	}
	var text string
	if err := transaction.QueryRow(ctx, `
		SELECT COALESCE(string_agg(content, E'\n\n' ORDER BY ordinal), '')
		FROM submission_parts WHERE submission_id = $1
	`, submissionID).Scan(&text); err != nil {
		return Submission{}, false, err
	}
	if utf16Length(text) > DiscordMaxEmbedDescriptionUTF16 {
		return Submission{}, false, ErrDiscordTextLimit
	}
	var attachmentCount int
	var attachmentBytes int64
	if err := transaction.QueryRow(ctx, `
		SELECT COUNT(*), COALESCE(SUM(size_bytes), 0)
		FROM attachments WHERE submission_id = $1
	`, submissionID).Scan(&attachmentCount, &attachmentBytes); err != nil {
		return Submission{}, false, err
	}
	if attachmentCount > DiscordMaxAttachmentsPerMessage {
		return Submission{}, false, ErrAttachmentLimit
	}
	if attachmentBytes > DiscordMaxTotalAttachmentBytes {
		return Submission{}, false, ErrAttachmentTotalLimit
	}
	submission, err = scanSubmission(transaction.QueryRow(ctx, `
		UPDATE submissions SET status = 'IN_REVIEW', draft_stage = 'COMPLETE', review_version = review_version + 1, updated_at = NOW()
		WHERE id = $1
		RETURNING id, reference, guild_id, author_id, author_tag, origin, title, embed_color, status::text, draft_stage,
		          review_version, moderation_message_id, public_message_id, reviewed_by, reviewed_at, created_at,
		          updated_at,
		          (SELECT COUNT(*) FROM submission_parts p WHERE p.submission_id = submissions.id),
		          (SELECT COUNT(*) FROM attachments a WHERE a.submission_id = submissions.id)
	`, submissionID))
	if err != nil {
		return Submission{}, false, err
	}
	if err := enqueue(ctx, transaction, submissionID, "NOTIFY_SUBMITTED", "submission-notice:"+submissionID); err != nil {
		return Submission{}, false, err
	}
	if err := enqueue(ctx, transaction, submissionID, "SEND_MODERATION_CARD", "moderation-card:"+submissionID); err != nil {
		return Submission{}, false, err
	}
	if err := audit(ctx, transaction, submissionID, "USER", authorID, "WEB_SUBMITTED_FOR_REVIEW", map[string]any{"reference": submission.Reference}); err != nil {
		return Submission{}, false, err
	}
	if err := transaction.Commit(ctx); err != nil {
		return Submission{}, false, err
	}
	return submission, false, nil
}

func scanSubmission(row pgx.Row) (Submission, error) {
	var submission Submission
	var textPartCount, attachmentCount int64
	err := row.Scan(
		&submission.ID, &submission.Reference, &submission.GuildID, &submission.AuthorID, &submission.AuthorTag,
		&submission.Origin, &submission.Title, &submission.EmbedColor, &submission.Status, &submission.DraftStage, &submission.ReviewVersion,
		&submission.ModerationMessageID, &submission.PublicMessageID, &submission.ReviewedBy, &submission.ReviewedAt,
		&submission.CreatedAt, &submission.UpdatedAt, &textPartCount, &attachmentCount,
	)
	if err != nil {
		return Submission{}, err
	}
	submission.TextPartCount = int(textPartCount)
	submission.AttachmentCount = int(attachmentCount)
	return submission, nil
}

func enqueue(ctx context.Context, transaction pgx.Tx, submissionID, jobType, dedupeKey string) error {
	id, err := newUUID()
	if err != nil {
		return err
	}
	_, err = transaction.Exec(ctx, `
		INSERT INTO outbox_jobs (id, type, submission_id, dedupe_key, payload)
		VALUES ($1, $2, $3, $4, '{}'::jsonb) ON CONFLICT (dedupe_key) DO NOTHING
	`, id, jobType, submissionID, dedupeKey)
	return err
}

func audit(ctx context.Context, transaction pgx.Tx, submissionID, actorType, actorID, eventType string, metadata map[string]any) error {
	id, err := newUUID()
	if err != nil {
		return err
	}
	_, err = transaction.Exec(ctx, `
		INSERT INTO audit_events (id, submission_id, actor_type, actor_id, event_type, metadata)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, id, submissionID, actorType, actorID, eventType, metadata)
	return err
}

func newUUID() (string, error) {
	bytes := make([]byte, 16)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	bytes[6] = (bytes[6] & 0x0f) | 0x40
	bytes[8] = (bytes[8] & 0x3f) | 0x80
	return fmt.Sprintf("%s-%s-%s-%s-%s", hex.EncodeToString(bytes[0:4]), hex.EncodeToString(bytes[4:6]), hex.EncodeToString(bytes[6:8]), hex.EncodeToString(bytes[8:10]), hex.EncodeToString(bytes[10:16])), nil
}

func newReference() (string, error) {
	bytes := make([]byte, 6)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return fmt.Sprintf("M-%d-%s", time.Now().UTC().Year(), strings.ToUpper(hex.EncodeToString(bytes))), nil
}

func draftStage(title string, textPartCount, attachmentCount int) string {
	if strings.TrimSpace(title) == "" {
		return "TITLE"
	}
	if textPartCount+attachmentCount > 0 {
		return "COMPLETE"
	}
	return "CONTENT"
}
