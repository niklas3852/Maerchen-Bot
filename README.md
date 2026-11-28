# AdventsMärchenland

![](https://t4.ftcdn.net/jpg/05/24/99/33/360_F_524993392_tR3RoTlHTdPYcFJgTydzFdHPjzrW8Gev.jpg)

AdventsMärchenland wurde damals für den Marmeladenoma-Discord gebaut: In der Adventszeit können Mitglieder dem Bot ihre Geschichten, Gedichte, Bilder und kleinen Ideen direkt schicken. Das Team schaut sie sich in Ruhe an und entscheidet dann, was im öffentlichen Advents-Channel erscheint.

Der Ablauf ist bewusst einfach geblieben. Im Hintergrund ist der Bot inzwischen aber so aufgebaut, dass Einsendungen, Entscheidungen und Veröffentlichungen auch nach einem Neustart nicht verloren gehen.

## Web-Corporate-Design

Die neue, eigenständige Vue-Grundlage für das spätere Einsendungsportal liegt in [`web/`](web/). Sie enthält das vollständige Marmeladenoma-Designsystem mit Tokens, Wortmarke, Statussystem, responsive Komponenten und einer funktionsfähigen Portalansicht – vollständig ohne KI-generierte Bildinhalte.

~~~bash
cd web
npm install
npm run dev
~~~

Für einen Produktionsbuild:

~~~bash
npm run build
~~~

Die gestalterischen Regeln und Entscheidungen stehen in [`web/DESIGN.md`](web/DESIGN.md).

## So funktioniert es

1. Eine Person erstellt ihre Einsendung im Webportal; während der Übergangsphase bleibt der bisherige private Discord-Einstieg als Fallback aktiv.
2. Ein kleines Formular fragt nach Titel und optional schon nach dem ersten Text.
3. Danach können Texte, Bilder und PDFs in Ruhe nachgeschickt werden. Die Entwurfsübersicht zeigt jederzeit, was schon drin ist.
4. Vor dem Abschicken gibt es eine Vorschau. Erst mit „Jetzt einsenden“ landet der Beitrag im privaten Moderationschannel.
5. Das Team entscheidet dort mit einem Button über Annahme oder Ablehnung.
6. Bei einer Annahme veröffentlicht der Bot den Beitrag automatisch im festgelegten Channel und informiert die einsendende Person.

## Private Befehle

Im privaten Chat führen die Buttons durch den normalen Ablauf. Die Befehle bleiben als Abkürzung erhalten:

| Befehl | Was passiert |
| --- | --- |
| !start oder /start | Eine neue Einsendung beginnen |
| !hilfe oder /help | Die Befehlsübersicht anzeigen |
| !einsendungen oder /einsendungen | Eigene Einsendungen und ihren Status ansehen |
| !abbrechen | Einen noch nicht abgeschickten Entwurf löschen |

Die Übersicht unter !einsendungen bleibt privat. Sie zeigt nur die eigenen Beiträge, zum Beispiel als Entwurf, in Prüfung, angenommen, abgelehnt oder veröffentlicht. Ein offener Entwurf lässt sich direkt umbenennen, ergänzen, in der Vorschau prüfen oder verwerfen.

### Behutsame Portal-Umschaltung

`PORTAL_INTAKE_ENABLED=false` lässt den bisherigen privaten Discord-Einstieg unverändert. Erst mit `PORTAL_INTAKE_ENABLED=true` und einer HTTPS-`PORTAL_PUBLIC_URL` verweist ein neuer `!start`-, `/start`- oder Home-Start auf das persönliche Webportal. Bereits vorhandene Discord-DM-Entwürfe bleiben dabei vollständig bearbeitbar und können über den bekannten Ablauf abgeschlossen werden. Moderation, Direktnachrichten und Veröffentlichung laufen in beiden Fällen unverändert in Discord.

Die Befehle mit / werden einmalig beim Einrichten bei Discord registriert. Danach erscheinen sie im privaten Chat ganz normal in der Befehlsauswahl.

## Was im Hintergrund passiert

Der Bot speichert Einsendungen und Moderationsentscheidungen dauerhaft in PostgreSQL. Dateien liegen getrennt in einem privaten S3-kompatiblen Speicher und werden vor der Moderation auf erlaubte Typen, Größe und Schadsoftware geprüft.

Beim Start prüft Bot und Worker auch, ob der Dateispeicher wirklich schreiben und wieder löschen kann. Ein reiner Verbindungscheck reicht dafür nicht aus.

Die Veröffentlichung läuft als eigener Hintergrundauftrag. Sollte Discord, der Bot oder der Server gerade nicht erreichbar sein, wird der Auftrag sicher erneut versucht. Dadurch gehen weder Einsendungen verloren noch wird ein Beitrag bei einem Neustart einfach doppelt veröffentlicht.

Moderationsbuttons funktionieren nur im festgelegten Moderationschannel und nur für die hinterlegten Rollen. Jede Entscheidung wird mit Zeitpunkt und Discord-Account festgehalten.

Damit der private Chat angenehm bleibt, begrenzt der Bot schnelle Nachrichtenfolgen pro Account. Die Grenze gilt nur kurzzeitig und verhindert, dass eine einzelne Person den Bot oder die Moderation mit sehr vielen Nachrichten blockiert.

Abgebrochene Entwürfe werden direkt im Hintergrund bereinigt. Unfertige Entwürfe und abgelehnte Einsendungen folgen der eingestellten Aufbewahrungsfrist. Dabei löscht der Bot zuerst die privaten Dateien aus dem Dateispeicher und entfernt danach den Inhalt aus der Datenbank; der Status im Verlauf bleibt nachvollziehbar.

## Betrieb mit Docker

Der Bot wird mit Docker Compose betrieben. Dabei laufen Bot, Veröffentlichungs-Worker, PostgreSQL, ClamAV und das Portal getrennt voneinander. Für Anhänge wird ein privater S3-Bucket verwendet; MinIO kann für lokale Tests genutzt werden.

Das Bot-Image basiert auf einem fest gepinnten Node-Image. Die übrigen Dienst-Images sollten bei einem geplanten Wartungstermin geprüft und ebenfalls gezielt aktualisiert werden, statt unkontrolliert mit einem neuen Tag zu starten.

Vor dem ersten Start:

1. `config/.env.example` nach `config/.env` kopieren und die Variablen für den Server ausfüllen.
2. Die Dateien unter `secrets/` mit echten, nicht versionierten Zugangsdaten anlegen. Für das Portal gehören zusätzlich `discord_oauth_client_secret` und ein eigener, zufälliger `portal_session_signing_secret` dazu; der Bot-Token wird bewusst nicht in den Portal-Container gegeben.
3. Im Discord Developer Portal Direktnachrichten und den Nachrichteninhalt für den Bot aktivieren.
4. Die Datenbank einmalig vorbereiten und anschließend Bot und Worker starten:

~~~bash
docker compose --env-file config/.env run --rm migrate
docker compose --env-file config/.env up -d bot worker
~~~

Das Portal wird separat gebaut und startet zunächst nur auf dem lokalen Server-Interface. Ein TLS-Reverse-Proxy muss davorstehen, bevor die Portal-URL oder der Discord-OAuth-Callback öffentlich aktiviert werden:

~~~bash
docker compose --env-file config/.env build portal
docker compose --env-file config/.env up -d clamav portal
curl --fail http://127.0.0.1:${PORTAL_HOST_PORT:-8080}/healthz
~~~

Die vollständige Qualitäts-, Sicherheits-, Backup- und Staging-Abnahme steht in [`docs/web-portal-agent-plan/06-qualitaet-staging-protokoll.md`](docs/web-portal-agent-plan/06-qualitaet-staging-protokoll.md). `PORTAL_INTAKE_ENABLED` bleibt bis zu dieser Abnahme auf `false`.

Für den tatsächlichen Pilot- und Livegang gibt es keine automatische globale Freigabe: [`docs/web-portal-agent-plan/07-livegang-betriebshandbuch.md`](docs/web-portal-agent-plan/07-livegang-betriebshandbuch.md) beschreibt die Freigabestufen und die Skripte `scripts/portal-rollout.sh` sowie `scripts/portal-rollout-status.sh`. Der Rückweg deaktiviert ausschließlich den Portal-Einstieg und lässt alle bereits eingereichten Einsendungen sicher in der bestehenden Outbox.

Nach dem ersten Start die privaten Slash-Befehle registrieren:

~~~bash
docker compose --env-file config/.env run --rm bot node dist/discord/register-commands.js
~~~

Der Bot braucht im Moderations- und Veröffentlichungschannel nur die Rechte zum Lesen, Schreiben, Einbetten und Anhängen von Dateien. Administrator-Rechte sind nicht nötig.

Für den mitgelieferten lokalen Silo/MinIO-Speicher bleibt `S3_SERVER_SIDE_ENCRYPTION=none`, weil dort ohne eingerichteten KMS keine vom Client angeforderte Serververschlüsselung möglich ist. Bei einem S3-Anbieter oder MinIO mit konfiguriertem KMS kann die Variable auf `AES256` gesetzt werden. Die Verschlüsselung des Speichervolumes und der Zugriff auf den Bucket gehören unabhängig davon zum Serverbetrieb.

## Texte und Gestaltung

Alle Nachrichten, Embeds, Farben, Buttons, Emojis, Modal-Texte und Beschreibungen stehen in `config/message_config.json`. Dort können Formulierungen und Gestaltung geändert werden, ohne TypeScript anzufassen. Platzhalter wie `{{title}}`, `{{reference}}`, `{{maxFiles}}` oder `{{notice}}` werden beim Senden eingesetzt. Die Datei wird beim Start geprüft; fehlt ein Eintrag oder ist sie ungültig, startet der Bot bewusst nicht mit einer unvollständigen Oberfläche.

Nach Änderungen an `config/message_config.json` Bot und Worker neu starten. Wenn Slash-Befehlsnamen oder -Beschreibungen geändert wurden, die Befehle anschließend erneut registrieren.

## Admin-Tests ohne Tageslimit

Für gezielte Tests können Discord-Nutzer-IDs in `DAILY_LIMIT_BYPASS_USER_IDS` eingetragen werden, getrennt durch Kommas. Diese Ausnahme gilt ausschließlich für die Anzahl der Einsendungen pro Tag. Ein offener Entwurf pro Person, Größenlimits, Dateiprüfungen und alle weiteren Schutzmechanismen bleiben aktiv.

## Vor dem Livegang

Die Zugangsdaten gehören niemals ins Repository. Backups von Datenbank und Dateispeicher sollten außerhalb des Servers liegen und regelmäßig testweise wiederhergestellt werden. Vor der Adventszeit empfiehlt sich ein kurzer Durchlauf auf einem Testserver: Einsendung senden, Bot neu starten, annehmen, ablehnen und die Veröffentlichung prüfen.

Viel Freude mit dem AdventsMärchenland. 🎄
