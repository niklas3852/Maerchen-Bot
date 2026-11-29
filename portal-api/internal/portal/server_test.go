package portal

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

type fakeStore struct {
	attemptStateHash    string
	attemptVerifier     string
	attemptReturn       string
	session             Session
	sessionHash         string
	statuses            []SubmissionStatus
	detail              SubmissionDetail
	asset               UploadedAsset
	lastUpdate          UpdateDraftInput
	lastAttachmentOrder []string
	healthErr           error
	submitErr           error
	consumeErr          error
	oauthAttempt        OAuthAttempt
	consumeCalls        int
	sessionCreates      int
}

func (store *fakeStore) Health(context.Context) error { return store.healthErr }
func (store *fakeStore) CreateOAuthAttempt(_ context.Context, stateHash, verifier, returnPath string, _ time.Time) error {
	store.attemptStateHash, store.attemptVerifier, store.attemptReturn = stateHash, verifier, returnPath
	return nil
}
func (store *fakeStore) ConsumeOAuthAttempt(context.Context, string) (OAuthAttempt, error) {
	store.consumeCalls++
	if store.consumeErr != nil {
		return OAuthAttempt{}, store.consumeErr
	}
	return store.oauthAttempt, nil
}

func validPNG() []byte {
	return []byte{
		0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a,
		0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
		0, 0, 0, 13, 'I', 'D', 'A', 'T', 8, 215, 99, 248, 207, 192, 240, 31, 0, 5, 128, 2, 63, 73, 194, 247, 196,
		0, 0, 0, 0, 'I', 'E', 'N', 'D', 174, 66, 96, 130,
	}
}

