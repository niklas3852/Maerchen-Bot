# 05 – Discord-Brücke: Nachweis

Die Portal-API erzeugt beim Einsenden ausschließlich den bestehenden, deduplizierten Outbox-Job `SEND_MODERATION_CARD`. Der Publication Worker unterscheidet beim Verarbeiten bewusst nicht zwischen `WEB_PORTAL` und `DISCORD_DM`: Beide Ursprünge nutzen dieselben Funktionen für Moderationskarte, signierte Buttons, Annahme/Ablehnung, Discord-DM und Veröffentlichung.

Automatisierte Nachweise:

- `portal-api/internal/portal/store_integration_test.go`: Web-Entwurf, Anhang, Einsenden und genau ein `SEND_MODERATION_CARD`-Job in PostgreSQL.
- `tests/publication-worker.contract.test.ts`: Eine `WEB_PORTAL`-Einsendung erzeugt dieselbe Moderationskarte einschließlich Dateien wie eine Discord-DM-Einsendung und verwendet unverändert die bestehende Annahme-, Ablehnungs- und Veröffentlichungslogik.
- `tests/portal-intake-switch.test.ts`: Der Umschalter leitet ausschließlich neue DM-Starts weiter; vorhandene Discord-DM-Entwürfe bleiben im editierbaren Legacy-Ablauf.

Vor dem Livegang wird Paket 06 in einer Discord-Testumgebung als Staging-Protokoll ergänzt. Pro Testfall werden dort dokumentiert:

| Fall | Portal-Referenz / ID | Moderationsnachricht | Moderation | Discord-DM | Public-Post / Status im Hub |
| --- | --- | --- | --- | --- | --- |
| Annahme | aus PostgreSQL | Message-ID oder Link | Moderator-ID, `APPROVED` | Zustellung geprüft | Message-ID/Link, `PUBLISHED` |
| Ablehnung | aus PostgreSQL | Message-ID oder Link | Moderator-ID, `REJECTED` | Zustellung geprüft | kein Public-Post, `REJECTED` |

Dieses Protokoll benötigt echte Discord-Testzugänge und wird deshalb nicht mit produktiven Zugangsdaten im Repository simuliert.
