package portal

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const sessionCookieName = "maerchen_portal_session"

type Server struct {
	config  Config
	store   Store
	blobs   BlobStore
	scanner Scanner
	oauth   DiscordOAuth
	logger  *slog.Logger
	now     func() time.Time
}

func NewServer(config Config, store Store, blobs BlobStore, scanner Scanner, client *http.Client, logger *slog.Logger) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	return &Server{
		config:  config,
		store:   store,
		blobs:   blobs,
		scanner: scanner,
		oauth: DiscordOAuth{
			ClientID: config.DiscordClientID, ClientSecret: config.DiscordClientSecret,
			RedirectURI: config.DiscordRedirectURI, HTTPClient: client,
		},
		logger: logger,
		now:    time.Now,
	}
}

func (server *Server) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.Header().Set("Referrer-Policy", "same-origin")
	writer.Header().Set("X-Frame-Options", "DENY")
	if strings.HasPrefix(request.URL.Path, "/api/") || strings.HasPrefix(request.URL.Path, "/auth/") {
		writer.Header().Set("Cache-Control", "no-store")
	}
	switch request.URL.Path {
	case "/healthz":
		if request.Method != http.MethodGet {
			methodNotAllowed(writer)
			return
		}
		writeJSON(writer, http.StatusOK, map[string]string{"status": "ok"})
	case "/auth/discord/start":
		server.startDiscordLogin(writer, request)
	case "/auth/discord/callback":
		server.finishDiscordLogin(writer, request)
	default:
		if strings.HasPrefix(request.URL.Path, "/api/") {
			server.api(writer, request)
			return
		}
		server.static(writer, request)
	}
}

func (server *Server) startDiscordLogin(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		methodNotAllowed(writer)
		return
	}
	state, err := RandomToken(32)
	if err != nil {
		internalError(writer, err)
		return
	}
	verifier, err := RandomToken(64)
	if err != nil {
		internalError(writer, err)
		return
	}
	returnPath := ValidReturnPath(request.URL.Query().Get("returnTo"))
	if err := server.store.CreateOAuthAttempt(request.Context(), HashToken(state), verifier, returnPath, server.now().Add(server.config.LoginTTL)); err != nil {
		internalError(writer, err)
		return
	}
	http.Redirect(writer, request, server.oauth.AuthorizationURL(state, verifier), http.StatusFound)
}

func (server *Server) finishDiscordLogin(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		methodNotAllowed(writer)
		return
	}
	if request.URL.Query().Get("error") != "" {
		writeError(writer, http.StatusBadRequest, "Discord-Anmeldung wurde abgebrochen.")
		return
	}
	if issuer := request.URL.Query().Get("iss"); issuer != "" && issuer != discordOAuthIssuer {
		writeError(writer, http.StatusBadRequest, "Die Anmeldung konnte nicht sicher bestätigt werden.")
		return
	}
	state, code := request.URL.Query().Get("state"), request.URL.Query().Get("code")
	if state == "" || code == "" {
		writeError(writer, http.StatusBadRequest, "Die Anmeldung ist unvollständig.")
		return
	}
	attempt, err := server.store.ConsumeOAuthAttempt(request.Context(), HashToken(state))
	if errors.Is(err, ErrNotFound) || errors.Is(err, ErrExpired) {
		writeError(writer, http.StatusBadRequest, "Dieser Anmeldelink ist nicht mehr gültig. Bitte starte noch einmal.")
		return
	}
	if err != nil {
		internalError(writer, err)
		return
	}
	user, err := server.oauth.Authenticate(request.Context(), code, attempt.PKCEVerifier)
	if err != nil {
		server.logger.Warn("Discord OAuth login failed", "error", err)
		writeError(writer, http.StatusBadGateway, "Discord konnte deine Anmeldung gerade nicht bestätigen.")
		return
	}
	rawSession, err := RandomToken(32)
	if err != nil {
		internalError(writer, err)
		return
	}
	csrfToken, err := RandomToken(32)
	if err != nil {
		internalError(writer, err)
		return
	}
	expiresAt := server.now().Add(server.config.SessionTTL)
	if err := server.store.CreateSession(request.Context(), HashToken(rawSession), user, csrfToken, expiresAt); err != nil {
		internalError(writer, err)
		return
	}
	http.SetCookie(writer, &http.Cookie{
		Name: sessionCookieName, Value: rawSession, Path: "/", Expires: expiresAt, MaxAge: int(server.config.SessionTTL.Seconds()),
		HttpOnly: true, Secure: server.config.CookieSecure, SameSite: http.SameSiteLaxMode,
	})
	http.Redirect(writer, request, attempt.ReturnPath, http.StatusFound)
}