func validAVIF() []byte {
	return []byte{
		0, 0, 0, 20, 'f', 't', 'y', 'p', 'a', 'v', 'i', 'f', 0, 0, 0, 0, 'm', 'i', 'f', '1',
		0, 0, 0, 48, 'm', 'e', 't', 'a', 0, 0, 0, 0,
		0, 0, 0, 36, 'i', 'p', 'r', 'p', 0, 0, 0, 28, 'i', 'p', 'c', 'o',
		0, 0, 0, 20, 'i', 's', 'p', 'e', 0, 0, 0, 0, 0, 0, 3, 32, 0, 0, 2, 88,
	}
}
func (store *fakeStore) CreateSession(context.Context, string, User, string, time.Time) error {
	store.sessionCreates++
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
func (store *fakeStore) GetOwnedAttachment(_ context.Context, _ string, _ string, attachmentID string) (Attachment, string, error) {
	for _, attachment := range store.detail.Attachments {
		if attachment.ID == attachmentID {
			return attachment, "object-key", nil
		}
	}
	return Attachment{}, "", ErrNotFound
}
func (store *fakeStore) CreateDraft(context.Context, User, string) (Submission, error) {
	return store.detail.Submission, nil
}
func (store *fakeStore) UpdateDraft(_ context.Context, _ string, _ string, input UpdateDraftInput) (SubmissionDetail, error) {
	store.lastUpdate = input
	return store.detail, nil
}
func (store *fakeStore) AttachUploaded(_ context.Context, _ string, _ string, asset UploadedAsset, _ time.Time, _ int, _ int64) (Attachment, error) {
	store.asset = asset
	return Attachment{ID: "attachment-1", OriginalName: asset.OriginalName, SafeName: asset.SafeName, Mime: asset.Mime, SizeBytes: asset.SizeBytes}, nil
}
func (store *fakeStore) ReorderAttachments(_ context.Context, _ string, _ string, attachmentIDs []string) (SubmissionDetail, error) {
	store.lastAttachmentOrder = append([]string(nil), attachmentIDs...)
	byID := make(map[string]Attachment, len(store.detail.Attachments))
	for _, attachment := range store.detail.Attachments {
		byID[attachment.ID] = attachment
	}
	attachments := make([]Attachment, 0, len(attachmentIDs))
	for ordinal, attachmentID := range attachmentIDs {
		attachment := byID[attachmentID]
		attachment.Ordinal = ordinal + 1
		attachments = append(attachments, attachment)
	}
	store.detail.Attachments = attachments
	return store.detail, nil
}
func (store *fakeStore) RemoveAttachment(context.Context, string, string, string) (string, error) {
	return "object-key", nil
}
func (store *fakeStore) CancelDraft(context.Context, string, string) error { return nil }
func (store *fakeStore) SubmitDraft(context.Context, string, string) (Submission, bool, error) {
	if store.submitErr != nil {
		return Submission{}, false, store.submitErr
	}
	return store.detail.Submission, false, nil
}

type fakeBlobStore struct {
	body      []byte
	healthErr error
}

func (store *fakeBlobStore) Health(context.Context) error { return store.healthErr }

func (store *fakeBlobStore) Put(_ context.Context, _ string, body io.Reader, _ string) error {
	var err error
	store.body, err = io.ReadAll(body)
	if err != nil {
		return err
	}
	return nil
}
func (store *fakeBlobStore) Open(context.Context, string) (io.ReadCloser, error) {
	return io.NopCloser(bytes.NewReader(store.body)), nil
}
func (store *fakeBlobStore) Delete(context.Context, string) error { return nil }

type fakeScanner struct {
	calls     int
	err       error
	healthErr error
}

func (scanner *fakeScanner) Health(context.Context) error { return scanner.healthErr }

func (scanner *fakeScanner) Scan(_ context.Context, body io.Reader) error {
	scanner.calls++
	_, err := io.Copy(io.Discard, body)
	if err != nil {
		return err
	}
	return scanner.err
}

func testServer(store Store, blobs *fakeBlobStore, scanner *fakeScanner) *Server {
	return NewServer(Config{
		DiscordClientID: "123456789", DiscordClientSecret: "oauth-secret", DiscordRedirectURI: "http://127.0.0.1:8080/auth/discord/callback",
		SessionSigningSecret: "session-signing-secret", DiscordGuildID: "guild", PublicChannelID: "public", SessionTTL: time.Hour, LoginTTL: 10 * time.Minute,
		MaxFileBytes: 1024 * 1024, MaxFilesPerSubmission: 10, MaxTotalAttachmentBytes: 1024 * 1024, MaxSubmissionCharacters: 4_096, MaxTextParts: 20,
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

func authenticatedRequest(server *Server, method, path string) *http.Request {
	request := httptest.NewRequest(method, path, nil)
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: SignedSessionValue("valid-session", server.config.SessionSigningSecret)})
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
	if err != nil || location.Host != "discord.com" || location.Query().Get("scope") != "identify guilds.members.read" {
		t.Fatalf("unexpected OAuth redirect: %q (%v)", response.Header().Get("Location"), err)
	}
	if HashToken(location.Query().Get("state")) != store.attemptStateHash {
		t.Fatal("stored state is not the hash of the browser state")
	}
	cookies := response.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != oauthStateCookieName || cookies[0].Path != "/auth/discord/callback" || !cookies[0].HttpOnly {
		t.Fatalf("OAuth state was not bound to a secure callback cookie: %#v", cookies)
	}
	if state, valid := VerifySignedSessionValue(cookies[0].Value, server.config.SessionSigningSecret); !valid || state != location.Query().Get("state") {
		t.Fatalf("OAuth cookie did not bind the browser to the stored state: state=%q valid=%t", state, valid)
	}
}

func TestPublicConfigExposesThePublicChannelURL(t *testing.T) {
	server := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/public-config", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("public config status = %d, want 200: %s", response.Code, response.Body.String())
	}
	var config map[string]string
	if err := json.Unmarshal(response.Body.Bytes(), &config); err != nil {
		t.Fatalf("decode public config: %v", err)
	}
	if config["publicChannelUrl"] != "https://discord.com/channels/guild/public" {
		t.Fatalf("public channel URL = %q", config["publicChannelUrl"])
	}
}

func TestAPIBindsSessionAndCSRFToEveryWrite(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})

	me := httptest.NewRecorder()
	server.ServeHTTP(me, authenticatedRequest(server, http.MethodGet, "/api/me"))
	if me.Code != http.StatusOK || !bytes.Contains(me.Body.Bytes(), []byte("Winterfeder")) || !bytes.Contains(me.Body.Bytes(), []byte("csrf-value")) {
		t.Fatalf("unexpected /api/me response: %d %s", me.Code, me.Body.String())
	}

	write := httptest.NewRecorder()
	server.ServeHTTP(write, authenticatedRequest(server, http.MethodPost, "/api/submissions"))
	if write.Code != http.StatusForbidden {
		t.Fatalf("expected CSRF rejection, got %d", write.Code)
	}

	list := httptest.NewRecorder()
	request := authenticatedRequest(server, http.MethodGet, "/api/submissions?status=DRAFT")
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
	_, _ = file.Write(validPNG())
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/submissions/submission-1/uploads", body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: SignedSessionValue("valid-session", server.config.SessionSigningSecret)})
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

func TestUploadAcceptsAVIFAndPersistsItsDetectedMimeType(t *testing.T) {
	store := seededStore()
	blobs := &fakeBlobStore{}
	scanner := &fakeScanner{}
	server := testServer(store, blobs, scanner)
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	file, err := writer.CreateFormFile("file", "winterhimmel.avif")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = file.Write(validAVIF())
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/submissions/submission-1/uploads", body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: SignedSessionValue("valid-session", server.config.SessionSigningSecret)})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusCreated || scanner.calls != 1 || len(blobs.body) == 0 || store.asset.Mime != "image/avif" {
		t.Fatalf("unexpected AVIF upload result: status=%d scanner=%d asset=%#v", response.Code, scanner.calls, store.asset)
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
	_, _ = file.Write(validPNG())
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/submissions/submission-1/uploads", body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: SignedSessionValue("valid-session", server.config.SessionSigningSecret)})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusConflict || scanner.calls != 0 || len(blobs.body) != 0 {
		t.Fatalf("locked draft reached upload pipeline: status=%d scans=%d", response.Code, scanner.calls)
	}
}

