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
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	sessionCookieName    = "maerchen_portal_session"
	oauthStateCookieName = "maerchen_portal_oauth_state"
)

type Server struct {
	config  Config
	store   Store
	blobs   BlobStore
	scanner Scanner
	oauth   DiscordOAuth
	logger  *slog.Logger
	now     func() time.Time
	limiter *rateLimiter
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
			RedirectURI: config.DiscordRedirectURI, GuildID: config.DiscordGuildID, HTTPClient: client,
		},
		logger:  logger,
		now:     time.Now,
		limiter: newRateLimiter(time.Now),
	}
}

func (server *Server) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	requestID, err := RandomToken(12)
	if err != nil {
		requestID = "unavailable"
	}
	request = request.WithContext(context.WithValue(request.Context(), requestCorrelationKey{}, &requestCorrelation{RequestID: requestID}))
	securityHeaders(writer.Header(), server.config.CookieSecure)
	writer.Header().Set("X-Request-ID", requestID)
	started := server.now()
	recorded := &statusWriter{ResponseWriter: writer, status: http.StatusOK}
	server.serveHTTP(recorded, request)
	server.logRequest(request, recorded.status, started)
}

func (server *Server) serveHTTP(writer http.ResponseWriter, request *http.Request) {
	if strings.HasPrefix(request.URL.Path, "/api/") || strings.HasPrefix(request.URL.Path, "/auth/") {
		writer.Header().Set("Cache-Control", "no-store")
	}
	switch request.URL.Path {
	case "/healthz":
		if request.Method != http.MethodGet {
			methodNotAllowed(writer)
			return
		}
		healthContext, cancel := context.WithTimeout(request.Context(), 3*time.Second)
		defer cancel()
		if err := server.store.Health(healthContext); err != nil {
			writeError(writer, http.StatusServiceUnavailable, "Der Dienst wird noch vorbereitet.")
			return
		}
		if err := server.blobs.Health(healthContext); err != nil {
			writeError(writer, http.StatusServiceUnavailable, "Der Dateispeicher wird noch vorbereitet.")
			return
		}
		if err := server.scanner.Health(healthContext); err != nil {
			writeError(writer, http.StatusServiceUnavailable, "Der Virenscanner wird noch vorbereitet.")
			return
		}
		writeJSON(writer, http.StatusOK, map[string]string{"status": "ok"})
	case "/auth/discord/start":
		server.startDiscordLogin(writer, request)
	case "/auth/discord/callback":
		server.finishDiscordLogin(writer, request)
	case "/api/public-config":
		server.publicConfig(writer, request)
	default:
		if strings.HasPrefix(request.URL.Path, "/api/") {
			server.api(writer, request)
			return
		}
		server.static(writer, request)
	}
}

func (server *Server) publicConfig(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		methodNotAllowed(writer)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]string{
		"faviconUrl":          server.config.FaviconPath,
		"discordBotAvatarUrl": server.config.DiscordBotAvatarPath,
		"publicChannelUrl":    fmt.Sprintf("https://discord.com/channels/%s/%s", server.config.DiscordGuildID, server.config.PublicChannelID),
	})
}