func (server *Server) api(writer http.ResponseWriter, request *http.Request) {
	session, sessionHash, ok := server.authenticatedSession(writer, request)
	if !ok {
		return
	}
	if request.Method != http.MethodGet && request.Method != http.MethodHead && !validCSRF(request.Header.Get("X-CSRF-Token"), session.CSRFToken) {
		writeError(writer, http.StatusForbidden, "Die Sitzung konnte nicht sicher bestätigt werden. Bitte lade die Seite neu.")
		return
	}
	path := strings.TrimPrefix(request.URL.Path, "/api")
	switch {
	case path == "/me" && request.Method == http.MethodGet:
		writeJSON(writer, http.StatusOK, map[string]any{"user": session.User, "csrfToken": session.CSRFToken, "expiresAt": session.ExpiresAt})
	case path == "/logout" && request.Method == http.MethodPost:
		if err := server.store.DeleteSession(request.Context(), sessionHash); err != nil {
			internalError(writer, err)
			return
		}
		http.SetCookie(writer, &http.Cookie{Name: sessionCookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: server.config.CookieSecure, SameSite: http.SameSiteLaxMode})
		writer.WriteHeader(http.StatusNoContent)
	case path == "/submissions" && request.Method == http.MethodGet:
		server.listSubmissions(writer, request, session)
	case path == "/submissions" && request.Method == http.MethodPost:
		server.createDraft(writer, request, session)
	default:
		server.submissionRoute(writer, request, session, strings.TrimPrefix(path, "/submissions/"))
	}
}

func (server *Server) listSubmissions(writer http.ResponseWriter, request *http.Request, session Session) {
	statuses, err := parseStatuses(request.URL.Query()["status"])
	if err != nil {
		writeError(writer, http.StatusBadRequest, "Der Statusfilter ist ungültig.")
		return
	}
	items, err := server.store.ListSubmissions(request.Context(), session.User.ID, statuses)
	if err != nil {
		internalError(writer, err)
		return
	}
	for index := range items {
		server.decorateSubmission(&items[index])
	}
	writeJSON(writer, http.StatusOK, map[string]any{"items": items})
}

func (server *Server) createDraft(writer http.ResponseWriter, request *http.Request, session Session) {
	draft, err := server.store.CreateDraft(request.Context(), session.User, server.config.DiscordGuildID)
	if err != nil {
		internalError(writer, err)
		return
	}
	server.decorateSubmission(&draft)
	writeJSON(writer, http.StatusCreated, draft)
}