func TestSubmitRequiresAnIdempotencyKey(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	request := authenticatedRequest(server, http.MethodPost, "/api/submissions/submission-1/submit")
	request.Header.Set("X-CSRF-Token", "csrf-value")
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected an idempotency-key rejection, got %d", response.Code)
	}
}

func TestSubmitExplainsWhenAnExistingAttachmentIsNoLongerSupported(t *testing.T) {
	store := seededStore()
	store.submitErr = ErrUnsupportedAttachment
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	request := authenticatedRequest(server, http.MethodPost, "/api/submissions/submission-1/submit")
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.Header.Set("Idempotency-Key", "idempotency-key-1234")
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusUnprocessableEntity || !strings.Contains(response.Body.String(), "nicht unterstützte Datei") {
		t.Fatalf("unsupported attachment response = %d %s", response.Code, response.Body.String())
	}
}

func TestUnknownSessionNeverLeaksResourceState(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/submissions/submission-1", nil)
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: SignedSessionValue("wrong-session", server.config.SessionSigningSecret)})

	server.ServeHTTP(response, request)

	if response.Code != http.StatusUnauthorized {
		t.Fatalf("expected unauthorized response, got %d", response.Code)
	}
}

func TestUnsignedSessionCookieNeverReachesTheSessionStore(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	request := httptest.NewRequest(http.MethodGet, "/api/submissions/submission-1", nil)
	request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: "valid-session"})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unsigned session response = %d, want 401", response.Code)
	}
}

func TestProductionSessionCookieIsHttpOnlySecureAndSigned(t *testing.T) {
	server := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
	server.config.CookieSecure = true
	cookie := server.sessionCookie("opaque-session", time.Now().Add(time.Hour))
	if !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteLaxMode {
		t.Fatalf("unexpected cookie flags: %#v", cookie)
	}
	if token, valid := VerifySignedSessionValue(cookie.Value, server.config.SessionSigningSecret); !valid || token != "opaque-session" {
		t.Fatalf("cookie does not contain a valid signed session: token=%q valid=%t", token, valid)
	}
	oauthCookie := server.oauthStateCookie("oauth-state", time.Now().Add(time.Minute))
	if oauthCookie.Path != "/auth/discord/callback" || !oauthCookie.HttpOnly || !oauthCookie.Secure || oauthCookie.SameSite != http.SameSiteLaxMode {
		t.Fatalf("unexpected OAuth state cookie flags: %#v", oauthCookie)
	}
	if state, valid := VerifySignedSessionValue(oauthCookie.Value, server.config.SessionSigningSecret); !valid || state != "oauth-state" {
		t.Fatalf("OAuth cookie does not contain a signed state: state=%q valid=%t", state, valid)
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
	request := authenticatedRequest(server, http.MethodGet, "/api/submissions/submission-1")

	server.ServeHTTP(response, request)

	if response.Code != http.StatusOK || !bytes.Contains(response.Body.Bytes(), []byte("https://discord.com/channels/guild/public/public-message")) {
		t.Fatalf("published detail did not expose the expected public URL: %d %s", response.Code, response.Body.String())
	}
}

func TestPreviewUsesThePublicEmbedDataAndOwnedAttachmentURLs(t *testing.T) {
	store := seededStore()
	store.detail.EmbedColor = "#B52F52"
	store.detail.Attachments = []Attachment{{ID: "attachment-1", OriginalName: "winter.png", SafeName: "winter.png", Mime: "image/png", SizeBytes: 12}}
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, authenticatedRequest(server, http.MethodGet, "/api/submissions/submission-1/preview"))

	if response.Code != http.StatusOK {
		t.Fatalf("preview response = %d, want 200: %s", response.Code, response.Body.String())
	}
	for _, expected := range []string{"\"embedColor\":\"#B52F52\"", "\"createdAt\"", "\"previewUrl\":\"/api/submissions/submission-1/uploads/attachment-1\""} {
		if !strings.Contains(response.Body.String(), expected) {
			t.Fatalf("preview did not contain %q: %s", expected, response.Body.String())
		}
	}
}

func TestReorderAttachmentsPersistsTheRequestedOrderAndReturnsPostcardURLs(t *testing.T) {
	store := seededStore()
	store.detail.Attachments = []Attachment{
		{ID: "attachment-1", OriginalName: "first.png", SafeName: "first.png", Mime: "image/png", SizeBytes: 12, Ordinal: 1},
		{ID: "attachment-2", OriginalName: "second.png", SafeName: "second.png", Mime: "image/png", SizeBytes: 12, Ordinal: 2},
	}
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	request := authenticatedRequest(server, http.MethodPut, "/api/submissions/submission-1/uploads/order")
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.Body = io.NopCloser(strings.NewReader(`{"attachmentIds":["attachment-2","attachment-1"]}`))
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("reorder response = %d, want 200: %s", response.Code, response.Body.String())
	}
	if len(store.lastAttachmentOrder) != 2 || store.lastAttachmentOrder[0] != "attachment-2" || store.lastAttachmentOrder[1] != "attachment-1" {
		t.Fatalf("reorder was not passed to the store: %#v", store.lastAttachmentOrder)
	}
	for _, expected := range []string{"\"ordinal\":1", "\"previewUrl\":\"/api/submissions/submission-1/uploads/attachment-2\""} {
		if !strings.Contains(response.Body.String(), expected) {
			t.Fatalf("reorder response did not contain %q: %s", expected, response.Body.String())
		}
	}
}

