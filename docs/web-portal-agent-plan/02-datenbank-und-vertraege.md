# 02 – Datenbank und Verträge

## Ziel

Die vorhandene Datenbank wird sicher für mehrere Web-Entwürfe, Sessions und Web-Uploads erweitert. Die bestehende Node-Migration bleibt der einzige Migrationseinstieg, damit Bot, Worker und Go-Portal immer denselben Schema-Stand verwenden.

## Konkrete Migrationen

Neue Migrationen werden ausschließlich am Ende von `src/db/migrations.ts` ergänzt. Bereits ausgelieferte Migrationen nie ändern.

### Mehrere Entwürfe

- `submissions_one_open_draft_per_author_idx` entfernen.
- Den nicht eindeutigen Index für offene Entwürfe behalten oder passend erweitern.
- Kein Tageslimit für über das Portal erzeugte Entwürfe oder Einsendungen anwenden. Das bisherige Discord-DM-Limit bleibt nur bestehen, solange dieser Legacy-Eingang aktiviert ist.

### Herkunft sauber modellieren

Die Daten müssen ausdrücken können, ob sie aus Discord-DM oder dem Webportal stammen:

- `submissions.origin` mit `DISCORD_DM` als Backfill/Default und `WEB_PORTAL` für neue Web-Entwürfe;
- entsprechende Herkunft oder neutrale Quell-ID für Textteile und Anhänge;
- vorhandene `discord_message_id`- und `source_message_id`-Werte nicht überschreiben oder verlieren.

Für Web-Textteile und Dateien wird eine serverseitig erzeugte, eindeutige Quell-ID verwendet. Der bestehende Worker benötigt dadurch keine Sonderbehandlung; für die Discord-Ausgabe zählen weiterhin Inhalt und Speicherobjekt.

### Neue Portal-Tabellen

| Tabelle | Mindestinhalt | Zweck |
| --- | --- | --- |
| `web_sessions` | gehashte Session-ID, `author_id`, Ablaufzeit, erstellt/zuletzt benutzt | sichere Browser-Session |
| `oauth_login_attempts` | gehashter `state`, PKCE-Verifier, Ablaufzeit, sichere Rücksprung-URL | CSRF-sicherer Discord-Login |
| `portal_uploads` | Upload-ID, `submission_id`, Speicher-Key, Größe, Hash, Typ, Scanstatus, Ablaufzeit | temporäre und geprüfte Browser-Uploads |

Die Tabellen erhalten Fremdschlüssel, Ablauf-Indizes und restriktive Rechte. Es werden keine OAuth Access- oder Refresh-Tokens dauerhaft gespeichert, da das Portal nur die Identität benötigt.

## Vertragsdefinitionen

### Datenbank-/Worker-Vertrag

Das Go-Backend darf beim Einsenden in **einer** PostgreSQL-Transaktion nur Folgendes tun:

1. prüfen, dass der Entwurf dem angemeldeten Nutzer gehört und `DRAFT` ist;
2. Inhalt und Anhänge unveränderlich als einsendebereite Version festschreiben;
3. Status auf `IN_REVIEW` setzen;
4. Audit-Ereignis schreiben;
5. einen deduplizierten Outbox-Job `SEND_MODERATION_CARD` einfügen.

Es darf keine Discord-API aufrufen. Der bestehende `PublicationWorker` verarbeitet den Job unverändert.

### HTTP-Vertrag des Go-Backends

| Methode | Pfad | Ergebnis |
| --- | --- | --- |
| `GET` | `/auth/discord/start` | Login bei Discord starten |
| `GET` | `/auth/discord/callback` | OAuth-Code prüfen, Session erstellen, zum Hub zurückleiten |
| `POST` | `/api/logout` | Session beenden |
| `GET` | `/api/me` | eingeloggter Nutzer |
| `GET` | `/api/submissions` | nur eigene Einsendungen, filterbar nach Status |
| `POST` | `/api/submissions` | neuen Web-Entwurf erzeugen |
| `GET` | `/api/submissions/{id}` | eigenen Entwurf/Einsendung mit Teilen und Anhängen |
| `PUT` | `/api/submissions/{id}` | nur eigenen `DRAFT` atomar speichern |
| `DELETE` | `/api/submissions/{id}` | nur eigenen `DRAFT` verwerfen |
| `POST` | `/api/submissions/{id}/uploads` | Datei hochladen, prüfen und an `DRAFT` anhängen |
| `DELETE` | `/api/submissions/{id}/uploads/{assetId}` | Datei aus eigenem `DRAFT` entfernen |
| `GET` | `/api/submissions/{id}/preview` | kanonisches Vorschau-Modell liefern |
| `POST` | `/api/submissions/{id}/submit` | `DRAFT` einmalig nach `IN_REVIEW` überführen |

Alle `/api`-Pfade außer den OAuth-Endpunkten verlangen eine gültige Session. Nicht gefundene und fremde IDs liefern dieselbe neutrale Fehlerantwort.

## Akzeptanzkriterien

- Migration läuft auf einer Kopie der Bestandsdatenbank durch.
- Bestehende Einsendungen bleiben lesbar und veröffentlichbar.
- Zwei `DRAFT`-Einsendungen mit derselben `author_id` lassen sich parallel anlegen.
- Ein testweiser `WEB_PORTAL`-Datensatz mit Outbox-Job wird ohne Worker-Code-Sonderfall als Moderationskarte verarbeitet.
- Migration und Repository-Vertrag sind mit automatisierten Tests abgesichert.