func (server *Server) submissionRoute(writer http.ResponseWriter, request *http.Request, session Session, suffix string) {
	parts := strings.Split(strings.Trim(suffix, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeError(writer, http.StatusNotFound, "Ressource nicht gefunden.")
		return
	}
	submissionID := parts[0]
	if len(parts) == 1 {
		switch request.Method {
		case http.MethodGet:
			server.getDetail(writer, request, session, submissionID)
		case http.MethodPut:
			server.updateDraft(writer, request, session, submissionID)
		case http.MethodDelete:
			server.cancelDraft(writer, request, session, submissionID)
		default:
			methodNotAllowed(writer)
		}
		return
	}
	if len(parts) == 2 && parts[1] == "preview" && request.Method == http.MethodGet {
		server.preview(writer, request, session, submissionID)
		return
	}
	if len(parts) == 2 && parts[1] == "submit" && request.Method == http.MethodPost {
		server.submitDraft(writer, request, session, submissionID)
		return
	}
	if len(parts) == 2 && parts[1] == "uploads" && request.Method == http.MethodPost {
		server.upload(writer, request, session, submissionID)
		return
	}
	if len(parts) == 3 && parts[1] == "uploads" && request.Method == http.MethodDelete {
		server.deleteUpload(writer, request, session, submissionID, parts[2])
		return
	}
	writeError(writer, http.StatusNotFound, "Ressource nicht gefunden.")
}

func (server *Server) getDetail(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	detail, err := server.store.GetOwnedDetail(request.Context(), submissionID, session.User.ID)
	if err != nil {
		storeError(writer, err)
		return
	}
	server.decorateDetail(&detail)
	writeJSON(writer, http.StatusOK, detail)
}

func (server *Server) updateDraft(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	var input UpdateDraftInput
	if err := decodeJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "Der Entwurf konnte nicht gelesen werden.")
		return
	}
	if len([]rune(strings.TrimSpace(input.Title))) > 180 || totalCharacters(input.Parts) > server.config.MaxSubmissionCharacters {
		writeError(writer, http.StatusBadRequest, "Titel oder Text sind zu lang.")
		return
	}
	detail, err := server.store.UpdateDraft(request.Context(), submissionID, session.User.ID, input)
	if err != nil {
		storeError(writer, err)
		return
	}
	server.decorateDetail(&detail)
	writeJSON(writer, http.StatusOK, detail)
}

func (server *Server) cancelDraft(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	if err := server.store.CancelDraft(request.Context(), submissionID, session.User.ID); err != nil {
		storeError(writer, err)
		return
	}
	writer.WriteHeader(http.StatusNoContent)
}

func (server *Server) preview(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	detail, err := server.store.GetOwnedDetail(request.Context(), submissionID, session.User.ID)
	if err != nil {
		storeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, Preview(detail))
}

func (server *Server) submitDraft(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	if !validIdempotencyKey(request.Header.Get("Idempotency-Key")) {
		writeError(writer, http.StatusBadRequest, "Für das Einsenden fehlt ein gültiger Wiederholungs-Schlüssel.")
		return
	}
	submission, alreadySubmitted, err := server.store.SubmitDraft(request.Context(), submissionID, session.User.ID)
	if err != nil {
		storeError(writer, err)
		return
	}
	server.decorateSubmission(&submission)
	writeJSON(writer, http.StatusOK, map[string]any{"submission": submission, "alreadySubmitted": alreadySubmitted})
}

