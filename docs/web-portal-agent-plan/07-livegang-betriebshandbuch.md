# 07 – Kontrollierter Livegang und Rückweg

Dieses Betriebshandbuch setzt die Abnahme aus Paket 06 voraus. Es ersetzt keinen Staging-Nachweis: Ohne dokumentierten erfolgreichen Discord-, TLS-, S3-, ClamAV- und Backup-Durchlauf bleibt der Portal-Link deaktiviert.

## Freigabestufen

| Stufe | `.env`-Zustand | Sichtbarkeit | Weiter erst wenn |
| --- | --- | --- | --- |
| Vorbereitet | `PORTAL_INTAKE_ENABLED=false`, leere Pilotliste | Portal läuft hinter TLS, niemand wird aus Discord verlinkt | Healthcheck, OAuth-Callback und Teamtests sind grün |
| Pilot | `PORTAL_INTAKE_ENABLED=false`, `PORTAL_INTAKE_PILOT_USER_IDS=<Discord-IDs>` | Nur diese IDs erhalten bei einem neuen Start den Portal-Link | Alle Pilotfälle und die Beobachtungsphase sind dokumentiert |
| Global | `PORTAL_INTAKE_ENABLED=true`, leere Pilotliste | Alle neuen Starts erhalten den Portal-Link | Keine Promotion-Blocker in Statusbericht und Moderation |
| Rückweg | Beide Intake-Schalter deaktiviert | Neue Starts bleiben im Discord-DM-Ablauf | Ursache ist erfasst, Portal-Daten bleiben erhalten |

Die Pilotliste akzeptiert ausschließlich stabile numerische Discord-User-IDs. Sie beeinflusst nur **neue** Entwürfe. Bestehende Discord-DM-Entwürfe bleiben unabhängig von der Stufe bearbeitbar; Moderationskarten, Buttons, Discord-DMs und Veröffentlichungen bleiben unverändert.

## Vorbereitung im Wartungsfenster

1. `main` ausrollen und die Zugangsdaten sowie die Discord-OAuth-Redirect-URI kontrollieren.
2. `PORTAL_PUBLIC_URL` und `PORTAL_DISCORD_REDIRECT_URI` auf exakt dieselbe HTTPS-Origin setzen. Der Portal-Port bleibt ausschließlich an `127.0.0.1` gebunden; der Reverse Proxy ist der einzige öffentliche Einstieg.
3. `PORTAL_STAGING_APPROVED=true` erst nach abgeschlossenem Paket-06-Protokoll setzen. Dieser Wert ist eine ausdrückliche menschliche Freigabe, kein technischer Ersatz für die Prüfung.
4. Das Portal ohne Discord-Link deployen:

~~~bash
scripts/portal-rollout.sh preflight
scripts/portal-rollout-status.sh 30m
~~~

Der Preflight baut das Portal, führt die Migration aus, startet ClamAV und Portal, prüft den lokalen Healthcheck und lässt den DM-Einstieg deaktiviert. Datenbankmigrationen werden nicht zurückgerollt.

## Pilot und Beobachtungsphase

1. Eine kleine, bekannte Testgruppe als kommagetrennte Discord-IDs in `PORTAL_INTAKE_PILOT_USER_IDS` eintragen; `PORTAL_INTAKE_ENABLED=false` lassen.
2. Das Staging-Protokoll für mindestens eine Annahme und eine Ablehnung mit Teamkonto wiederholen. Der bestehende Discord-Moderationsalltag ist dabei die Referenz.
3. Den Pilot aktivieren:

~~~bash
scripts/portal-rollout.sh pilot
scripts/portal-rollout-status.sh 30m
~~~

4. Während der vereinbarten Beobachtungsphase den Statusbericht und die Portal-Logs wiederholt prüfen. Promotion wird blockiert bei `RETRY`/`DEAD`-Outbox-Jobs, `PUBLISH_FAILED`, Portal-`5xx`, fehlgeschlagenen Discord-DMs, mehr als einem Moderationsjob pro Einsendung oder wiederverwendeten Public-Message-IDs.
5. Im nicht versionierten Betriebsprotokoll mindestens festhalten: Zeitfenster, Release-Commit, Operator, Pilot-IDs, Portal-Referenzen, Request-IDs, Moderations- und Public-Message-IDs, DM-Nachweis, Status im Hub und Entscheidung zur Freigabe.

## Globale Freigabe

Erst nach positivem Pilotnachweis `PORTAL_PILOT_APPROVED=true` setzen, die Pilotliste leeren und `PORTAL_INTAKE_ENABLED=true` konfigurieren:

~~~bash
scripts/portal-rollout.sh global
scripts/portal-rollout-status.sh 30m
~~~

Der DM-Einstieg wird dadurch nicht gelöscht: Er leitet nur neue Starts ins Portal. Erst nach einer weiteren stabilen Beobachtungsphase entscheidet das Team separat, ob dieser Verweis dauerhaft bleiben soll.

## Sofortiger Rückweg

Bei OAuth-, Upload-, Moderations-, DM- oder Veröffentlichungsproblemen:

1. `PORTAL_INTAKE_ENABLED=false` setzen und `PORTAL_INTAKE_PILOT_USER_IDS` leeren.
2. Den Rückweg aktivieren:

~~~bash
scripts/portal-rollout.sh rollback
scripts/portal-rollout-status.sh 30m
~~~

3. Den Portal-Link im Reverse Proxy beziehungsweise in externen Hinweisen entfernen, Ursache und betroffene Referenzen festhalten und den Discord-DM-Einstieg prüfen.

Der Rückweg startet nur Bot und Worker mit der sicheren Konfiguration neu. Bereits eingereichte Portal-Einsendungen werden nicht gelöscht: Ihre Outbox-Jobs bleiben für den bestehenden Worker verfügbar. Das Portal darf danach gestoppt werden, Datenbankmigrationen werden nicht zurückgerollt.