func TestReorderAttachmentsRejectsDuplicateIDs(t *testing.T) {
	server := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
	request := authenticatedRequest(server, http.MethodPut, "/api/submissions/submission-1/uploads/order")
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.Body = io.NopCloser(strings.NewReader(`{"attachmentIds":["attachment-1","attachment-1"]}`))
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("duplicate reorder response = %d, want 400: %s", response.Code, response.Body.String())
	}
}

func TestPreviewReturnsAnEmptyAttachmentArrayForFreshDrafts(t *testing.T) {
	store := seededStore()
	store.detail.Attachments = nil
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, authenticatedRequest(server, http.MethodGet, "/api/submissions/submission-1/preview"))

	if response.Code != http.StatusOK {
		t.Fatalf("preview response = %d, want 200: %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"attachments":[]`) {
		t.Fatalf("fresh draft preview must expose an empty attachments array: %s", response.Body.String())
	}
}

func TestUpdateDraftRejectsACombinedTextThatWouldOverflowDiscord(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	request := authenticatedRequest(server, http.MethodPut, "/api/submissions/submission-1")
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.Header.Set("Content-Type", "application/json")
	request.Body = io.NopCloser(strings.NewReader(`{"title":"Winterpost","embedColor":"#B52F52","parts":[{"content":"` + strings.Repeat("a", 4095) + `"},{"content":"b"}]}`))
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "4.096") {
		t.Fatalf("combined Discord text overflow = %d %s", response.Code, response.Body.String())
	}
}

func TestUpdateDraftRejectsTooManyTextParts(t *testing.T) {
	server := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
	server.config.MaxTextParts = 1
	request := authenticatedRequest(server, http.MethodPut, "/api/submissions/submission-1")
	request.Header.Set("X-CSRF-Token", "csrf-value")
	request.Header.Set("Content-Type", "application/json")
	request.Body = io.NopCloser(strings.NewReader(`{"title":"Winterpost","embedColor":"#B52F52","parts":[{"content":"eins"},{"content":"zwei"}]}`))
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "höchstens 1 Textteile") {
		t.Fatalf("text-part cap response = %d %s", response.Code, response.Body.String())
	}
}

func TestAttachmentPreviewStreamsOnlyOwnedAttachment(t *testing.T) {
	store := seededStore()
	store.detail.Attachments = []Attachment{{ID: "attachment-1", OriginalName: "winter.png", SafeName: "winter.png", Mime: "image/png", SizeBytes: 12}}
	blobs := &fakeBlobStore{body: []byte("image-data")}
	server := testServer(store, blobs, &fakeScanner{})
	response := httptest.NewRecorder()

	server.ServeHTTP(response, authenticatedRequest(server, http.MethodGet, "/api/submissions/submission-1/uploads/attachment-1"))

	if response.Code != http.StatusOK || response.Body.String() != "image-data" {
		t.Fatalf("attachment response = %d %q", response.Code, response.Body.String())
	}
	if response.Header().Get("Content-Type") != "image/png" || !strings.HasPrefix(response.Header().Get("Content-Disposition"), "inline;") {
		t.Fatalf("attachment headers were not safe for a preview: %#v", response.Header())
	}
}

func TestDraftUpdateAcceptsOnlyPredefinedEmbedColors(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})

	invalid := authenticatedRequest(server, http.MethodPut, "/api/submissions/submission-1")
	invalid.Header.Set("X-CSRF-Token", "csrf-value")
	invalid.Body = io.NopCloser(strings.NewReader(`{"title":"Winterpost","parts":[],"embedColor":"#FFFFFF"}`))
	invalid.ContentLength = int64(len(`{"title":"Winterpost","parts":[],"embedColor":"#FFFFFF"}`))
	invalidResponse := httptest.NewRecorder()
	server.ServeHTTP(invalidResponse, invalid)
	if invalidResponse.Code != http.StatusBadRequest {
		t.Fatalf("invalid color response = %d, want 400", invalidResponse.Code)
	}

	valid := authenticatedRequest(server, http.MethodPut, "/api/submissions/submission-1")
	valid.Header.Set("X-CSRF-Token", "csrf-value")
	valid.Body = io.NopCloser(strings.NewReader(`{"title":"Winterpost","parts":[],"embedColor":"#b52f52"}`))
	valid.ContentLength = int64(len(`{"title":"Winterpost","parts":[],"embedColor":"#b52f52"}`))
	validResponse := httptest.NewRecorder()
	server.ServeHTTP(validResponse, valid)
	if validResponse.Code != http.StatusOK || store.lastUpdate.EmbedColor != "#B52F52" {
		t.Fatalf("valid color was not normalized and saved: status=%d input=%#v", validResponse.Code, store.lastUpdate)
	}
}

