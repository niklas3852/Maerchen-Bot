# 04 – Vue-Benutzerportal

## Ziel

Das Vue-Frontend ist ausschließlich der persönliche Arbeitsbereich der Einsendenden. Es enthält keine Moderationsansicht und keine Möglichkeit, Discord direkt zu beschreiben.

## Ansichten

### 1. Startseite

- kurze Erklärung des Einsendeprozesses;
- eine primäre Aktion: „Mit Discord anmelden“;
- Link zu Datenschutz/Regeln, sofern vorhanden.

### 2. Persönlicher Hub

- Begrüßung mit Discord-Anzeigename und Avatar;
- „Neuen Entwurf erstellen“;
- Liste aller eigenen Einsendungen mit Titel, Referenz, zuletzt geändert, Status und nächster Aktion;
- klare Statusfilter: Entwürfe, zur Bestätigung bereit, eingesendet, angenommen, veröffentlicht, abgelehnt, archiviert;
- kein künstliches Limit der gleichzeitig sichtbaren oder angelegten Entwürfe.

### 3. Entwurfseditor

- Titel;
- Textteile in ihrer endgültigen Reihenfolge;
- Dateien hinzufügen, Fortschritt und entfernbare Anhänge;
- sichtbare Validierungsfehler;
- automatisches Speichern mit deutlichem „gespeichert“-Zustand;
- Vorschau rechts auf Desktop, unterhalb auf kleinen Bildschirmen;
- „Zur Bestätigung prüfen“ und danach „Jetzt einsenden“ als bewusst getrennte, irreversible Aktion.

### 4. Detailseite nach Einsenden

- eingereichte Version schreibgeschützt;
- Status-Zeitleiste aus Datenbankstatus und Auditdaten;
- bei Annahme oder Ablehnung ein Hinweis, dass die Benachrichtigung zusätzlich per Discord-DM kommt;
- bei Veröffentlichung ein Link zum öffentlichen Discord-Post, sobald die Nachricht-ID vorhanden ist.

## Frontend-Regeln

- Keine Discord-Tokens im Browser.
- Jede API-Anfrage verwendet Cookie-Session und CSRF-Schutz.
- Die UI behandelt `409 Conflict` beim Einsenden als bereits erfolgte Einsendung und lädt den aktuellen Status nach.
- Status, die der Worker ändert, werden beim Öffnen/Wechseln der Seite neu geladen; Server-Sent Events oder WebSockets sind für Version 1 nicht nötig.
- Upload-Fehler müssen pro Datei verständlich und ohne Verlust anderer Eingaben angezeigt werden.
- Die Discord-Vorschau ist als Vorschau markiert. Der verbindliche Inhalt ist die spätere, bestehende Discord-Nachricht.

## Akzeptanzkriterien

- Ein angemeldeter Nutzer sieht niemals Daten einer anderen Discord-ID.
- Drei parallele Entwürfe lassen sich unabhängig bearbeiten und einreichen.
- Nach einem Browser-Reload bleibt ein gespeicherter Entwurf vollständig erhalten.
- Eine eingesendete Einsendung kann nicht mehr im Editor verändert werden.
- Die Oberfläche funktioniert für Maus, Tastatur und Mobilbreite.
