# 06 – Qualität, Sicherheit und Staging: Abnahmeprotokoll

Dieses Protokoll ist die verbindliche Abnahme für Paket 06. Es ergänzt die automatisierten Tests; echte Discord-, TLS-, ClamAV- und Speicherzugänge werden ausschließlich in der Staging-Umgebung verwendet und niemals im Repository dokumentiert.

## Implementierte Schutzgrenzen

- Der Portal-Container enthält Vue-Frontend und Go-API, läuft schreibgeschützt und hat nur ein `/tmp`-`tmpfs` für den Upload-Scan.
- Er erhält keinen Bot-Token und kein Interaktions-Signing-Secret. Er bekommt nur Datenbank-, S3-, Discord-OAuth- und einen eigenen Session-Signing-Secret.
- Die Session ist eine `HttpOnly`, `Secure`, `SameSite=Lax`-Cookie mit serverseitig gehashtem, zusätzlich HMAC-signiertem opaque Token.
- Jede Anfrage erhält eine Antwort-Header-Request-ID. Portal-Logs enthalten nur Route, Methode, Status, Dauer, Request-ID und – falls verfügbar – die Einsendungsreferenz. Query-Strings, OAuth-Codes, Cookies, Tokens und Dateiinhalte werden nicht geloggt.
- Login, Entwurfserstellung, Upload und Einsenden haben getrennte serverseitige Limits. In der Einzelinstanz-Compose-Installation gelten sie pro Client-IP (Login) beziehungsweise Discord-ID (angemeldete Aktionen).
- Der öffentliche Portal-Port ist in Compose an `127.0.0.1` gebunden. Vor externer Freigabe muss ein TLS-Reverse-Proxy davorstehen; `PORTAL_TRUST_PROXY=true` ist ausschließlich für diesen vertrauenswürdigen Proxy bestimmt.

## Automatisch nachgewiesen

| Bereich | Nachweis |
| --- | --- |
| OAuth/PKCE, State, sichere Rücksprünge | Go-Unit-Tests für PKCE, OAuth-Start sowie Abbruch, abgelaufenen und wiederholten Callback |
| Sessions und CSRF | Signatur-/Cookie-Tests sowie CSRF-Test für jede schreibende API-Anfrage |
| Besitzprüfung | Alle Detail-, Bearbeiten-, Löschen-, Vorschau-, Upload- und Einsenden-Routen geben für eine fremde Submission ein einheitliches `404` zurück |
| Datei-Policy | Tests für falsche Endung/Magic Bytes, Übergröße und simulierte EICAR-/Scanner-Ablehnung |
| Wiederholung und Limits | Outbox-Idempotenztest, Portal-Lifecycle-Test und Tests für Login-, Entwurf-, Upload- und Einsenden-Limits |
| Discord-Brücke | Worker-Vertragstest für identische Moderationskarte, Annahme, Ablehnung, DM und Veröffentlichung bei `WEB_PORTAL` |
| Betrieb | Datenbankbereiter `/healthz`, SPA-Routen-Fallback, Sicherheitsheader, Request-ID-/Log-Schutz sowie Docker-Image-Build |

## Staging-Voraussetzungen

1. Eine isolierte Discord-Testanwendung und ein Testserver mit privatem Moderations- und Public-Channel stehen bereit.
2. `PORTAL_PUBLIC_URL` und `PORTAL_DISCORD_REDIRECT_URI` zeigen auf dieselbe HTTPS-Origin; exakt `https://…/auth/discord/callback` ist in Discord hinterlegt.
3. Die Dateien `secrets/discord_oauth_client_secret` und `secrets/portal_session_signing_secret` sind vorhanden, besitzen restriktive Rechte und sind nicht versioniert. Der Session-Secret wird mit mindestens 32 zufälligen Bytes erzeugt.
4. Ein TLS-Reverse-Proxy leitet ausschließlich an `127.0.0.1:${PORTAL_HOST_PORT:-8080}` weiter und setzt nur dort bei Bedarf `X-Forwarded-For`. Danach darf `PORTAL_TRUST_PROXY=true` gesetzt werden.
5. PostgreSQL, privater S3-Bucket/MinIO und ClamAV laufen getrennt. Der Bucket ist nicht öffentlich lesbar oder schreibbar.

Vor der ersten Anmeldung:

~~~bash
docker compose --env-file config/.env build portal
docker compose --env-file config/.env up -d migrate clamav portal
docker compose --env-file config/.env ps
curl --fail http://127.0.0.1:${PORTAL_HOST_PORT:-8080}/healthz
~~~

`PORTAL_INTAKE_ENABLED` bleibt bis zur erfolgreichen Abnahme auf `false`.

## Manueller Staging-Durchlauf

Für jeden Testfall werden Zeit, Discord-Testkonto, Portal-Referenz, Request-ID aus der Antwort und – soweit vorhanden – Discord-Message-IDs in einem nicht versionierten Betriebsprotokoll festgehalten.