func (server *Server) upload(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	detail, err := server.store.GetOwnedDetail(request.Context(), submissionID, session.User.ID)
	if err != nil {
		storeError(writer, err)
		return
	}
	if detail.Status != StatusDraft {
		storeError(writer, ErrInvalidState)
		return
	}
	// The API accepts one upload per request. It streams through a private temporary file so a
	// client cannot force the service to retain the complete file in application memory.
	request.Body = http.MaxBytesReader(writer, request.Body, server.config.MaxFileBytes+64*1024)
	reader, err := request.MultipartReader()
	if err != nil {
		writeError(writer, http.StatusBadRequest, "Die Upload-Anfrage ist ungültig.")
		return
	}
	part, err := nextFilePart(reader)
	if err != nil {
		writeError(writer, http.StatusBadRequest, "Bitte wähle eine Datei aus.")
		return
	}
	defer part.Close()
	temporary, err := os.CreateTemp("", "maerchen-portal-upload-*")
	if err != nil {
		internalError(writer, err)
		return
	}
	temporaryPath := temporary.Name()
	defer os.Remove(temporaryPath)
	defer temporary.Close()
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(temporary, hash), io.LimitReader(part, server.config.MaxFileBytes+1))
	if err != nil {
		internalError(writer, fmt.Errorf("stream upload: %w", err))
		return
	}
	if size > server.config.MaxFileBytes {
		writeError(writer, http.StatusRequestEntityTooLarge, "Die Datei ist zu groß.")
		return
	}
	if _, err := temporary.Seek(0, io.SeekStart); err != nil {
		internalError(writer, err)
		return
	}
	header := make([]byte, 12)
	count, headerErr := io.ReadFull(temporary, header)
	if headerErr != nil && !errors.Is(headerErr, io.EOF) && !errors.Is(headerErr, io.ErrUnexpectedEOF) {
		internalError(writer, headerErr)
		return
	}
	mime, err := DetectMime(header[:count])
	if err != nil {
		writeError(writer, http.StatusUnsupportedMediaType, "Erlaubt sind Bilder und PDFs.")
		return
	}
	if _, err := temporary.Seek(0, io.SeekStart); err != nil {
		internalError(writer, err)
		return
	}
	scanContext, cancel := context.WithTimeout(request.Context(), 30*time.Second)
	defer cancel()
	if err := server.scanner.Scan(scanContext, temporary); err != nil {
		server.logger.Warn("portal upload was rejected", "submissionID", submissionID, "error", err)
		writeError(writer, http.StatusUnprocessableEntity, "Die Datei konnte nicht sicher geprüft werden.")
		return
	}
	if _, err := temporary.Seek(0, io.SeekStart); err != nil {
		internalError(writer, err)
		return
	}
	uploadID, err := newUUID()
	if err != nil {
		internalError(writer, err)
		return
	}
	safeName := SafeFileName(part.FileName())
	asset := UploadedAsset{
		ID: uploadID, StorageKey: AttachmentStorageKey(submissionID, uploadID, safeName), OriginalName: part.FileName(),
		SafeName: safeName, Mime: mime, SizeBytes: size, SHA256: hex.EncodeToString(hash.Sum(nil)),
	}
	if err := server.blobs.Put(request.Context(), asset.StorageKey, temporary, mime); err != nil {
		internalError(writer, err)
		return
	}
	attachment, err := server.store.AttachUploaded(request.Context(), submissionID, session.User.ID, asset, server.now().Add(24*time.Hour), server.config.MaxFilesPerSubmission)
	if err != nil {
		_ = server.blobs.Delete(request.Context(), asset.StorageKey)
		storeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusCreated, attachment)
}

func nextFilePart(reader *multipart.Reader) (*multipart.Part, error) {
	for {
		part, err := reader.NextPart()
		if err != nil {
			return nil, err
		}
		if part.FormName() == "file" && part.FileName() != "" {
			return part, nil
		}
		_ = part.Close()
	}
}

func (server *Server) deleteUpload(writer http.ResponseWriter, request *http.Request, session Session, submissionID, attachmentID string) {
	storageKey, err := server.store.RemoveAttachment(request.Context(), submissionID, session.User.ID, attachmentID)
	if err != nil {
		storeError(writer, err)
		return
	}
	if err := server.blobs.Delete(request.Context(), storageKey); err != nil {
		server.logger.Error("attachment database row removed but object deletion failed", "attachmentID", attachmentID, "error", err)
	}
	writer.WriteHeader(http.StatusNoContent)
}

func (server *Server) authenticatedSession(writer http.ResponseWriter, request *http.Request) (Session, string, bool) {
	cookie, err := request.Cookie(sessionCookieName)
	if err != nil || cookie.Value == "" {
		writeError(writer, http.StatusUnauthorized, "Bitte melde dich mit Discord an.")
		return Session{}, "", false
	}
	hash := HashToken(cookie.Value)
	session, err := server.store.FindSession(request.Context(), hash)
	if errors.Is(err, ErrNotFound) {
		writeError(writer, http.StatusUnauthorized, "Bitte melde dich mit Discord an.")
		return Session{}, "", false
	}
	if err != nil {
		internalError(writer, err)
		return Session{}, "", false
	}
	return session, hash, true
}

