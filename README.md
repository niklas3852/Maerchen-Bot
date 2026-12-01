# AdventsMärchenland

![](https://t4.ftcdn.net/jpg/05/24/99/33/360_F_524993392_tR3RoTlHTdPYcFJgTydzFdHPjzrW8Gev.jpg)

AdventsMärchenland nimmt Beiträge ausschließlich über das persönliche Web-Portal entgegen. Discord dient danach nur noch der Moderation, Veröffentlichung und verlässlichen Statusbenachrichtigung.

Der Discord-Bot ist bewusst kein Chatbot: Er liest keine Direktnachrichten, stellt keine Slash-Commands bereit und verarbeitet keine Benutzer-Buttons, Modals oder Texte. Die einzigen interaktiven Discord-Elemente sind die signierten Annehmen-/Ablehnen-Buttons im festgelegten Moderationskanal.

## Ablauf

1. Eine Person meldet sich im Web-Portal mit Discord an, erstellt dort einen Beitrag und sendet ihn ab.
2. Der Veröffentlichungs-Worker schickt der Person per Discord-DM eine Empfangsbestätigung und legt die Einsendung im privaten Moderationskanal vor.
3. Das Moderationsteam nimmt den Beitrag dort mit einem Button an oder lehnt ihn ab.
4. Bei Annahme veröffentlicht der Worker den Beitrag im öffentlichen Channel und informiert die einsendende Person per Discord-DM.
5. Bei Ablehnung erhält die einsendende Person ausschließlich eine freundliche Discord-DM.

Nach der Empfangsbestätigung gibt es absichtlich keinen weiteren Dialog mit dem Bot. Antworten auf diese DMs, Nachrichten an den Bot sowie alte interaktive Nachrichten werden ignoriert.

## Architektur

Das Portal ist der einzige Einsendeweg. Beim Absenden legt die Portal-API in einer Datenbanktransaktion zwei Outbox-Aufträge an: die Empfangsbestätigung (`NOTIFY_SUBMITTED`) und die Moderationskarte (`SEND_MODERATION_CARD`). Der Worker verarbeitet diese Aufträge mit Wiederholungslogik. Annahmen erzeugen einen Veröffentlichungsauftrag; Ablehnungen erzeugen einen Ablehnungsauftrag.

Der Gateway-Bot benötigt ausschließlich den `Guilds`-Intent. Die privilegierten Intents `Message Content` und `Direct Messages` werden nicht verwendet. Damit kann der Bot keine eingehenden Nachrichten verarbeiten; der Worker kann weiterhin gezielt Status-DMs versenden.

Moderationsbuttons sind an Einsendungs-ID, Versionsnummer, Server, Moderationskanal und Moderationsrolle gebunden. Entscheidungen, Veröffentlichungen und Bereinigungen bleiben in PostgreSQL nachvollziehbar. Anhänge liegen in einem privaten S3-kompatiblen Speicher und werden vor der Moderation durch die Portal-API geprüft. Das Portal akzeptiert ausschließlich Bilder in JPEG, PNG (auch APNG), WebP, GIF oder AVIF; PDFs, Videos und andere Dokumente werden abgewiesen.

## Betrieb mit Docker

1. `config/.env.example` nach `config/.env.local` kopieren und nur die nicht-geheimen Werte ausfüllen.
2. Die Dateien unter `secrets/` mit echten, nicht versionierten Zugangsdaten anlegen. Dazu gehören insbesondere Datenbank-URL, Discord-Token, OAuth-Secret, S3-Zugangsdaten, Sitzungs-Secret und PostgreSQL-Passwort.
3. Im Discord Developer Portal den OAuth2-Login für das Portal konfigurieren. **Direktnachrichten** und **Message Content** müssen für den Bot nicht aktiviert werden. Zusätzlich `ADMIN_USER_ID` mit der numerischen Discord-ID der für den Betrieb verantwortlichen Person setzen; ohne diese Angabe startet die Produktionskonfiguration bewusst nicht.
4. Für den öffentlichen Betrieb `CADDY_DOMAIN` und `PORTAL_DISCORD_REDIRECT_URI` auf exakt dieselbe HTTPS-Domain setzen, DNS auf den Server zeigen lassen und in Discord genau diese Callback-URL hinterlegen. Caddy übernimmt Zertifikat, TLS und die Weiterleitung an die nur intern erreichbare Portal-API.
5. Migration, Portal, Gateway-Bot, Worker und den HTTPS-Proxy starten:

~~~bash
docker compose --env-file config/.env.local run --rm migrate
docker compose --env-file config/.env.local up -d --build
~~~

Für lokale Entwicklung wird der Portal-Port bewusst nur über das lokale Compose-Override veröffentlicht:

~~~bash
docker compose --env-file config/.env.local -f compose.yaml -f compose.local.yaml up --build
~~~

Der Proxy ist kein allgemeiner Forwarded-Header-Dienst: Die Portal-API vertraut `X-Forwarded-For` nur in der Produktions-Compose-Konfiguration, in der ausschließlich Caddy sie erreichen kann. Den Portal-Port niemals zusätzlich öffentlich veröffentlichen.

Beim Wechsel von einer älteren Version müssen die bestehenden globalen Slash-Commands einmalig gelöscht werden. Der Befehl ersetzt den Discord-Befehlskatalog durch eine leere Liste:

~~~bash
docker compose --env-file config/.env.local run --rm bot dist/discord/clear-commands.js
~~~

Der Bot braucht im Moderations- und Veröffentlichungschannel nur die Rechte zum Lesen, Schreiben, Einbetten und Anhängen von Dateien. Für Status-DMs muss Discord dem Bot erlauben, Direktnachrichten zu senden. Administrator-Rechte sind nicht nötig.

Das Portal meldet sich erst als bereit, wenn Datenbank, S3-kompatibler Speicher und ClamAV tatsächlich erreichbar sind; der Speicherprobe schreibt und entfernt dabei ein separates Health-Objekt. Der Worker wiederholt temporäre Outbox-Fehler mit Backoff höchstens achtmal. Danach bleibt der Job bewusst in `DEAD` (bei Veröffentlichungen zusätzlich `PUBLISH_FAILED`) für eine nachvollziehbare manuelle Prüfung – er wird durch einen Neustart nicht stillschweigend wiederbelebt.

Für den mitgelieferten lokalen Silo/MinIO-Speicher bleibt `S3_SERVER_SIDE_ENCRYPTION=none`, weil dort ohne eingerichteten KMS keine vom Client angeforderte Serververschlüsselung möglich ist. Bei einem S3-Anbieter oder MinIO mit konfiguriertem KMS kann die Variable auf `AES256` gesetzt werden. Die Verschlüsselung des Speichervolumes und der Zugriff auf den Bucket gehören unabhängig davon zum Serverbetrieb.

## Unveränderliche Releases

Ein erfolgreicher CI-Lauf für einen Push nach `main` startet getrennt davon die Release-Pipeline. Sie baut den Bot-/Worker- und Portal-Container erneut aus exakt diesem Commit, veröffentlicht sie mit dem vollständigen Git-SHA als Navigations-Tag in GHCR und erzeugt eine GitHub-Release-Datei `release-manifest.json`. Das Manifest enthält ausschließlich die beiden unveränderlichen `@sha256`-Image-Referenzen, den Commit und den CI-Zeitstempel. `latest` und `main` sind niemals Quelle eines Phase-2-Release-Manifests.

Die Pipeline akzeptiert ausschließlich erfolgreiche CI-Läufe aus diesem Repository und von `main`; Pull Requests, Forks und Produktionszugangsdaten erhalten keine Veröffentlichungsrechte. Die Container tragen außerdem den Quell-Repository- und Commit-Label, damit GHCR sie mit diesem Repository verknüpft. Die Pakete bleiben bei der ersten Veröffentlichung absichtlich privat – die spätere Pull-basierte Server-Automatisierung erhält in Phase 3 bei Bedarf nur ein separates, lokal gespeichertes Leserecht.

Die GitHub-Pipeline erzeugt zu jedem validierten Commit einen präzisen Release-Kandidaten und einen als `pending` markierten Eignungs-Eintrag. Der Eintrag bedeutet bewusst nur, dass CI den Release freigegeben hat: Der serverseitige Agent führt die tatsächliche Aktivierung aus und speichert deren Zustand lokal. Dadurch benötigt GitHub keinen SSH-, Docker- oder sonstigen Schreibzugriff auf die Produktion.

Nach jeder Veröffentlichung protokolliert die Pipeline die Zahl getaggter und ungetaggter GHCR-Manifeste, löscht aber noch nichts. Ein Build-Index kann ungetaggte Plattform- oder Provenance-Manifeste referenzieren; ihre Löschung könnte selbst bei erhaltenem SHA-Tag einen späteren Pull beschädigen. SHA-getaggte Releases – und damit mögliche aktive oder Rollback-Digests – werden durch Phase 2 niemals gelöscht. Eine zustandsbewusste Bereinigung folgt erst, wenn Phase 3 den aktiven und den Rollback-Stand auf dem Server protokolliert.

## Pull-basierte Produktiv-Aktivierung

Der Phase-3-Agent ist ein root-eigener systemd-One-Shot mit einem einminütigen Timer. Er ruft ausschließlich ausgehend HTTPS zu GitHub auf, akzeptiert nur ein exakt zum GitHub-Release passendes Manifest mit zwei `@sha256`-Image-Referenzen und zieht beide Images vor einem Containerwechsel. GitHub erhält dabei keinen eingehenden SSH- oder Docker-Zugang zum Server.

Der Agent nutzt eine separat installierte, root-eigene Compose-Datei ohne `build`-Direktiven. Beim Bootstrap versiegt er zudem die Produktionsumgebung und alle Secret-Dateien als root-eigene Momentaufnahme, damit ein Root-Timer nicht aus deploy-schreibbaren Pfaden liest. Vor Migrationen erstellt er einen lokalen PostgreSQL-Checkpoint, führt die Migration bei noch laufenden alten Diensten aus, ersetzt anschließend Portal, Bot und Worker nacheinander und prüft Container-Readiness, Portal-Health, Caddy und die öffentliche HTTPS-Seite. Bei einem Fehler nach einem Dienstwechsel stellt er ausschließlich einen bekannten vorherigen Bildstand wieder her; Volumes, Tabellen und Object-Storage-Inhalte werden nie entfernt. Der genaue Bootstrap-, Status- und Rollback-Ablauf steht in [ops/release-agent/README.md](ops/release-agent/README.md).

Automatisch aktualisiert werden ausschließlich die getesteten Anwendungsimages
(Portal inklusive Webseite, Bot, Worker und Migrationen). Root-nahe Host-Dateien
wie der Agent selbst, seine Compose-Datei, Caddy, systemd-Units sowie die
versiegelte Umgebung und Secrets bleiben absichtlich ein überprüfter lokaler
Administrationsschritt. Diese Grenze verhindert, dass ein Repository- oder
CI-Zugang allein Root-Verhalten auf dem Server verändern kann.

## Überwachung und Wiederherstellung

Phase 4 ergänzt einen root-eigenen Watchdog. Er prüft jede Minute die
Containerzustände, Neustarts im Zeitfenster, freien Speicher, frische lokale
PostgreSQL-Checkpoints und die öffentliche HTTPS-Seite. Nur Bot, Worker und
Portal dürfen bei einem Fehler kontrolliert neu erzeugt werden; PostgreSQL,
ClamAV und Caddy werden nie automatisch neu gestartet. Hinweise werden zuerst
haltbar in der Outbox gespeichert und anschließend als Discord-DM an die
konfigurierte Administrator-ID zugestellt.

Zusätzlich prüft ein GitHub-Workflow die öffentliche Website unabhängig vom
Server. Dafür wird ausschließlich das GitHub-Produktions-Secret
`OPERATIONS_WEBHOOK_URL` benötigt: ein Webhook in einen privaten
Operations-Discord-Channel. Er meldet genau eine Störung und eine Erholung.

Phase 5 enthält einen trockenen Rollback-Check, einen Restore-Test in einem
Wegwerf-PostgreSQL-Container und das kurze [Betriebs-Runbook](docs/OPERATIONS_RUNBOOK.md).
Diese Übungen berühren weder die laufende Datenbank noch Docker-Volumes.

## Texte und Gestaltung

Alle Discord-Texte, Embeds, Farben und Moderationsbuttons stehen in `config/message_config.json`. Die Datei enthält nur noch Moderation, öffentliche Veröffentlichung und die drei Status-DMs (eingegangen, veröffentlicht, abgelehnt) – keine Commands, Chat-Texte oder Einsendeformulare. Platzhalter wie `{{title}}`, `{{reference}}` und `{{publicChannelId}}` werden beim Senden eingesetzt. Die Datei wird beim Start geprüft; fehlt ein Eintrag oder ist sie ungültig, startet der Dienst bewusst nicht mit einer unvollständigen Oberfläche.

Nach Änderungen an `config/message_config.json` Bot und Worker neu starten.

## Feste Discord-Versandgrenzen

Die Entwurfsseite, Portal-API, Datenbank und der Worker erzwingen dieselbe, nicht per Umgebung konfigurierbare Policy: höchstens 10 Bilder, maximal 20 MiB pro Bild und maximal 20 MiB für alle Bilder einer Einsendung zusammen. Versanddateinamen werden auf 100 Zeichen begrenzt. Die Gesamtschranke lässt bewusst Reserve unter Discords 25-MiB-Request-Limit für Multipart-Metadaten und den Embed-Body. Der veröffentlichte Text darf nach dem Zusammenführen aller Textteile höchstens 4.096 UTF-16-Zeichen lang sein; dadurch passt er vollständig in die Embed-Beschreibung. Der Worker begrenzt darüber hinaus Nachrichtentext, Embed-Felder, Embed-Gesamtlänge und Button-Beschriftungen defensiv nach den Discord-API-Grenzen.

Die Grenzwerte wurden anhand der offiziellen [Discord Message Resource](https://docs.discord.com/developers/resources/message) und der aktuellen [Discord-Dateianhang-FAQ](https://support.discord.com/hc/de/articles/25444343291031-Dateianh%C3%A4nge-FAQ) festgelegt.

## Datenbereinigung

Der Worker bereinigt abgelaufene Sitzungen, OAuth-Versuche und nicht angehängte Portal-Uploads regelmäßig. Bei der Retention wird zuerst die Datenbanktransaktion abgeschlossen und ein dauerhafter Löschauftrag angelegt; erst danach werden die zugehörigen S3-Objekte entfernt. Dadurch kann ein fehlgeschlagener Speichervorgang keine weiterhin sichtbare Einsendung mit fehlenden Bildern erzeugen.

## Vor dem Livegang

Die Zugangsdaten gehören niemals ins Repository. Für diesen Betrieb werden keine zusätzlichen kostenpflichtigen Backups oder Server vorausgesetzt: Vor Migrationen erstellt der Release-Agent nur begrenzte lokale PostgreSQL-Checkpoints auf dem bestehenden Server. Diese sind ein Rückfallpunkt für einen kontrollierten Betrieb, aber kein Ersatz für eine externe Katastrophensicherung. Vor der Adventszeit empfiehlt sich ein kurzer Durchlauf gemäß [Betriebs-Runbook](docs/OPERATIONS_RUNBOOK.md).

Beim Start des Bot- und Worker-Prozesses wird der Discord-Account automatisiert auf **AdventsMärchenland** synchronisiert. Die Portal-Vorschauen verwenden denselben Namen.

Viel Freude mit dem AdventsMärchenland. 🎄
