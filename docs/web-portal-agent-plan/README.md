# Web-Portal: Ablaufplan für die Umsetzung

## Ziel

Das Portal ersetzt **nur** die Eingabe einer Einsendung im privaten Discord-Chat.
Die bestehende Moderation und Veröffentlichung bleiben unverändert:

1. Ein Nutzer meldet sich auf der Website mit Discord an.
2. Er verwaltet mehrere Entwürfe, lädt Dateien hoch, prüft eine Vorschau und reicht einen Entwurf ein.
3. Der bestehende Worker erstellt daraus weiterhin die heutige Moderationskarte im bestehenden Discord-Moderationschannel.
4. Moderatoren nehmen oder lehnen dort weiterhin mit den bestehenden Buttons ab.
5. Der bestehende Worker sendet weiterhin die Discord-DM und veröffentlicht unverändert in den bestehenden Public Channel.
6. Das Portal liest den Status aus derselben Datenbank und zeigt ihn dem Nutzer an.

**Wichtig:** Das Portal sendet niemals selbst Discord-Nachrichten und es gibt kein neues Moderations-Backend.

## Feste technische Entscheidung

| Bereich | Technologie | Aufgabe |
| --- | --- | --- |
| Bestehender Bot und Worker | Node.js / TypeScript | Moderationskarte, Moderationsbuttons, Discord-DM, Veröffentlichung |
| Neues Portal-Backend | Go | Discord OAuth, Web-Session, Entwürfe, Uploads, Einsenden, Status-API |
| Neues Portal-Frontend | Vue 3 + TypeScript | Benutzer-Hub, Editor, Datei-Upload, Statusansicht, Vorschau |
| Gemeinsame Infrastruktur | PostgreSQL, S3-kompatibler Speicher, ClamAV, Docker Compose | Bestehende dauerhafte Daten, Dateien, Scan und Betrieb |

Das Go-Backend schreibt ausschließlich in die vorhandene PostgreSQL-Datenbank und in die bereits vorhandene Outbox. Der vorhandene TypeScript-Worker bleibt alleiniger Sender nach Discord.

## Reihenfolge: genau ein Arbeitspaket gleichzeitig

| Reihenfolge | Paket | Start erst wenn | Fertig wenn |
| --- | --- | --- | --- |
| 00 | [Unveränderliche Regeln](00-invarianten.md) | sofort | alle Beteiligten haben die Grenzen verstanden |
| 01 | [Bestehenden Ablauf absichern](01-baseline.md) | 00 | automatisierte Referenztests schützen Discord-Ausgabe |
| 02 | [Datenbank und Verträge](02-datenbank-und-vertraege.md) | 01 | Migrationen und API-/Outbox-Verträge geprüft sind |
| 03 | [Go-Portal-Backend](03-go-portal-api.md) | 02 | OAuth, Sessions, Entwürfe, Uploads und Einsenden funktionieren |
| 04 | [Vue-Benutzerportal](04-vue-benutzerportal.md) | 03 | Nutzer alle Entwürfe und Status selbst verwalten können |
| 05 | [Discord-Brücke und Umschaltung](05-discord-bruecke.md) | 04 | Portal-Einsendungen exakt im heutigen Moderationschannel landen |
| 06 | [End-to-End-Qualität](06-qualitaet-und-staging.md) | 05 | Tests, Security-Checks und Staging-Durchlauf bestanden sind |
| 07 | [Livegang](07-livegang.md) | 06 | kontrollierter Rollout und Rückweg vorbereitet sind |

Kein Agent beginnt ein späteres Paket, weil alle Pakete dieselbe Datenbank und denselben Outbox-Vertrag berühren. Kleine Korrekturen an einem bereits abgeschlossenen Paket nur mit Testanpassung und dokumentierter Begründung.

## Der verbindliche Systemfluss

```text
Vue-Portal -> Go API -> PostgreSQL + S3/ClamAV
                         |
                         | Outbox: SEND_MODERATION_CARD
                         v
                  bestehender TypeScript-Worker
                         |
                         v
           bestehender Discord-Moderationschannel
                         |
       bestehende Moderationsbuttons in Discord
                         |
                         v
                  bestehender TypeScript-Worker
                  /                         \
                 v                           v
       bestehende Discord-DM      bestehender Public Channel
                 \
                  v
         PostgreSQL-Status -> Vue-Hub
```

## Abnahme auf einen Blick

Eine Portal-Einsendung ist erst fertig integriert, wenn eine Testeinsendung nachweislich:

1. als `IN_REVIEW` in PostgreSQL steht,
2. die identische Moderationskarte im bisherigen Channel erzeugt,
3. dort mit den bisherigen Buttons entscheidbar ist,
4. nach Annahme die bestehende Discord-DM erhält,
5. im bisherigen Public Channel veröffentlicht wird,
6. im Web-Hub als `PUBLISHED` sichtbar wird.

Die Details und Akzeptanzkriterien stehen in den einzelnen Arbeitspaketen.