func (server *Server) static(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		methodNotAllowed(writer)
		return
	}
	if server.config.StaticDir == "" {
		writeJSON(writer, http.StatusOK, map[string]string{"service": "maerchen-portal-api"})
		return
	}
	requested := filepath.Clean(strings.TrimPrefix(request.URL.Path, "/"))
	if requested == "." {
		requested = "index.html"
	}
	if strings.HasPrefix(requested, "..") {
		writeError(writer, http.StatusNotFound, "Ressource nicht gefunden.")
		return
	}
	http.ServeFile(writer, request, filepath.Join(server.config.StaticDir, requested))
}

func decodeJSON(request *http.Request, destination any) error {
	decoder := json.NewDecoder(io.LimitReader(request.Body, 512*1024))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return fmt.Errorf("multiple JSON documents")
	}
	return nil
}

func writeJSON(writer http.ResponseWriter, status int, value any) {
	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(value)
}

func writeError(writer http.ResponseWriter, status int, message string) {
	writeJSON(writer, status, map[string]string{"error": message})
}

func internalError(writer http.ResponseWriter, err error) {
	slog.Error("portal request failed", "error", err)
	writeError(writer, http.StatusInternalServerError, "Das Märchenland ist gerade kurz beschäftigt. Bitte versuche es gleich noch einmal.")
}

func storeError(writer http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		writeError(writer, http.StatusNotFound, "Ressource nicht gefunden.")
	case errors.Is(err, ErrInvalidState):
		writeError(writer, http.StatusConflict, "Dieser Entwurf kann gerade nicht verändert werden.")
	default:
		internalError(writer, err)
	}
}

func methodNotAllowed(writer http.ResponseWriter) {
	writeError(writer, http.StatusMethodNotAllowed, "Diese Methode ist hier nicht erlaubt.")
}

func validCSRF(provided, expected string) bool {
	if provided == "" || expected == "" || len(provided) != len(expected) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) == 1
}

func validIdempotencyKey(value string) bool {
	value = strings.TrimSpace(value)
	if len(value) < 16 || len(value) > 255 {
		return false
	}
	for _, character := range value {
		if character < 0x21 || character > 0x7e {
			return false
		}
	}
	return true
}

func totalCharacters(parts []DraftPartInput) int {
	total := 0
	for _, part := range parts {
		total += len([]rune(part.Content))
	}
	return total
}

func (server *Server) decorateDetail(detail *SubmissionDetail) {
	server.decorateSubmission(&detail.Submission)
}

func (server *Server) decorateSubmission(submission *Submission) {
	if submission.PublicMessageID == nil || *submission.PublicMessageID == "" {
		return
	}
	url := fmt.Sprintf("https://discord.com/channels/%s/%s/%s", submission.GuildID, server.config.PublicChannelID, *submission.PublicMessageID)
	submission.PublicPostURL = &url
}

func parseStatuses(raw []string) ([]SubmissionStatus, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	valid := map[SubmissionStatus]struct{}{
		StatusDraft: {}, StatusInReview: {}, StatusApproved: {}, StatusRejected: {}, StatusPublishing: {},
		StatusPublished: {}, StatusPublishFailed: {}, StatusCancelled: {}, StatusExpired: {},
	}
	result := make([]SubmissionStatus, 0, len(raw))
	for _, item := range raw {
		for _, candidate := range strings.Split(item, ",") {
			status := SubmissionStatus(candidate)
			if _, found := valid[status]; !found {
				return nil, fmt.Errorf("unknown status")
			}
			result = append(result, status)
		}
	}
	return result, nil
}
