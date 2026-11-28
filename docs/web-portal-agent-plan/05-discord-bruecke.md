# 05 – Discord-Brücke und Umschaltung

## Ziel

Eine Web-Einsendung muss für den bestehenden Discord-Worker so aussehen, als wäre sie regulär zum Moderieren bereitgestellt worden. Die Moderatoren merken außer dem Ursprungshinweis in der Datenhistorie keinen Ablaufunterschied.

## Konkrete Integrationsarbeit

1. Einen Testdatensatz über die Go-API anlegen, Dateien hochladen und einsenden.
2. Prüfen, dass exakt ein `SEND_MODERATION_CARD`-Job erzeugt wird.
3. Den unveränderten bestehenden Worker ausführen lassen.
4. Die erzeugte Discord-Moderationskarte gegen die Referenztests aus Paket 01 vergleichen.
5. Mit den bestehenden Discord-Buttons annehmen und ablehnen.
6. Verifizieren, dass der Worker die vorhandenen Jobs `PUBLISH_SUBMISSION` und `NOTIFY_REJECTION` verarbeitet und die bestehende DM-/Public-Channel-Logik nutzt.
7. Prüfen, dass der Portal-Hub nach jedem Statuswechsel den neuen Datenbankstatus anzeigt.

## Übergang vom bisherigen privaten Discord-Formular

Die alte DM-Eingabe wird nicht ohne Übergangsphase gelöscht.

- Zunächst wird das Webportal per Konfigurationsschalter aktiviert, während der bestehende Discord-DM-Eingang weiterhin als Fallback verfügbar bleibt.
- Der `/start`- bzw. `!start`-Einstieg kann anschließend eine freundliche Nachricht mit Portal-Link anzeigen. Die alten Entwürfe müssen noch lesbar und abschließbar bleiben.
- Erst nach einem erfolgreichen Staging- und begrenzten Produktivtest entscheidet das Team, ob neue DM-Entwürfe abgeschaltet werden.
- Selbst nach dieser Umschaltung bleiben Discord-DMs für Annahme, Ablehnung und Veröffentlichungsbenachrichtigungen vollständig aktiv.

## Verbotene Änderungen

- Keine neue Moderationswebsite.
- Keine neuen Discord-Moderationsbuttons.
- Keine Änderung der Moderatorrollen, Kanal-IDs oder Public-Channel-Logik.
- Keine Veröffentlichung aus Go oder Vue.
- Keine Umgehung der vorhandenen Outbox- und Deduplizierungslogik.

## Akzeptanzkriterien

Für je eine angenommene und abgelehnte Web-Einsendung existiert ein Testprotokoll mit:

1. Portal-Referenz und Datenbank-ID;
2. Link/ID der Moderationsnachricht;
3. Moderator-ID und Entscheidung;
4. Nachweis der passenden Discord-DM;
5. bei Annahme: Link/ID der Public-Channel-Nachricht;
6. sichtbarem Endstatus im Hub.