| Fall | Durchführung | Erwartung / Nachweis |
| --- | --- | --- |
| Login-Erfolg | Discord-Login mit Testkonto | Hub zeigt ausschließlich dessen Entwürfe; Cookie ist `HttpOnly`, `Secure`, `SameSite=Lax` |
| Login-Abbruch, State-Ablauf, Callback-Wiederholung | OAuth abbrechen; alten Callback nach Ablauf/Verbrauch erneut öffnen | Fehler ohne Session; keine OAuth-Werte in Portal-Logs |
| Parallelentwürfe | Drei Entwürfe erstellen und getrennt bearbeiten | Alle erscheinen im Hub und bleiben unabhängig editierbar |
| Text, Bild, PDF, keine Datei | Jeweils einen vollständigen Entwurf einsenden | Genau ein `SEND_MODERATION_CARD` je Referenz; alle vier Karten entsprechen dem Discord-Referenzablauf |
| Ablehnung | Bestehenden Discord-Button klicken | Bestehende Ablehnungs-DM, kein Public-Post, Hub `REJECTED` |
| Annahme und Veröffentlichung | Bestehenden Discord-Button klicken | Bestehende Annahme-DM, genau ein Public-Post, Hub erst `APPROVED`, dann `PUBLISHED` mit Link |
| Worker-Neustart | Worker zwischen Annahme und Versand neu starten | Veröffentlichung wird nach Retry einmalig ausgeführt |
| Doppelklick/Netzfehler | Einsenden doppelt auslösen, Browser während Antwort unterbrechen und wiederholen | Antwort ist idempotent, genau eine Moderationskarte |
| Legacy-Fallback | Vor Aktivierung einen Discord-DM-Entwurf erzeugen, danach Portal aktivieren | Alter Entwurf bleibt in Discord lesbar, editierbar und abschließbar |
| Fremdzugriff | Mit zweitem Konto IDs aus Browser/URL des ersten Kontos aufrufen | Einheitlich `404`; keine Inhalte, Anhänge oder Status sichtbar |
| CSRF und Limits | Schreibende Anfrage ohne CSRF wiederholen; Login, Draft, Upload, Submit über die Limits hinaus auslösen | `403` für CSRF, `429` mit `Retry-After` für Limits; keine Nebenwirkung nach Ablehnung |
| Upload-Abwehr | Falsche Endung/Magic Bytes, Übergröße und EICAR-Testdatei übergeben | Keine Verknüpfung/kein Objekt im Bucket; ClamAV lehnt die EICAR-Datei ab |
| Log-Inspektion | Portal-Logs nach Login, Upload und Fehlern prüfen | Jede Anfrage hat Request-ID, einschlägige Referenzen sind korrelierbar, keine Codes/Tokens/Cookies/Dateiinhalte |

Ein fehlgeschlagener Sicherheits- oder Discord-Test blockiert Paket 07.

## Backup und Wiederherstellung

Diese Übung findet in einer separaten Staging-Datenbank und einem Staging-Bucket statt, nie gegen die Produktion. Der Nachweis enthält Datum, Operator, Prüfsumme, Speicherort, wiederhergestellte Referenz und das Ergebnis des folgenden Integritätstests.

1. PostgreSQL-Sicherung erstellen und Prüfsumme außerhalb des Servers ablegen:

~~~bash
docker compose --env-file config/.env exec -T postgres pg_dump -U maerchen -d maerchen --format=custom > portal-staging.dump
shasum -a 256 portal-staging.dump
~~~

2. Die Object-Storage-Versionierung bzw. den providerseitigen Snapshot für den privaten Staging-Bucket prüfen. Eine Testdatei samt zugehörigem Datenbankeintrag gezielt in einen separaten Wiederherstellungspräfix zurückspielen; sie darf nicht öffentlich abrufbar werden.
3. In eine **leere, isolierte** PostgreSQL-Instanz wiederherstellen, Migrationen prüfen und eine Portal-Referenz samt Attachment-Zähler und Audit-Verlauf vergleichen:

~~~bash
pg_restore --clean --if-exists --no-owner --dbname "$STAGING_RESTORE_DATABASE_URL" portal-staging.dump
~~~

4. Gegen die wiederhergestellte Umgebung `go test -count=1 ./portal-api/internal/portal` sowie einen Login-/Hub-Lesezugriff ausführen. Erst ein dokumentierter erfolgreicher Durchlauf erfüllt die Backup-Abnahme.

## Rückweg während des Piloten

Bei Portalproblemen wird `PORTAL_INTAKE_ENABLED=false` gesetzt und Bot/Worker neu gestartet. Der Discord-DM-Einstieg ist dann sofort wieder der Hauptweg. Das Portal kann anschließend gestoppt werden; bereits eingereichte `WEB_PORTAL`-Datensätze und ihre Outbox-Jobs bleiben erhalten und werden durch den unveränderten Worker weiter verarbeitet. Datenbankmigrationen und Portal-Daten werden nicht zurückgerollt oder gelöscht.
