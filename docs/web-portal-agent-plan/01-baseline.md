# 01 – Bestehenden Ablauf absichern

## Ziel

Vor dem Portal muss der aktuelle Discord-Ablauf durch Tests eingefroren werden. Das verhindert, dass eine Web-Einsendung später zwar technisch ankommt, aber eine andere Moderationskarte oder einen anderen Veröffentlichungsablauf auslöst.

## Arbeitsauftrag

1. Bestehende Testbasis ausführen:

   ```bash
   npm test
   npm run check
   ```

2. Für eine feste `SubmissionDetail`-Fixture Referenztests ergänzen für:
   - `moderationMessage(...)` aus `src/discord/messages.ts`;
   - `publicMessage(...)` aus `src/discord/messages.ts`;
   - `moderationComponents(...)`, einschließlich signierter Button-IDs;
   - die Statusübergänge von `decide(...)` und die dabei entstehenden Outbox-Jobs.

3. Die Fixture muss enthalten: Titel, mehrere Textteile, mindestens ein Bild und eine andere Datei. Sie darf keine echten Nutzerdaten oder Secrets enthalten.

4. Einen Integrationstest für den Worker schreiben, der mit einem gemockten Discord-Client zeigt:
   - `IN_REVIEW` erzeugt genau eine Moderationsnachricht;
   - `APPROVED` erzeugt die Public-Message und die Annahme-DM;
   - `REJECTED` erzeugt die Ablehnungs-DM;
   - der erneute Durchlauf keine zweite Public-Message erzeugt.

## Nicht tun

- Keine neue UI bauen.
- Keine vorhandenen Texte oder Embeds „aufräumen“.
- Keine bestehende Migration umschreiben; nur neue Migrationen ergänzen.

## Übergabe an Paket 02

- alle Tests sind grün;
- der genaue Referenztest-Dateiname und der Befehl zum Ausführen sind in der Übergabe genannt;
- Änderungen an Discord-Ausgaben sind ausgeschlossen oder ausdrücklich als Blocker gemeldet.
