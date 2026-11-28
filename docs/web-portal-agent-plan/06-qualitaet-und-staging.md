# 06 – Qualität, Sicherheit und Staging

## Ziel

Vor dem Livegang wird nicht nur die Oberfläche getestet, sondern der gesamte Ablauf mit echter Discord-Testumgebung, PostgreSQL, privatem S3/MinIO und ClamAV.

## Pflichtprüfungen

### Funktional

- Discord-Login: Erfolg, Abbruch, abgelaufener State, wiederholter Callback.
- Mehrere parallele Entwürfe pro Nutzer.
- Einsenden mit Text, Bild, PDF und ohne Datei.
- Ablehnung über die unveränderte Discord-Karte und bestehende Ablehnungs-DM.
- Annahme über die unveränderte Discord-Karte, Veröffentlichung und bestehende Annahme-DM.
- Worker-Neustart während ausstehender Veröffentlichung.
- Doppelklick auf „Jetzt einsenden“ und Wiederholung nach Netzfehler.
- Alte Discord-DM-Entwürfe bleiben lesbar, solange der Fallback aktiv ist.

### Sicherheit

- Fremde Submission-ID in allen API-Routen testen.
- CSRF, OAuth-`state`, PKCE und Redirect-URI testen.
- Session-Cookie-Flags in Produktion prüfen.
- Datei mit falscher Endung, zu großer Datei und Malware-Testdatei ablehnen.
- Rate Limits auf Login, Entwurfserstellung, Upload und Einsenden prüfen.
- Sicherstellen, dass Logs keine OAuth-Codes, Tokens, Cookies oder Dateiinhalte enthalten.

### Betrieb

- Backups und Wiederherstellung von PostgreSQL und S3 testen.
- Healthchecks für Bot, Worker und Portal bereitstellen.
- Portal erhält eigene Logs und eine eindeutige Request-ID; diese darf mit der Submission-Referenz korrelieren.
- Docker Compose erhält einen Portal-Service, der keine Bot-Secrets benötigt. OAuth-Secret und Session-Signatur werden als eigene Docker Secrets hinterlegt.
- Reverse Proxy/TLS ist vor der ersten echten Anmeldung eingerichtet; OAuth Callback wird nur über HTTPS betrieben (lokal ausgenommen).

## Abnahme

Alle Pflichtprüfungen sind automatisiert oder mit nachvollziehbarem Staging-Protokoll dokumentiert. Offene Schwachstellen mit hohem Risiko blockieren Paket 07.
