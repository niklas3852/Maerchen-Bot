package portal

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"
)

type fakeStore struct {
	attemptStateHash string
	attemptVerifier  string
	attemptReturn    string
	session          Session
	sessionHash      string
	statuses         []SubmissionStatus
	detail           SubmissionDetail
	asset            UploadedAsset
}

func (store *fakeStore) CreateOAuthAttempt(_ context.Context, stateHash, verifier, returnPath string, _ time.Time) error {
	store.attemptStateHash, store.attemptVerifier, store.attemptReturn = stateHash, verifier, returnPath
	return nil
}
func (store *fakeStore) ConsumeOAuthAttempt(context.Context, string) (OAuthAttempt, error) {
	return OAuthAttempt{}, ErrNotFound
}
func (store *fakeStore) CreateSession(context.Context, string, User, string, time.Time) error {
	return nil
}
func (store *fakeStore) FindSession(_ context.Context, hash string) (Session, error) {
	if hash != store.sessionHash {
		return Session{}, ErrNotFound
	}
	return store.session, nil
}
func (store *fakeStore) DeleteSession(context.Context, string) error { return nil }
func (store *fakeStore) ListSubmissions(_ context.Context, _ string, statuses []SubmissionStatus) ([]Submission, error) {
	store.statuses = statuses
	return []Submission{store.detail.Submission}, nil
}
func (store *fakeStore) GetOwnedDetail(_ context.Context, _ string, _ string) (SubmissionDetail, error) {
	return store.detail, nil
}
func (store *fakeStore) CreateDraft(context.Context, User, string) (Submission, error) {
	return store.detail.Submission, nil
}
func (store *fakeStore) UpdateDraft(context.Context, string, string, UpdateDraftInput) (SubmissionDetail, error) {
	return store.detail, nil
}
func (store *fakeStore) AttachUploaded(_ context.Context, _ string, _ string, asset UploadedAsset, _ time.Time, _ int) (Attachment, error) {
	store.asset = asset
	return Attachment{ID: "attachment-1", OriginalName: asset.OriginalName, SafeName: asset.SafeName, Mime: asset.Mime, SizeBytes: asset.SizeBytes}, nil
}
func (store *fakeStore) RemoveAttachment(context.Context, string, string, string) (string, error) {
	return "object-key", nil
}
func (store *fakeStore) CancelDraft(context.Context, string, string) error { return nil }
func (store *fakeStore) SubmitDraft(context.Context, string, string) (Submission, bool, error) {
	return store.detail.Submission, false, nil
}

type fakeBlobStore struct{ body []byte }

func (store *fakeBlobStore) Put(_ context.Context, _ string, body io.Reader, _ string) error {
	var err error
	store.body, err = io.ReadAll(body)
	if err != nil {
		return err
	}
	return nil
}
func (store *fakeBlobStore) Delete(context.Context, string) error { return nil }

type fakeScanner struct{ calls int }

func (scanner *fakeScanner) Scan(_ context.Context, body io.Reader) error {
	scanner.calls++
	_, err := io.Copy(io.Discard, body)
	return err
}

func testServer(store *fakeStore, blobs *fakeBlobStore, scanner *fakeScanner) *Server {
	return NewServer(Config{
		DiscordClientID: "123456789", DiscordClientSecret: "oauth-secret", DiscordRedirectURI: "http://127.0.0.1:8080/auth/discord/callback",
		DiscordGuildID: "guild", PublicChannelID: "public", SessionTTL: time.Hour, LoginTTL: 10 * time.Minute,
		MaxFileBytes: 1024 * 1024, MaxFilesPerSubmission: 10, MaxSubmissionCharacters: 12_000,
	}, store, blobs, scanner, nil, nil)
}

func seededStore() *fakeStore {
	title := "Winterpost"
	return &fakeStore{
		sessionHash: HashToken("valid-session"),
		session:     Session{User: User{ID: "discord-user", Tag: "Winterfeder"}, CSRFToken: "csrf-value", ExpiresAt: time.Now().Add(time.Hour)},
		detail:      SubmissionDetail{Submission: Submission{ID: "submission-1", Reference: "M-2026-TEST", AuthorID: "discord-user", AuthorTag: "Winterfeder", Origin: OriginWebPortal, Title: &title, Status: StatusDraft, DraftStage: "CONTENT"}},
	}
}

func authenticatedRequest(method, path string) *http.Request {
	request := httptest.NewRequest(method, path, nil)
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: "valid-session"})
	return request
}

