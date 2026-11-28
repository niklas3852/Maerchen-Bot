# 07 – Livegang und Rückweg

Die ausführbare Freigabe- und Rückweg-Prozedur steht in [07-livegang-betriebshandbuch.md](07-livegang-betriebshandbuch.md).

## Reihenfolge des Rollouts

1. Datenbankmigration in einem Wartungsfenster ausführen und prüfen.
2. Portal-Backend und Frontend ausrollen, aber noch nicht öffentlich verlinken.
3. OAuth Callback, Healthchecks, S3/ClamAV und Login mit einem Testkonto prüfen.
4. Mit einem Teamkonto eine angenommene und eine abgelehnte Einsendung vollständig durchspielen.
5. Portal-Link für eine kleine Testgruppe freigeben.
6. Metriken und Fehlerlogs beobachten: Logins, Uploadfehler, Outbox-Retries, fehlgeschlagene DMs, doppelte Moderationskarten.
7. Nach erfolgreicher Beobachtungsphase den Portal-Link für alle Nutzer freigeben.
8. Erst danach entscheiden, ob der bisherige DM-Eingang nur noch zum Portal verweist.

## Rückweg

- Der Bot und Worker bleiben unverändert deploybar und unabhängig vom Portal lauffähig.
- Bei Portalproblemen wird der öffentliche Portal-Link deaktiviert und der Discord-DM-Fallback wieder prominent aktiviert.
- Bereits eingereichte Web-Einsendungen bleiben in der Outbox und werden vom Worker weiter verarbeitet.
- Datenbankmigrationen werden nicht zurückgerollt, solange dadurch Portal-Daten verloren gingen. Der Rückweg ist eine Funktionsumschaltung, kein Datenverlust.

## Erfolgskriterien nach Livegang

- keine Änderung am Moderationsalltag;
- keine doppelten Public Posts;
- Nutzer können mehrere Entwürfe parallel verwalten;
- Status im Hub stimmt mit dem Discord-Entscheid und der tatsächlichen Veröffentlichung überein;
- Discord-DMs bleiben der verbindliche Benachrichtigungsweg.
