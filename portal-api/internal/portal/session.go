package portal

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"net/http"
	"strings"
	"time"
)

// SignedSessionValue keeps the opaque database session identifier tamper-evident
// before it is hashed for lookup. The database still stores only the token hash.
func SignedSessionValue(token, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(token))
	return token + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func VerifySignedSessionValue(value, secret string) (string, bool) {
	parts := strings.Split(value, ".")
	if len(parts) != 2 || parts[0] == "" || len(parts[0]) > 256 || parts[1] == "" {
		return "", false
	}
	provided, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(parts[0]))
	expected := mac.Sum(nil)
	if len(provided) != len(expected) || subtle.ConstantTimeCompare(provided, expected) != 1 {
		return "", false
	}
	return parts[0], true
}

func (server *Server) sessionCookie(token string, expiresAt time.Time) *http.Cookie {
	return &http.Cookie{
		Name:     sessionCookieName,
		Value:    SignedSessionValue(token, server.config.SessionSigningSecret),
		Path:     "/",
		Expires:  expiresAt,
		MaxAge:   int(time.Until(expiresAt).Seconds()),
		HttpOnly: true,
		Secure:   server.config.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	}
}

func (server *Server) oauthStateCookie(state string, expiresAt time.Time) *http.Cookie {
	return &http.Cookie{Name: oauthStateCookieName, Value: SignedSessionValue(state, server.config.SessionSigningSecret), Path: "/auth/discord/callback", Expires: expiresAt, MaxAge: int(time.Until(expiresAt).Seconds()), HttpOnly: true, Secure: server.config.CookieSecure, SameSite: http.SameSiteLaxMode}
}

func (server *Server) clearOAuthStateCookie() *http.Cookie {
	return &http.Cookie{Name: oauthStateCookieName, Value: "", Path: "/auth/discord/callback", MaxAge: -1, HttpOnly: true, Secure: server.config.CookieSecure, SameSite: http.SameSiteLaxMode}
}
