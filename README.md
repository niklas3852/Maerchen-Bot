# Märchen-Bot 2.0

Ein persistenter Discord-Workflow für Community-Einsendungen: Personen schicken Inhalte und geprüfte Dateien per DM, berechtigte Moderator:innen entscheiden über Buttons, angenommene Beiträge werden zuverlässig im öffentlichen Channel veröffentlicht.

Der Bot ist ein modularer Monolith: ein Codebestand, zwei getrennte Prozesse (Gateway-Bot und Worker), PostgreSQL als Quelle der Wahrheit und privater S3-kompatibler Dateispeicher. Das ist für einen einzelnen Community-Server robust, testbar und ohne unnötige Betriebs-Komplexität skalierbar.

## Sicherheits- und Zuverlässigkeitsversprechen

- Eine Einsendung wird erst bestätigt, wenn sie dauerhaft gespeichert ist.
- Jeder Moderationsklick prüft Discord-Server, Channel, Moderationsrolle, Button-Signatur und aktuellen Status.
- Der erste gültige Klick wird transaktional festgehalten; spätere oder gefälschte Klicks können nichts überschreiben.
- Veröffentlichungen und Benachrichtigungen laufen über eine persistente Outbox mit Wiederholungen.
- Nach einem Neustart werden offene DM-Entwürfe, Moderationsentscheidungen und ausstehende Jobs fortgesetzt.
- Dateianhänge werden vor der Moderation auf Größe, tatsächlichen Typ und Malware geprüft.
- Der Bot besitzt kein Administrator-Recht; Geheimnisse und Einsendungstexte landen nie im Repository oder in Logs.

## Dienste

| Dienst | Verantwortung |
| --- | --- |
| bot | Discord-DMs, Buttons, Rechteprüfung, persistente Zustandsübergänge |
| worker | Moderationskarten, Veröffentlichung, Benachrichtigungen und sichere Wiederholungen |
| postgres | Einsendungen, Zustände, Audit-Log und Outbox-Jobs |
| S3/MinIO | Private, geprüfte Anhänge |
| clamav | Malware-Scan vor einer Moderationsfreigabe |

## Workflow

1. Eine Person schreibt dem Bot per DM und startet eine Einsendung.
2. Titel, Text und erlaubte Dateien werden als Entwurf in PostgreSQL gespeichert.
3. Die Person klickt auf „Einsendung absenden“.
4. Der Worker erstellt eine Moderationskarte mit signierten Buttons im privaten Moderationschannel.
5. Nur Mitglieder einer konfigurierten Moderationsrolle können annehmen oder ablehnen.
6. Eine Annahme erzeugt einen persistierten Veröffentlichungsauftrag.
7. Der Worker postet den Beitrag, speichert die öffentliche Nachrichten-ID und benachrichtigt anschließend die Person.

## Private Befehle

Der Bot erkennt im privaten Chat sowohl die klassischen Ausrufezeichen-Befehle als auch die entsprechenden Slash-Schreibweisen als Textbefehle:

| Befehl | Wirkung |
| --- | --- |
| !start oder /start | Neue Einsendung beginnen |
| !hilfe oder /help | Alle verfügbaren privaten Befehle anzeigen |
| !einsendungen oder /einsendungen | Eigene Einsendungen samt Status anzeigen |
| !abbrechen | Aktuellen, noch nicht eingereichten Entwurf löschen |

Die Einsendungsübersicht ist paginiert und technisch an die Discord-ID der anfragenden Person gebunden. Sie zeigt ausschließlich eigene Entwürfe, Einsendungen in Prüfung, Annahmen, Ablehnungen und Veröffentlichungen.

## Lokaler Docker-Betrieb

1. Kopiere .env.example in eine lokale, nicht versionierte Konfigurationsdatei und erstelle die Dateien unter secrets/.
2. Lege einen privaten S3-Bucket an und verwende Zugangsdaten, die ausschließlich Zugriff auf diesen Bucket haben. Für lokale Entwicklung kann MinIO über das Profil local-storage verwendet werden.
3. Aktiviere im Discord Developer Portal die notwendigen Gateway Intents für Direktnachrichten und Nachrichteninhalte.
4. Starte erst die Migration und danach die Dienste:

~~~bash
docker compose run --rm migrate
docker compose up -d bot worker
~~~

Für lokale PostgreSQL- und ClamAV-Container:

~~~bash
docker compose up -d postgres clamav
~~~

Die tatsächliche Produktionskonfiguration gehört nicht in dieses Repository. Container-Images werden vor einem Live-Einsatz auf konkrete Digests gepinnt.

## Discord-Rechte

Im Moderations- und Veröffentlichungschannel reichen View Channel, Send Messages, Embed Links, Attach Files, Read Message History und Use Application Commands. Der Bot benötigt weder Administrator noch Manage Server.

## Aufbewahrung und Datenschutz

Aufbewahrungsfristen werden über die Saisonrichtlinie festgelegt und vor Beginn transparent kommuniziert. Der Worker markiert nicht fertige Entwürfe nach der konfigurierten Frist als abgelaufen. Datenbank- und Objekt-Backups müssen verschlüsselt, extern und durch regelmäßige Wiederherstellungstests geprüft werden. Einsendungstexte dürfen nicht in Monitoring- oder Logsysteme kopiert werden.

## Qualitätschecks

~~~bash
npm ci
npm run check
npm test
npm run build
docker compose config
~~~

Vor dem Livegang gehören ein Staging-Server, eine Test-Discord-Guild und Restart-/Fehlerinjektionstests zum Freigabeprozess.
