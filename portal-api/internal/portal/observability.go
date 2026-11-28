package portal

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type requestCorrelationKey struct{}

type requestCorrelation struct {
	RequestID           string
	SubmissionReference string
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (writer *statusWriter) WriteHeader(status int) {
	writer.status = status
	writer.ResponseWriter.WriteHeader(status)
}

func (writer *statusWriter) Write(body []byte) (int, error) {
	return writer.ResponseWriter.Write(body)
}

func requestCorrelationFrom(ctx context.Context) *requestCorrelation {
	correlation, _ := ctx.Value(requestCorrelationKey{}).(*requestCorrelation)
	return correlation
}

func (server *Server) correlateSubmission(request *http.Request, submission Submission) {
	if correlation := requestCorrelationFrom(request.Context()); correlation != nil {
		correlation.SubmissionReference = submission.Reference
	}
}

func securityHeaders(headers http.Header, secureCookie bool, faviconURL string) {
	headers.Set("X-Content-Type-Options", "nosniff")
	headers.Set("Referrer-Policy", "same-origin")
	headers.Set("X-Frame-Options", "DENY")
	headers.Set("Cross-Origin-Resource-Policy", "same-origin")
	headers.Set("Permissions-Policy", "camera=(), geolocation=(), microphone=(), payment=(), usb=()")
	imageSources := "'self' data: https://cdn.discordapp.com"
	if parsed, err := url.Parse(faviconURL); err == nil && parsed.Scheme != "" && parsed.Host != "" {
		imageSources += " " + parsed.Scheme + "://" + parsed.Host
	}
	headers.Set("Content-Security-Policy", "default-src 'self'; base-uri 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; img-src "+imageSources+"; object-src 'none'; script-src 'self'; style-src 'self'")
	if secureCookie {
		headers.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
	}
}

func routeName(path string) string {
	switch {
	case path == "/healthz":
		return "health"
	case path == "/auth/discord/start":
		return "oauth_start"
	case path == "/auth/discord/callback":
		return "oauth_callback"
	case path == "/api/me":
		return "session"
	case path == "/api/logout":
		return "logout"
	case path == "/api/public-config":
		return "public_config"
	case path == "/api/submissions":
		return "submissions"
	case strings.HasSuffix(path, "/submit"):
		return "submission_submit"
	case strings.HasSuffix(path, "/preview"):
		return "submission_preview"
	case strings.HasSuffix(path, "/uploads") || strings.Contains(path, "/uploads/"):
		return "submission_upload"
	case strings.HasPrefix(path, "/api/submissions/"):
		return "submission"
	case strings.HasPrefix(path, "/api/"):
		return "api_unknown"
	default:
		return "frontend"
	}
}

func (server *Server) logRequest(request *http.Request, status int, started time.Time) {
	correlation := requestCorrelationFrom(request.Context())
	attributes := []any{
		"request_id", "unknown",
		"route", routeName(request.URL.Path),
		"method", request.Method,
		"status", status,
		"duration_ms", time.Since(started).Milliseconds(),
	}
	if correlation != nil {
		attributes[1] = correlation.RequestID
		if correlation.SubmissionReference != "" {
			attributes = append(attributes, "submission_reference", correlation.SubmissionReference)
		}
	}
	server.logger.Info("portal request completed", attributes...)
}