func (server *Server) startDiscordLogin(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		methodNotAllowed(writer)
		return
	}
	if !server.allowRequest(writer, request, "login:"+server.clientIdentity(request), rateLimitRule{Limit: server.config.LoginAttemptsPerMinute, Window: time.Minute}) {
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
	expiresAt := server.now().Add(server.config.LoginTTL)
	if err := server.store.CreateOAuthAttempt(request.Context(), HashToken(state), verifier, returnPath, expiresAt); err != nil {
		internalError(writer, err)
		return
	}
	http.SetCookie(writer, server.oauthStateCookie(state, expiresAt))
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
	cookie, cookieErr := request.Cookie(oauthStateCookieName)
	browserState, validCookie := "", false
	if cookieErr == nil {
		browserState, validCookie = VerifySignedSessionValue(cookie.Value, server.config.SessionSigningSecret)
	}
	http.SetCookie(writer, server.clearOAuthStateCookie())
	if !validCookie || len(browserState) != len(state) || subtle.ConstantTimeCompare([]byte(browserState), []byte(state)) != 1 {
		writeError(writer, http.StatusBadRequest, "Die Anmeldung konnte nicht sicher bestätigt werden. Bitte starte sie erneut.")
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
	if errors.Is(err, ErrDiscordGuildMembershipRequired) {
		writeError(writer, http.StatusForbidden, "Du musst Mitglied des Marmeladenoma-Discord-Servers sein, um das Portal zu nutzen.")
		return
	}
	if err != nil {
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
	http.SetCookie(writer, server.sessionCookie(rawSession, expiresAt))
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
	if !server.allowRequest(writer, request, "draft:"+session.User.ID, rateLimitRule{Limit: server.config.DraftsPerMinute, Window: time.Minute}) {
		return
	}
	draft, err := server.store.CreateDraft(request.Context(), session.User, server.config.DiscordGuildID)
	if err != nil {
		internalError(writer, err)
		return
	}
	server.correlateSubmission(request, draft)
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
	if len(parts) == 3 && parts[1] == "uploads" && parts[2] == "order" && request.Method == http.MethodPut {
		server.reorderAttachments(writer, request, session, submissionID)
		return
	}
	if len(parts) == 3 && parts[1] == "uploads" {
		switch request.Method {
		case http.MethodGet:
			server.attachmentContent(writer, request, session, submissionID, parts[2])
		case http.MethodDelete:
			server.deleteUpload(writer, request, session, submissionID, parts[2])
		default:
			methodNotAllowed(writer)
		}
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
	server.correlateSubmission(request, detail.Submission)
	server.decorateDetail(&detail)
	writeJSON(writer, http.StatusOK, detail)
}

func (server *Server) updateDraft(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	if !server.allowRequest(writer, request, "draft-update:"+session.User.ID, rateLimitRule{Limit: server.config.DraftUpdatesPerMinute, Window: time.Minute}) {
		return
	}
	var input UpdateDraftInput
	if err := decodeJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "Der Entwurf konnte nicht gelesen werden.")
		return
	}
	if utf16Length(strings.TrimSpace(input.Title)) > PortalMaxTitleUTF16 {
		writeError(writer, http.StatusBadRequest, "Der Titel darf höchstens 180 Zeichen haben.")
		return
	}
	if len(input.Parts) > server.config.MaxTextParts {
		writeError(writer, http.StatusBadRequest, fmt.Sprintf("Ein Beitrag darf höchstens %d Textteile enthalten.", server.config.MaxTextParts))
		return
	}
	if utf16Length(combinedDraftText(input.Parts)) > server.config.MaxSubmissionCharacters {
		writeError(writer, http.StatusBadRequest, "Der gesamte Text darf höchstens 4.096 Zeichen haben, damit er vollständig in die Discord-Nachricht passt.")
		return
	}
	color, validColor := NormalizeEmbedColor(input.EmbedColor)
	if !validColor {
		writeError(writer, http.StatusBadRequest, "Bitte wähle eine der vorgegebenen Embed-Farben.")
		return
	}
	input.EmbedColor = color
	detail, err := server.store.UpdateDraft(request.Context(), submissionID, session.User.ID, input)
	if err != nil {
		storeError(writer, err)
		return
	}
	server.correlateSubmission(request, detail.Submission)
	server.decorateDetail(&detail)
	writeJSON(writer, http.StatusOK, detail)
}

func (server *Server) cancelDraft(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	if !server.allowRequest(writer, request, "draft-update:"+session.User.ID, rateLimitRule{Limit: server.config.DraftUpdatesPerMinute, Window: time.Minute}) {
		return
	}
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
	server.correlateSubmission(request, detail.Submission)
	preview := Preview(detail)
	for index := range preview.Attachments {
		preview.Attachments[index].PreviewURL = fmt.Sprintf("/api/submissions/%s/uploads/%s", submissionID, preview.Attachments[index].ID)
	}
	writeJSON(writer, http.StatusOK, preview)
}

func (server *Server) submitDraft(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	if !server.allowRequest(writer, request, "submit:"+session.User.ID, rateLimitRule{Limit: server.config.SubmitsPerMinute, Window: time.Minute}) {
		return
	}
	if !validIdempotencyKey(request.Header.Get("Idempotency-Key")) {
		writeError(writer, http.StatusBadRequest, "Für das Einsenden fehlt ein gültiger Wiederholungs-Schlüssel.")
		return
	}
	submission, alreadySubmitted, err := server.store.SubmitDraft(request.Context(), submissionID, session.User.ID)
	if err != nil {
		storeError(writer, err)
		return
	}
	server.correlateSubmission(request, submission)
	server.decorateSubmission(&submission)
	writeJSON(writer, http.StatusOK, map[string]any{"submission": submission, "alreadySubmitted": alreadySubmitted})
}

func (server *Server) upload(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	if !server.allowRequest(writer, request, "upload:"+session.User.ID, rateLimitRule{Limit: server.config.UploadsPerMinute, Window: time.Minute}) {
		return
	}
	detail, err := server.store.GetOwnedDetail(request.Context(), submissionID, session.User.ID)
	if err != nil {
		storeError(writer, err)
		return
	}
	server.correlateSubmission(request, detail.Submission)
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
		writeError(writer, http.StatusBadRequest, "Bitte wähle ein Bild aus.")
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
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(writer, http.StatusRequestEntityTooLarge, "Die Datei ist zu groß.")
			return
		}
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
	// AVIF files use an ISO base-media header whose compatible brands occur
	// after the initial 12 bytes. This bounded read remains small while letting
	// us verify the actual media type rather than trusting the filename or MIME
	// type supplied by the browser.
	header := make([]byte, 64*1024)
	count, headerErr := io.ReadFull(temporary, header)
	if headerErr != nil && !errors.Is(headerErr, io.EOF) && !errors.Is(headerErr, io.ErrUnexpectedEOF) {
		internalError(writer, headerErr)
		return
	}
	mime, err := ValidateImage(header[:count])
	if err != nil {
		writeError(writer, http.StatusUnsupportedMediaType, "Erlaubt sind ausschließlich Bilder im Format JPEG, PNG, WebP, GIF oder AVIF.")
		return
	}
	if _, err := temporary.Seek(0, io.SeekStart); err != nil {
		internalError(writer, err)
		return
	}
	scanContext, cancel := context.WithTimeout(request.Context(), 30*time.Second)
	defer cancel()
	if err := server.scanner.Scan(scanContext, temporary); err != nil {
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
	attachment, err := server.store.AttachUploaded(request.Context(), submissionID, session.User.ID, asset, server.now().Add(24*time.Hour), server.config.MaxFilesPerSubmission, server.config.MaxTotalAttachmentBytes)
	if err != nil {
		_ = server.blobs.Delete(request.Context(), asset.StorageKey)
		storeError(writer, err)
		return
	}
	attachment.PreviewURL = fmt.Sprintf("/api/submissions/%s/uploads/%s", submissionID, attachment.ID)
	writeJSON(writer, http.StatusCreated, attachment)
}

func (server *Server) reorderAttachments(writer http.ResponseWriter, request *http.Request, session Session, submissionID string) {
	if !server.allowRequest(writer, request, "attachment-change:"+session.User.ID, rateLimitRule{Limit: server.config.AttachmentChangesPerMinute, Window: time.Minute}) {
		return
	}
	var input ReorderAttachmentsInput
	if err := decodeJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "Die Bildreihenfolge konnte nicht gelesen werden.")
		return
	}
	if len(input.AttachmentIDs) == 0 || len(input.AttachmentIDs) > server.config.MaxFilesPerSubmission {
		writeError(writer, http.StatusBadRequest, "Die Bildreihenfolge ist ungültig.")
		return
	}
	known := make(map[string]struct{}, len(input.AttachmentIDs))
	for _, attachmentID := range input.AttachmentIDs {
		if strings.TrimSpace(attachmentID) == "" {
			writeError(writer, http.StatusBadRequest, "Die Bildreihenfolge ist ungültig.")
			return
		}
		if _, exists := known[attachmentID]; exists {
			writeError(writer, http.StatusBadRequest, "Die Bildreihenfolge ist ungültig.")
			return
		}
		known[attachmentID] = struct{}{}
	}
	detail, err := server.store.ReorderAttachments(request.Context(), submissionID, session.User.ID, input.AttachmentIDs)
	if err != nil {
		storeError(writer, err)
		return
	}
	server.correlateSubmission(request, detail.Submission)
	server.decorateDetail(&detail)
	writeJSON(writer, http.StatusOK, detail)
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
	if !server.allowRequest(writer, request, "attachment-change:"+session.User.ID, rateLimitRule{Limit: server.config.AttachmentChangesPerMinute, Window: time.Minute}) {
		return
	}
	storageKey, err := server.store.RemoveAttachment(request.Context(), submissionID, session.User.ID, attachmentID)
	if err != nil {
		storeError(writer, err)
		return
	}
	if err := server.blobs.Delete(request.Context(), storageKey); err != nil {
		// The database state is already correct. The failed object cleanup can be retried by retention cleanup.
	}
	writer.WriteHeader(http.StatusNoContent)
}