type foreignSubmissionStore struct{ *fakeStore }

func (store *foreignSubmissionStore) GetOwnedDetail(context.Context, string, string) (SubmissionDetail, error) {
	return SubmissionDetail{}, ErrNotFound
}
func (store *foreignSubmissionStore) GetOwnedAttachment(context.Context, string, string, string) (Attachment, string, error) {
	return Attachment{}, "", ErrNotFound
}
func (store *foreignSubmissionStore) UpdateDraft(context.Context, string, string, UpdateDraftInput) (SubmissionDetail, error) {
	return SubmissionDetail{}, ErrNotFound
}
func (store *foreignSubmissionStore) RemoveAttachment(context.Context, string, string, string) (string, error) {
	return "", ErrNotFound
}
func (store *foreignSubmissionStore) ReorderAttachments(context.Context, string, string, []string) (SubmissionDetail, error) {
	return SubmissionDetail{}, ErrNotFound
}
func (store *foreignSubmissionStore) CancelDraft(context.Context, string, string) error {
	return ErrNotFound
}
func (store *foreignSubmissionStore) SubmitDraft(context.Context, string, string) (Submission, bool, error) {
	return Submission{}, false, ErrNotFound
}

func TestForeignSubmissionIsHiddenAcrossEverySubmissionRoute(t *testing.T) {
	server := testServer(&foreignSubmissionStore{seededStore()}, &fakeBlobStore{}, &fakeScanner{})
	cases := []struct {
		name   string
		method string
		path   string
		body   io.Reader
	}{
		{name: "detail", method: http.MethodGet, path: "/api/submissions/foreign"},
		{name: "update", method: http.MethodPut, path: "/api/submissions/foreign", body: strings.NewReader(`{"title":"Titel","parts":[]}`)},
		{name: "cancel", method: http.MethodDelete, path: "/api/submissions/foreign"},
		{name: "preview", method: http.MethodGet, path: "/api/submissions/foreign/preview"},
		{name: "submit", method: http.MethodPost, path: "/api/submissions/foreign/submit"},
		{name: "upload", method: http.MethodPost, path: "/api/submissions/foreign/uploads"},
		{name: "reorder uploads", method: http.MethodPut, path: "/api/submissions/foreign/uploads/order", body: strings.NewReader(`{"attachmentIds":["attachment"]}`)},
		{name: "view upload", method: http.MethodGet, path: "/api/submissions/foreign/uploads/attachment"},
		{name: "remove upload", method: http.MethodDelete, path: "/api/submissions/foreign/uploads/attachment"},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(test.method, test.path, test.body)
			request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: SignedSessionValue("valid-session", server.config.SessionSigningSecret)})
			if test.method != http.MethodGet {
				request.Header.Set("X-CSRF-Token", "csrf-value")
			}
			if test.name == "submit" {
				request.Header.Set("Idempotency-Key", "idempotency-key-1234")
			}
			response := httptest.NewRecorder()
			server.ServeHTTP(response, request)
			if response.Code != http.StatusNotFound {
				t.Fatalf("foreign submission response = %d, want 404", response.Code)
			}
		})
	}
}

func TestLoginAndAuthenticatedMutationsAreRateLimited(t *testing.T) {
	loginServer := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
	loginServer.config.LoginAttemptsPerMinute = 1
	for attempt := 0; attempt < 2; attempt++ {
		response := httptest.NewRecorder()
		loginServer.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/auth/discord/start", nil))
		if attempt == 0 && response.Code != http.StatusFound {
			t.Fatalf("first login start = %d, want redirect", response.Code)
		}
		if attempt == 1 && (response.Code != http.StatusTooManyRequests || response.Header().Get("Retry-After") == "") {
			t.Fatalf("second login start = %d with retry %q", response.Code, response.Header().Get("Retry-After"))
		}
	}

	cases := []struct {
		name   string
		path   string
		limit  func(*Config)
		header func(*http.Request)
	}{
		{name: "draft", path: "/api/submissions", limit: func(config *Config) { config.DraftsPerMinute = 1 }},
		{name: "upload", path: "/api/submissions/submission-1/uploads", limit: func(config *Config) { config.UploadsPerMinute = 1 }},
		{name: "submit", path: "/api/submissions/submission-1/submit", limit: func(config *Config) { config.SubmitsPerMinute = 1 }, header: func(request *http.Request) { request.Header.Set("Idempotency-Key", "idempotency-key-1234") }},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			server := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
			test.limit(&server.config)
			for attempt := 0; attempt < 2; attempt++ {
				request := authenticatedRequest(server, http.MethodPost, test.path)
				request.Header.Set("X-CSRF-Token", "csrf-value")
				if test.header != nil {
					test.header(request)
				}
				response := httptest.NewRecorder()
				server.ServeHTTP(response, request)
				if attempt == 0 && response.Code == http.StatusTooManyRequests {
					t.Fatal("first mutation was rate-limited")
				}
				if attempt == 1 && response.Code != http.StatusTooManyRequests {
					t.Fatalf("second mutation response = %d, want 429", response.Code)
				}
			}
		})
	}
}