func TestLoginStartStoresStateAndRedirectsToDiscord(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/auth/discord/start?returnTo=/einsendungen", nil)

	server.ServeHTTP(response, request)

	if response.Code != http.StatusFound || store.attemptStateHash == "" || store.attemptVerifier == "" || store.attemptReturn != "/einsendungen" {
		t.Fatalf("unexpected login start response: status=%d store=%#v", response.Code, store)
	}
	location, err := url.Parse(response.Header().Get("Location"))
	if err != nil || location.Host != "discord.com" || location.Query().Get("scope") != "identify" {
		t.Fatalf("unexpected OAuth redirect: %q (%v)", response.Header().Get("Location"), err)
	}
	if HashToken(location.Query().Get("state")) != store.attemptStateHash {
		t.Fatal("stored state is not the hash of the browser state")
	}
}

func TestAPIBindsSessionAndCSRFToEveryWrite(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})

	me := httptest.NewRecorder()
	server.ServeHTTP(me, authenticatedRequest(http.MethodGet, "/api/me"))
	if me.Code != http.StatusOK || !bytes.Contains(me.Body.Bytes(), []byte("Winterfeder")) || !bytes.Contains(me.Body.Bytes(), []byte("csrf-value")) {
		t.Fatalf("unexpected /api/me response: %d %s", me.Code, me.Body.String())
	}

	write := httptest.NewRecorder()
	server.ServeHTTP(write, authenticatedRequest(http.MethodPost, "/api/submissions"))
	if write.Code != http.StatusForbidden {
		t.Fatalf("expected CSRF rejection, got %d", write.Code)
	}

	list := httptest.NewRecorder()
	request := authenticatedRequest(http.MethodGet, "/api/submissions?status=DRAFT")
	server.ServeHTTP(list, request)
	if list.Code != http.StatusOK || len(store.statuses) != 1 || store.statuses[0] != StatusDraft {
		t.Fatalf("unexpected list response: %d %#v", list.Code, store.statuses)
	}
}

func TestUploadRequiresSessionCSRFAndScansBeforePersisting(t *testing.T) {
	store := seededStore()
	blobs := &fakeBlobStore{}
	scanner := &fakeScanner{}
	server := testServer(store, blobs, scanner)
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	file, err := writer.CreateFormFile("file", "laterne.png")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = file.Write([]byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3})
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/submissions/submission-1/uploads", body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: "valid-session"})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusCreated || scanner.calls != 1 || len(blobs.body) == 0 || store.asset.Mime != "image/png" {
		t.Fatalf("unexpected upload result: status=%d scanner=%d asset=%#v", response.Code, scanner.calls, store.asset)
	}
	var attachment Attachment
	if err := json.Unmarshal(response.Body.Bytes(), &attachment); err != nil || attachment.SafeName != "laterne.png" {
		t.Fatalf("unexpected upload response: %s (%v)", response.Body.String(), err)
	}
}

func TestUploadRejectsLockedDraftBeforeScanning(t *testing.T) {
	store := seededStore()
	store.detail.Status = StatusInReview
	store.detail.DraftStage = "COMPLETE"
	blobs := &fakeBlobStore{}
	scanner := &fakeScanner{}
	server := testServer(store, blobs, scanner)
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	file, err := writer.CreateFormFile("file", "laterne.png")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = file.Write([]byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3})
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/submissions/submission-1/uploads", body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: "valid-session"})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusConflict || scanner.calls != 0 || len(blobs.body) != 0 {
		t.Fatalf("locked draft reached upload pipeline: status=%d scans=%d", response.Code, scanner.calls)
	}
}

func TestSubmitRequiresAnIdempotencyKey(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	request := authenticatedRequest(http.MethodPost, "/api/submissions/submission-1/submit")
	request.Header.Set("X-CSRF-Token", "csrf-value")
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected an idempotency-key rejection, got %d", response.Code)
	}
}

func TestUnknownSessionNeverLeaksResourceState(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/submissions/submission-1", nil)
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: "wrong-session"})

	server.ServeHTTP(response, request)

	if response.Code != http.StatusUnauthorized {
		t.Fatalf("expected unauthorized response, got %d", response.Code)
	}
}

func TestPublishedDetailProvidesThePublicDiscordURL(t *testing.T) {
	store := seededStore()
	messageID := "public-message"
	store.detail.Status = StatusPublished
	store.detail.GuildID = "guild"
	store.detail.PublicMessageID = &messageID
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	response := httptest.NewRecorder()
	request := authenticatedRequest(http.MethodGet, "/api/submissions/submission-1")

	server.ServeHTTP(response, request)

	if response.Code != http.StatusOK || !bytes.Contains(response.Body.Bytes(), []byte("https://discord.com/channels/guild/public/public-message")) {
		t.Fatalf("published detail did not expose the expected public URL: %d %s", response.Code, response.Body.String())
	}
}