func (server *Server) attachmentContent(writer http.ResponseWriter, request *http.Request, session Session, submissionID, attachmentID string) {
	attachment, storageKey, err := server.store.GetOwnedAttachment(request.Context(), submissionID, session.User.ID, attachmentID)
	if err != nil {
		storeError(writer, err)
		return
	}
	body, err := server.blobs.Open(request.Context(), storageKey)
	if err != nil {
		internalError(writer, err)
		return
	}
	defer body.Close()
	writer.Header().Set("Content-Type", attachment.Mime)
	writer.Header().Set("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": attachment.SafeName}))
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = io.Copy(writer, body)
}

func (server *Server) authenticatedSession(writer http.ResponseWriter, request *http.Request) (Session, string, bool) {
	cookie, err := request.Cookie(sessionCookieName)
	if err != nil || cookie.Value == "" {
		writeError(writer, http.StatusUnauthorized, "Bitte melde dich mit Discord an.")
		return Session{}, "", false
	}
	rawSession, valid := VerifySignedSessionValue(cookie.Value, server.config.SessionSigningSecret)
	if !valid {
		writeError(writer, http.StatusUnauthorized, "Bitte melde dich mit Discord an.")
		return Session{}, "", false
	}
	hash := HashToken(rawSession)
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
	file := filepath.Join(server.config.StaticDir, requested)
	info, err := os.Stat(file)
	if err != nil || info.IsDir() {
		// Vue routes such as /einsendungen are handled client-side. Missing files with an
		// extension stay a 404 so a bad JavaScript or CSS asset is never served as HTML.
		if strings.Contains(filepath.Base(requested), ".") {
			writeError(writer, http.StatusNotFound, "Ressource nicht gefunden.")
			return
		}
		file = filepath.Join(server.config.StaticDir, "index.html")
	}
	http.ServeFile(writer, request, file)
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
	// Request logs deliberately record only route, status, request ID and submission
	// reference. Raw errors can contain OAuth responses, signed URLs or other secrets.
	_ = err
	writeError(writer, http.StatusInternalServerError, "Das Märchenland ist gerade kurz beschäftigt. Bitte versuche es gleich noch einmal.")
}