func TestDraftAndAttachmentChangesAreRateLimited(t *testing.T) {
	cases := []struct {
		name   string
		method string
		path   string
		body   string
		limit  func(*Config)
	}{
		{name: "update", method: http.MethodPut, path: "/api/submissions/submission-1", body: `{"title":"Winterpost","embedColor":"#B52F52","parts":[]}`, limit: func(config *Config) { config.DraftUpdatesPerMinute = 1 }},
		{name: "cancel", method: http.MethodDelete, path: "/api/submissions/submission-1", limit: func(config *Config) { config.DraftUpdatesPerMinute = 1 }},
		{name: "reorder", method: http.MethodPut, path: "/api/submissions/submission-1/uploads/order", body: `{"attachmentIds":["attachment-1"]}`, limit: func(config *Config) { config.AttachmentChangesPerMinute = 1 }},
		{name: "delete", method: http.MethodDelete, path: "/api/submissions/submission-1/uploads/attachment-1", limit: func(config *Config) { config.AttachmentChangesPerMinute = 1 }},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			store := seededStore()
			store.detail.Attachments = []Attachment{{ID: "attachment-1", Mime: "image/png"}}
			server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
			test.limit(&server.config)
			for attempt := 0; attempt < 2; attempt++ {
				request := authenticatedRequest(server, test.method, test.path)
				request.Header.Set("X-CSRF-Token", "csrf-value")
				if test.body != "" {
					request.Header.Set("Content-Type", "application/json")
					request.Body = io.NopCloser(strings.NewReader(test.body))
				}
				response := httptest.NewRecorder()
				server.ServeHTTP(response, request)
				if attempt == 0 && response.Code == http.StatusTooManyRequests {
					t.Fatalf("first %s request was rate-limited", test.name)
				}
				if attempt == 1 && response.Code != http.StatusTooManyRequests {
					t.Fatalf("second %s response = %d, want 429", test.name, response.Code)
				}
			}
		})
	}
}

func TestOAuthCancellationExpiredAndRepeatedCallbacksAreRejected(t *testing.T) {
	for _, consumeErr := range []error{ErrExpired, ErrNotFound} {
		store := seededStore()
		store.consumeErr = consumeErr
		server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
		response := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodGet, "/auth/discord/callback?state=state&code=code", nil)
		request.AddCookie(server.oauthStateCookie("state", time.Now().Add(time.Minute)))
		server.ServeHTTP(response, request)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("callback with %v = %d, want 400", consumeErr, response.Code)
		}
	}
	cancelled := httptest.NewRecorder()
	server := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
	server.ServeHTTP(cancelled, httptest.NewRequest(http.MethodGet, "/auth/discord/callback?error=access_denied", nil))
	if cancelled.Code != http.StatusBadRequest {
		t.Fatalf("cancelled callback = %d, want 400", cancelled.Code)
	}
}

func TestOAuthCallbackRequiresTheBrowserBoundState(t *testing.T) {
	store := seededStore()
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	request := httptest.NewRequest(http.MethodGet, "/auth/discord/callback?state=expected&code=code", nil)
	request.AddCookie(server.oauthStateCookie("different", time.Now().Add(time.Minute)))
	response := httptest.NewRecorder()

	server.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest || store.consumeCalls != 0 || store.sessionCreates != 0 {
		t.Fatalf("unbound OAuth callback = status %d, consumes %d, sessions %d", response.Code, store.consumeCalls, store.sessionCreates)
	}
	for _, cookie := range response.Result().Cookies() {
		if cookie.Name == oauthStateCookieName && cookie.MaxAge == -1 {
			return
		}
	}
	t.Fatal("rejected OAuth callback did not clear its state cookie")
}

