# 00 – Unveränderliche Regeln

Dieses Dokument ist vor jeder Codeänderung zu lesen. Es ist die Produktgrenze für alle Folgepakete.

## Was unverändert bleibt

Die folgenden vorhandenen Komponenten bleiben die alleinige Quelle für Moderation und Veröffentlichung:

- `src/modules/moderation/interaction-handler.ts`
- `src/modules/publication/worker.ts`
- `src/discord/messages.ts`
- `config/message_config.json`
- die vorhandenen Tabellen `outbox_jobs`, `review_decisions` und `audit_events`

Insbesondere bleiben unverändert:

- Discord-Moderationschannel und Moderatorrollen;
- Embed-Inhalt, Anhänge, Buttons und Signierung der Moderationskarte;
- Annahme-/Ablehnungsbuttons in Discord;
- Discord-DM bei Annahme oder Ablehnung;
- Veröffentlichung im bisherigen Public Channel;
- Outbox-Retries und Schutz vor doppelter Veröffentlichung.

## Was das Portal darf und nicht darf

| Das Portal darf | Das Portal darf nicht |
| --- | --- |
| Entwürfe anlegen, bearbeiten, verwerfen und einreichen | in Discord moderieren |
| Dateien nach der bestehenden Dateipolicy speichern | direkt in einen Discord-Channel senden |
| `SEND_MODERATION_CARD` in die Outbox einstellen | `APPROVED`, `REJECTED`, `PUBLISHING` oder `PUBLISHED` setzen |
| Status und Verlauf des eigenen Nutzers lesen | Entwürfe oder Daten anderer Nutzer lesen |
| einen Entwurf vor dem Einsenden ändern oder löschen | eine bereits eingesendete Version still verändern |

## Zugriffs- und Statusregeln

- Die stabile Discord-User-ID ist die Benutzer-ID im Portal (`author_id`). Anzeigename und Avatar sind nur Anzeigeinformationen.
- Ein Nutzer darf beliebig viele `DRAFT`-Datensätze besitzen. Das bisherige Datenbanklimit „ein Entwurf je Nutzer“ wird entfernt.
- Ein Nutzer darf nur Datensätze mit seinem eigenen `author_id` lesen oder verändern.
- Nur `DRAFT` darf vom Nutzer verändert oder gelöscht werden.
- `DRAFT` mit `draft_stage = COMPLETE` erscheint im Hub als „zur Bestätigung bereit“.
- `IN_REVIEW` erscheint als „eingesendet / in Prüfung“.
- `APPROVED`, `PUBLISHING`, `PUBLISHED`, `REJECTED`, `PUBLISH_FAILED`, `CANCELLED` und `EXPIRED` werden aus dem vorhandenen Statusmodell angezeigt; sie werden nicht durch das Portal neu erfunden.
- Beim Einsenden wird ein Audit-Event geschrieben und genau ein deduplizierter `SEND_MODERATION_CARD`-Job erzeugt.

## Sicherheitsregeln

- Discord OAuth läuft als Authorization-Code-Flow mit PKCE, `state`, exakter Redirect-URI und Scope `identify`.
- Discord Client Secret, Bot Token, S3-Zugang und Datenbankpasswort bleiben ausschließlich serverseitig bzw. in Docker Secrets.
- Browser-Sessions liegen nur in sicheren, `HttpOnly`, `Secure`, `SameSite=Lax` Cookies. Keine Discord Access Tokens im Browser oder Local Storage.
- Alle schreibenden API-Endpunkte schützen gegen CSRF, prüfen Nutzerbesitz und begrenzen Anfragen.
- Uploads bleiben privat, werden vor dem Verknüpfen gescannt und folgen den bereits bestehenden Größen- und Dateitypgrenzen.

## Definition of Done für dieses Paket

Der Agent bestätigt schriftlich im Pull Request bzw. Übergabeprotokoll, dass er diese Regeln gelesen hat. Es gibt in diesem Paket bewusst keine Produktcode-Änderung.