func storeError(writer http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		writeError(writer, http.StatusNotFound, "Ressource nicht gefunden.")
	case errors.Is(err, ErrInvalidState):
		writeError(writer, http.StatusConflict, "Dieser Entwurf kann gerade nicht verändert werden.")
	case errors.Is(err, ErrUnsupportedAttachment):
		writeError(writer, http.StatusUnprocessableEntity, "Dieser Entwurf enthält eine nicht unterstützte Datei. Entferne sie bitte und lade stattdessen ein Bild hoch.")
	case errors.Is(err, ErrDiscordTextLimit):
		writeError(writer, http.StatusUnprocessableEntity, "Der gesamte Text darf höchstens 4.096 Zeichen haben, damit er vollständig in die Discord-Nachricht passt.")
	case errors.Is(err, ErrAttachmentLimit):
		writeError(writer, http.StatusUnprocessableEntity, "Eine Discord-Nachricht kann höchstens 10 Bilder enthalten.")
	case errors.Is(err, ErrAttachmentTotalLimit):
		writeError(writer, http.StatusUnprocessableEntity, "Alle Bilder zusammen dürfen höchstens 20 MiB groß sein, damit die Discord-Nachricht sicher versendet werden kann.")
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

func (server *Server) decorateDetail(detail *SubmissionDetail) {
	server.decorateSubmission(&detail.Submission)
	for index := range detail.Attachments {
		detail.Attachments[index].PreviewURL = fmt.Sprintf("/api/submissions/%s/uploads/%s", detail.ID, detail.Attachments[index].ID)
	}
}

func (server *Server) decorateSubmission(submission *Submission) {
	if submission.PublicMessageID == nil || *submission.PublicMessageID == "" {
		return
	}
	url := fmt.Sprintf("https://discord.com/channels/%s/%s/%s", submission.GuildID, server.config.PublicChannelID, *submission.PublicMessageID)
	submission.PublicPostURL = &url
}

func (server *Server) allowRequest(writer http.ResponseWriter, request *http.Request, key string, rule rateLimitRule) bool {
	if rule.Limit < 1 || server.limiter == nil {
		return true
	}
	allowed, retryAfter := server.limiter.Allow(key, rule)
	if allowed {
		return true
	}
	seconds := int(retryAfter.Seconds())
	if retryAfter%time.Second != 0 {
		seconds++
	}
	if seconds < 1 {
		seconds = 1
	}
	writer.Header().Set("Retry-After", strconv.Itoa(seconds))
	writeError(writer, http.StatusTooManyRequests, "Bitte warte einen Moment, bevor du es erneut versuchst.")
	return false
}

func (server *Server) clientIdentity(request *http.Request) string {
	if server.config.TrustProxy {
		if forwarded := strings.TrimSpace(strings.Split(request.Header.Get("X-Forwarded-For"), ",")[0]); net.ParseIP(forwarded) != nil {
			return forwarded
		}
	}
	host, _, err := net.SplitHostPort(request.RemoteAddr)
	if err == nil && host != "" {
		return host
	}
	return request.RemoteAddr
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