func TestOAuthCallbackRejectsNonMembersWithoutCreatingASession(t *testing.T) {
	store := seededStore()
	store.oauthAttempt = OAuthAttempt{PKCEVerifier: "verifier", ReturnPath: "/einsendungen"}
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	server.oauth.HTTPClient = &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		var body string
		switch request.URL.Path {
		case "/api/oauth2/token":
			body = `{"access_token":"access-token"}`
		case "/api/v10/users/@me":
			body = `{"id":"discord-user","username":"Winterfeder"}`
		case "/api/v10/users/@me/guilds/guild/member":
			return &http.Response{StatusCode: http.StatusNotFound, Status: "404 Not Found", Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{}`)), Request: request}, nil
		default:
			t.Fatalf("unexpected Discord endpoint: %s", request.URL.Path)
		}
		return &http.Response{StatusCode: http.StatusOK, Status: "200 OK", Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body)), Request: request}, nil
	})}
	response := httptest.NewRecorder()

	request := httptest.NewRequest(http.MethodGet, "/auth/discord/callback?state=state&code=code", nil)
	request.AddCookie(server.oauthStateCookie("state", time.Now().Add(time.Minute)))
	server.ServeHTTP(response, request)

	if response.Code != http.StatusForbidden || store.sessionCreates != 0 {
		t.Fatalf("non-member callback = status %d, sessions %d; want 403 and no session", response.Code, store.sessionCreates)
	}
}

func TestUploadRejectsFalseExtensionsOversizedFilesAndScannerRejections(t *testing.T) {
	makeRequest := func(server *Server, name string, body []byte) *http.Request {
		payload := &bytes.Buffer{}
		writer := multipart.NewWriter(payload)
		file, err := writer.CreateFormFile("file", name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write(body); err != nil {
			t.Fatal(err)
		}
		if err := writer.Close(); err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest(http.MethodPost, "/api/submissions/submission-1/uploads", payload)
		request.Header.Set("Content-Type", writer.FormDataContentType())
		request.Header.Set("X-CSRF-Token", "csrf-value")
		request.AddCookie(&http.Cookie{Name: sessionCookieName, Value: SignedSessionValue("valid-session", server.config.SessionSigningSecret)})
		return request
	}
	validPNG := validPNG()

	t.Run("false extension", func(t *testing.T) {
		blobs, scanner := &fakeBlobStore{}, &fakeScanner{}
		server := testServer(seededStore(), blobs, scanner)
		response := httptest.NewRecorder()
		server.ServeHTTP(response, makeRequest(server, "sieht-aus-wie-ein-bild.png", []byte("not an image")))
		if response.Code != http.StatusUnsupportedMediaType || scanner.calls != 0 || len(blobs.body) != 0 {
			t.Fatalf("invalid file reached the upload pipeline: status=%d scans=%d stored=%d", response.Code, scanner.calls, len(blobs.body))
		}
	})

	t.Run("PDF", func(t *testing.T) {
		blobs, scanner := &fakeBlobStore{}, &fakeScanner{}
		server := testServer(seededStore(), blobs, scanner)
		response := httptest.NewRecorder()
		server.ServeHTTP(response, makeRequest(server, "winter.pdf", []byte("%PDF-1.7")))
		if response.Code != http.StatusUnsupportedMediaType || scanner.calls != 0 || len(blobs.body) != 0 {
			t.Fatalf("PDF reached the upload pipeline: status=%d scans=%d stored=%d", response.Code, scanner.calls, len(blobs.body))
		}
	})

	t.Run("oversized file", func(t *testing.T) {
		blobs, scanner := &fakeBlobStore{}, &fakeScanner{}
		server := testServer(seededStore(), blobs, scanner)
		server.config.MaxFileBytes = 8
		response := httptest.NewRecorder()
		server.ServeHTTP(response, makeRequest(server, "gross.png", validPNG))
		if response.Code != http.StatusRequestEntityTooLarge || scanner.calls != 0 || len(blobs.body) != 0 {
			t.Fatalf("oversized file reached the upload pipeline: status=%d scans=%d stored=%d", response.Code, scanner.calls, len(blobs.body))
		}
	})

	t.Run("scanner rejection", func(t *testing.T) {
		blobs, scanner := &fakeBlobStore{}, &fakeScanner{err: errors.New("EICAR test signature")}
		server := testServer(seededStore(), blobs, scanner)
		response := httptest.NewRecorder()
		server.ServeHTTP(response, makeRequest(server, "eicar.png", append(validPNG, []byte("EICAR-STANDARD-ANTIVIRUS-TEST-FILE")...)))
		if response.Code != http.StatusUnprocessableEntity || scanner.calls != 1 || len(blobs.body) != 0 {
			t.Fatalf("scanner rejection was not enforced: status=%d scans=%d stored=%d", response.Code, scanner.calls, len(blobs.body))
		}
	})
}

func TestStaticPortalServesVueRoutesButNotMissingAssets(t *testing.T) {
	directory := t.TempDir()
	if err := os.WriteFile(directory+"/index.html", []byte("<main>Portal</main>"), 0o600); err != nil {
		t.Fatal(err)
	}
	server := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
	server.config.StaticDir = directory

	spaRoute := httptest.NewRecorder()
	server.ServeHTTP(spaRoute, httptest.NewRequest(http.MethodGet, "/einsendungen", nil))
	if spaRoute.Code != http.StatusOK || !bytes.Contains(spaRoute.Body.Bytes(), []byte("Portal")) {
		t.Fatalf("Vue route did not fall back to index: %d %s", spaRoute.Code, spaRoute.Body.String())
	}
	missingAsset := httptest.NewRecorder()
	server.ServeHTTP(missingAsset, httptest.NewRequest(http.MethodGet, "/assets/missing.js", nil))
	if missingAsset.Code != http.StatusNotFound {
		t.Fatalf("missing asset response = %d, want 404", missingAsset.Code)
	}
}

func TestPublicConfigReturnsConfiguredLocalImagesWithoutLogin(t *testing.T) {
	server := testServer(seededStore(), &fakeBlobStore{}, &fakeScanner{})
	server.config.FaviconPath = "/images/maerchen/favicon.png"
	server.config.DiscordBotAvatarPath = "/images/maerchen/discord-bot.jpg"

	response := httptest.NewRecorder()
	server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/public-config", nil))

	if response.Code != http.StatusOK || !bytes.Contains(response.Body.Bytes(), []byte(`"faviconUrl":"/images/maerchen/favicon.png"`)) || !bytes.Contains(response.Body.Bytes(), []byte(`"discordBotAvatarUrl":"/images/maerchen/discord-bot.jpg"`)) {
		t.Fatalf("unexpected public config response: %d %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Header().Get("Content-Security-Policy"), "https://cdn.example.test") {
		t.Fatalf("external image host leaked into image policy: %q", response.Header().Get("Content-Security-Policy"))
	}
}

func TestHealthRequiresDatabaseReadinessAndProvidesSecurityHeaders(t *testing.T) {
	store := seededStore()
	blobs := &fakeBlobStore{}
	scanner := &fakeScanner{}
	server := testServer(store, blobs, scanner)
	server.config.CookieSecure = true
	ready := httptest.NewRecorder()
	server.ServeHTTP(ready, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if ready.Code != http.StatusOK || ready.Header().Get("X-Request-ID") == "" || ready.Header().Get("Strict-Transport-Security") == "" {
		t.Fatalf("unexpected ready response: %d %#v", ready.Code, ready.Header())
	}
	if ready.Header().Get("Content-Security-Policy") == "" || ready.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("security headers were not configured: %#v", ready.Header())
	}

	store.healthErr = errors.New("database unavailable")
	notReady := httptest.NewRecorder()
	server.ServeHTTP(notReady, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if notReady.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected readiness failure, got %d", notReady.Code)
	}

	store.healthErr = nil
	blobs.healthErr = errors.New("S3 unavailable")
	storageNotReady := httptest.NewRecorder()
	server.ServeHTTP(storageNotReady, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if storageNotReady.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected object-storage readiness failure, got %d", storageNotReady.Code)
	}

	blobs.healthErr = nil
	scanner.healthErr = errors.New("ClamAV unavailable")
	scannerNotReady := httptest.NewRecorder()
	server.ServeHTTP(scannerNotReady, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if scannerNotReady.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected scanner readiness failure, got %d", scannerNotReady.Code)
	}
}

func TestPortalRequestLogsUseRequestAndSubmissionReferencesWithoutSensitiveValues(t *testing.T) {
	store := seededStore()
	store.consumeErr = ErrNotFound
	logs := &bytes.Buffer{}
	server := testServer(store, &fakeBlobStore{}, &fakeScanner{})
	server.logger = slog.New(slog.NewTextHandler(logs, nil))
	sensitiveCode := "oauth-code-that-must-not-be-logged"
	sensitiveCookie := "cookie-that-must-not-be-logged"

	callback := httptest.NewRecorder()
	server.ServeHTTP(callback, httptest.NewRequest(http.MethodGet, "/auth/discord/callback?code="+sensitiveCode+"&state=state-value", nil))
	if callback.Code != http.StatusBadRequest {
		t.Fatalf("unexpected callback response: %d", callback.Code)
	}
	request := authenticatedRequest(server, http.MethodGet, "/api/submissions/submission-1")
	request.AddCookie(&http.Cookie{Name: "unrelated", Value: sensitiveCookie})
	detail := httptest.NewRecorder()
	server.ServeHTTP(detail, request)

	output := logs.String()
	if !bytes.Contains([]byte(output), []byte("submission_reference=M-2026-TEST")) || !bytes.Contains([]byte(output), []byte("request_id=")) {
		t.Fatalf("request correlation was not logged: %s", output)
	}
	if bytes.Contains([]byte(output), []byte(sensitiveCode)) || bytes.Contains([]byte(output), []byte(sensitiveCookie)) || bytes.Contains([]byte(output), []byte("state-value")) {
		t.Fatalf("request log leaked sensitive input: %s", output)
	}
}

func TestPortalRouteNamesKeepUploadAndSubmitMetricsSeparate(t *testing.T) {
	cases := map[string]string{
		"/api/submissions/submission-1/uploads":              "submission_upload",
		"/api/submissions/submission-1/uploads/attachment-1": "submission_upload",
		"/api/submissions/submission-1/submit":               "submission_submit",
		"/api/submissions/submission-1/preview":              "submission_preview",
	}
	for path, expected := range cases {
		if actual := routeName(path); actual != expected {
			t.Errorf("routeName(%q) = %q, want %q", path, actual, expected)
		}
	}
}
