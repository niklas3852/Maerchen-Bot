# Marmeladenoma Portal

Das Vue-Frontend ist der persönliche Arbeitsbereich für Einsendende. Es spricht ausschließlich mit der Go-Portal-API auf derselben Origin und übermittelt keine Discord-Tokens an den Browser.

## Lokale Entwicklung

```bash
npm install
npm run dev
npm test
npm run build
```

Der Vite-Server zeigt ohne Portal-API die öffentliche Anmeldeseite. Lokal leitet er `/api` und `/auth` standardmäßig an `http://127.0.0.1:8080` weiter; mit `PORTAL_API_ORIGIN` lässt sich dieses Ziel ändern. Für den vollständigen Ablauf wird die Anwendung hinter derselben Domain wie `portal-api` ausgeliefert; die API-Session bleibt dabei ein `HttpOnly`-Cookie.

## Sicherheits- und Ablaufgrenzen

- Jede schreibende Anfrage enthält den vom Server gelieferten CSRF-Token.
- Einreichen verwendet einen zufälligen `Idempotency-Key` und lädt bei einem Konflikt den aktuellen Status.
- Die Discord-Vorschau enthält keine Moderationsaktionen und ist ausdrücklich nicht die verbindliche Discord-Nachricht.
- Das Portal erzeugt keine Discord-Nachrichten. Nach dem Einsenden übernimmt der bestehende TypeScript-Worker unverändert Moderation, Discord-DM und Veröffentlichung.
