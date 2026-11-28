# Portal API

Das Go-Backend ist der private Web-Einstieg für Einsendungen. Es übernimmt Discord OAuth mit PKCE, sichere Browser-Sessions, Entwürfe, Uploads und die Übergabe in die vorhandene PostgreSQL-Outbox.

Es sendet **nie** direkt nach Discord. Der bestehende TypeScript-Worker bleibt allein verantwortlich für Moderationskarte, Moderationsentscheidung, Direktnachrichten und Veröffentlichung.

## Lokaler Start

Die API benötigt dieselben Datenbank-, S3- und ClamAV-Werte wie Bot und Worker sowie zusätzlich:

```text
DISCORD_OAUTH_CLIENT_SECRET_FILE=/run/secrets/discord_oauth_client_secret
PORTAL_SESSION_SIGNING_SECRET_FILE=/run/secrets/portal_session_signing_secret
PORTAL_DISCORD_REDIRECT_URI=http://127.0.0.1:8080/auth/discord/callback
PORTAL_COOKIE_SECURE=false
PORTAL_LOGIN_ATTEMPTS_PER_MINUTE=10
PORTAL_DRAFTS_PER_MINUTE=20
PORTAL_UPLOADS_PER_MINUTE=12
PORTAL_SUBMITS_PER_MINUTE=8
```

Die Redirect-URI muss im Discord Developer Portal hinterlegt sein. Die OAuth-Berechtigung ist ausschließlich `identify`.

```bash
cd portal-api
go test ./...
go run ./cmd/portal-api
```

## Sicherheitsgrenzen

- Session-Cookies sind `HttpOnly`, `SameSite=Lax` und in Produktion `Secure`. Der opaque Session-Wert wird serverseitig gehasht und zusätzlich mit dem ausschließlich fürs Portal bestimmten Secret signiert.
- OAuth verwendet Authorization Code + PKCE, `state` und die feste Redirect-URI.
- Discord OAuth Tokens werden nach dem Abruf der Nutzeridentität verworfen.
- Dateien werden begrenzt in eine private temporäre Datei gestreamt, anhand ihrer Bytes geprüft, mit ClamAV gescannt und erst dann privat in S3 gespeichert.
- API-Schreibvorgänge verlangen einen CSRF-Token und prüfen immer die Discord-ID der aktuellen Session.
- `POST /api/submissions/:id/submit` verlangt zusätzlich einen zufällig erzeugten `Idempotency-Key`; wiederholte Aufrufe können dadurch keine zweite Moderationskarte erzeugen.
- Login, Entwurfserstellung, Upload und Einsenden sind serverseitig getrennt limitiert. Der Portal-Prozess schreibt datensparsame Request-Logs mit `X-Request-ID` und Einsendungsreferenz, aber ohne OAuth-Codes, Cookies, Tokens oder Dateiinhalte.
- `GET /healthz` prüft die Datenbankbereitschaft. Der Container bringt dafür den kleinen `/app/portal-healthcheck`-Client mit.
