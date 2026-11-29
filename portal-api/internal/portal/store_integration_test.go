package portal

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"
)

func TestPostgresStorePortalLifecycle(t *testing.T) {
	databaseURL := os.Getenv("PORTAL_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("PORTAL_TEST_DATABASE_URL is not configured")
	}
	ctx := context.Background()
	store, err := NewPostgresStore(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	user := User{ID: "portal-integration-user", Tag: "Portal Test"}
	first, err := store.CreateDraft(ctx, user, "portal-integration-guild")
	if err != nil {
		t.Fatal(err)
	}
	second, err := store.CreateDraft(ctx, user, "portal-integration-guild")
	if err != nil {
		t.Fatal(err)
	}
	if first.ID == second.ID || first.Origin != OriginWebPortal || second.Origin != OriginWebPortal {
		t.Fatalf("web portal drafts were not created independently: %#v / %#v", first, second)
	}
	detail, err := store.UpdateDraft(ctx, first.ID, user.ID, UpdateDraftInput{
		Title: "Integration im Winter",
		Parts: []DraftPartInput{{Content: "Der erste Teil."}, {Content: "Der zweite Teil."}},
	})
	if err != nil || len(detail.Parts) != 2 || len(detail.AuditEvents) == 0 || !detail.ReadyToSubmit() {
		t.Fatalf("draft was not updated correctly: %#v (%v)", detail, err)
	}
	firstAsset := UploadedAsset{
		ID: "3d7e2310-4bd5-47e3-a44c-0ef46f1cd920", StorageKey: "integration/first.png", OriginalName: "first.png",
		SafeName: "first.png", Mime: "image/png", SizeBytes: 12, SHA256: "a",
	}
	attachment, err := store.AttachUploaded(ctx, first.ID, user.ID, firstAsset, time.Now().Add(time.Hour), 10, DiscordMaxTotalAttachmentBytes)
	if err != nil {
		t.Fatal(err)
	}
	removedKey, err := store.RemoveAttachment(ctx, first.ID, user.ID, attachment.ID)
	if err != nil || removedKey != firstAsset.StorageKey {
		t.Fatalf("attachment removal failed: key=%q err=%v", removedKey, err)
	}
	secondAsset := UploadedAsset{
		ID: "f145d647-8406-4134-a9dd-3452b0753a8a", StorageKey: "integration/second.gif", OriginalName: "second.gif",
		SafeName: "second.gif", Mime: "image/gif", SizeBytes: 16, SHA256: "b",
	}
	if _, err := store.AttachUploaded(ctx, first.ID, user.ID, secondAsset, time.Now().Add(time.Hour), 10, DiscordMaxTotalAttachmentBytes); err != nil {
		t.Fatal(err)
	}
	unsupportedAsset := UploadedAsset{
		ID: "9b89b1d2-8f4d-4d6f-9f25-5b8b13ae7d04", StorageKey: "integration/unsupported.pdf", OriginalName: "unsupported.pdf",
		SafeName: "unsupported.pdf", Mime: "application/pdf", SizeBytes: 16, SHA256: "c",
	}
	if _, err := store.AttachUploaded(ctx, first.ID, user.ID, unsupportedAsset, time.Now().Add(time.Hour), 10, DiscordMaxTotalAttachmentBytes); !errors.Is(err, ErrUnsupportedAttachment) {
		t.Fatalf("PDF attachment = %v, want ErrUnsupportedAttachment", err)
	}
	submitted, alreadySubmitted, err := store.SubmitDraft(ctx, first.ID, user.ID)
	if err != nil || alreadySubmitted || submitted.Status != StatusInReview {
		t.Fatalf("submission transition failed: %#v already=%t err=%v", submitted, alreadySubmitted, err)
	}
	if _, alreadySubmitted, err := store.SubmitDraft(ctx, first.ID, user.ID); err != nil || !alreadySubmitted {
		t.Fatalf("submit was not idempotent: already=%t err=%v", alreadySubmitted, err)
	}
	var jobs int
	if err := store.pool.QueryRow(ctx, `SELECT COUNT(*) FROM outbox_jobs WHERE submission_id = $1 AND type = 'SEND_MODERATION_CARD'`, first.ID).Scan(&jobs); err != nil || jobs != 1 {
		t.Fatalf("expected one moderation outbox job, got %d (%v)", jobs, err)
	}
	if err := store.pool.QueryRow(ctx, `SELECT COUNT(*) FROM outbox_jobs WHERE submission_id = $1 AND type = 'NOTIFY_SUBMITTED'`, first.ID).Scan(&jobs); err != nil || jobs != 1 {
		t.Fatalf("expected one received-notification outbox job, got %d (%v)", jobs, err)
	}
}
