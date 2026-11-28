# 03 – Go-Portal-Backend

## Ziel

Ein neues Go-Modul stellt Login, Session, Benutzer-API, Entwürfe, Uploads, Vorschau und Einsenden bereit. Es verwendet PostgreSQL, den bestehenden privaten S3-Speicher und ClamAV, ruft jedoch niemals Discord zum Senden einer Nachricht auf.

## Projektstruktur

Neue, klar getrennte Verzeichnisse im Repository:

```text
portal-api/
  cmd/portal-api/
  internal/auth/
  internal/httpapi/
  internal/submissions/
  internal/uploads/
  internal/storage/
  internal/scan/
  internal/session/
  migrations-contract-tests/
web/
```

`portal-api` erhält ein eigenes `go.mod`, eigene Tests und einen Multi-Stage-Docker-Build. Der vorhandene Node-Bot und Worker werden nicht in Go umgeschrieben.

## OAuth mit Discord

1. Im Discord Developer Portal die exakte Produktions- und lokale Callback-URL hinterlegen.
2. Nur den Scope `identify` anfordern.
3. Beim Start einen kryptographischen `state` und PKCE-Verifier erzeugen und serverseitig mit kurzer Ablaufzeit speichern.
4. Im Callback `state`, Redirect-URI und Aussteller prüfen; dann Code serverseitig tauschen und `/users/@me` abrufen.
5. Die stabile Discord-ID wird `author_id`; aktuelle Anzeigeinformationen dürfen aktualisiert werden.
6. Eine zufällige Session-ID wird nur gehasht in PostgreSQL gespeichert und als sicherer Cookie ausgegeben.
7. Danach OAuth-Token verwerfen. Logout löscht Session server- und clientseitig.

## Entwurfs- und Einsendelogik

- Beim Anlegen immer `origin = WEB_PORTAL`, `status = DRAFT` und eine neue Referenz erzeugen.
- `PUT` speichert Titel und geordnete Textteile nur, solange Status `DRAFT` ist.
- Das Backend erzwingt dieselben Grenzwerte wie der Bot: Titel, Gesamtlänge, Zahl der Dateien, Größe und erlaubte MIME-Typen.
- Ein Entwurf ist erst „zur Bestätigung bereit“, wenn er die gleiche Validierung wie der bisherige Einsende-Button besteht. Das bleibt `DRAFT` mit `draft_stage = COMPLETE`.
- `POST /submit` enthält eine Idempotency-Key-Prüfung. Doppelklick oder Netzwerkwiederholung erzeugt keine zweite Moderationskarte.
- Nach `IN_REVIEW` ist der Inhalt für den Nutzer gesperrt; der Hub kann nur noch Status, Zeitpunkte und die eingereichte Version zeigen.

## Uploads

Der erste produktive Stand verarbeitet Mehrfachdateien serverseitig als Streaming-Multipart-Upload, weil das bei den bestehenden kleinen Dateigrößen einfach und sicher ist.

1. Nutzerbesitz und `DRAFT` prüfen.
2. Größe beim Streamen begrenzen.
3. Dateityp anhand der tatsächlichen Bytes prüfen, nicht nur MIME-Header oder Dateiendung.
4. In privaten S3-Key schreiben und über ClamAV scannen.
5. Nur bei sauberem Scan einen `attachments`-Datensatz und ein Audit-Event erzeugen.
6. Bei Fehler Datei sicher entfernen und keine unvollständige Einsendung hinterlassen.

Später kann der Transport auf signierte S3-Uploads erweitert werden; das ist nicht Teil des ersten Releases.

## Vorschau

Die API liefert ein kanonisches, versionsiertes `SubmissionPreview`-Modell. Es enthält nur Daten, die auch der bestehende Discord-Renderer verwendet: Autor, Titel, Textteile, Anhänge, Referenz, Farben/Felder aus der Nachrichtenkonfiguration.

Ein eigener Browser-Renderer darf Discord optisch nachbilden, aber keine abweichende geschäftliche Nachricht erzeugen. Vor dem Einsenden validiert das Backend immer erneut; die bestehende TypeScript-Funktion `moderationMessage(...)` und später `publicMessage(...)` bleiben für die reale Discord-Ausgabe maßgeblich.

## Tests und Akzeptanz

- Unit-Tests: OAuth-State, Session, fremde Ressourcen, Statussperren, Idempotenz, Validierung.
- Integrationstests mit PostgreSQL: mehrere Entwürfe je Discord-ID, Einsenden und Outbox-Inhalt.
- Integrationstests mit MinIO/ClamAV-Test-Doubles: erlaubte und abgelehnte Dateien.
- `POST /submit` erzeugt ausschließlich den erwarteten Datenbankzustand und Outbox-Job; ein gemockter Discord-Client darf in diesem Service nicht vorkommen.
