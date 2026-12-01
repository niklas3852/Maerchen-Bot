# Pull-basierter Produktionsagent

Der Agent aktiviert nur Release-Manifeste aus `main`, die bereits durch die
GitHub-Qualitätsprüfung und die Immutable-Release-Pipeline gelaufen sind. Er
benötigt weder eine GitHub-SSH-Verbindung noch einen zusätzlichen offenen Port.

## Sicherheitsmodell

- `/usr/local/lib/maerchen-bot/` enthält den Agenten, die Produktions-Compose-Datei
  und das Caddyfile root-eigen und nicht durch den normalen `deploy`-Benutzer
  veränderbar.
- Vor dem Bootstrap versiegt der Installer die aktuelle Produktionsumgebung und
  alle acht Secret-Dateien in `/etc/maerchen-bot/release-agent/`. Der Root-Agent
  liest nie aus der deploy-schreibbaren Arbeitskopie unter `/srv/maerchen-bot/`
  oder aus der bisherigen deploy-eigenen `production.env`.
- Die versiegelte Secret-Ablage ist `root:root` und `0700`. Für jede einzelne
  Datei gewährt eine schmale POSIX-ACL ausschließlich dem benötigten
  nicht-root Container-UID Leserechte; der normale `deploy`-Benutzer kann sie
  weder auflisten noch lesen.
- Das einzige zusätzliche Geheimnis ist ein **neuer**, separater klassischer
  GitHub-PAT mit ausschließlich `read:packages`. Er darf weder `repo`,
  `workflow`, `write:packages` noch `delete:packages` besitzen.
- Der PAT liegt ausschließlich in `/etc/maerchen-bot/ghcr-read-token`, mit
  Eigentümer `root:root` und Modus `0600`. Er wird für `docker login` nur in
  einem temporären root-eigenen Docker-Konfigurationsordner verwendet und nicht
  in Shell-Ausgaben, State-Dateien oder Journallogs gespeichert.
- Das öffentliche Repository erlaubt den Download des Release-Manifests. Der
  Agent bindet es an den exakten Release-Tag, Commit und GitHub-Asset-Hash,
  bevor er irgendein Image zieht.

GitHub Packages verlangt für private GHCR-Pakete einen klassischen PAT mit
`read:packages`; ein Fine-grained PAT reicht dafür nicht aus. Siehe die
[GitHub-Dokumentation zu GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

## Einmaliger Bootstrap auf dem Server

Der folgende Ablauf wird als `root` auf dem bestehenden Hetzner-Server
ausgeführt. Er aktiviert **keine** Hetzner-Cloud-Backups und mietet keine
zusätzliche Infrastruktur. Die lokalen PostgreSQL-Checkpoints liegen unter
`/var/lib/maerchen-bot/release-agent/checkpoints/` und dienen nur als
Migrationssicherung auf derselben Maschine.

1. In GitHub einen neuen klassischen PAT erzeugen, beispielsweise mit dem Namen
   `maerchen-bot-ghcr-read`. Ausschließlich `read:packages` auswählen.
2. Das Token ohne Shell-History sicher in die root-eigene Datei eintragen:

   ```bash
   sudo install -o root -g root -m 0600 /dev/null /etc/maerchen-bot/ghcr-read-token
   sudo nano /etc/maerchen-bot/ghcr-read-token
   ```

3. Den Agenten installieren. Das installiert Dateien und Units, versiegt eine
   root-eigene Momentaufnahme der bestehenden Umgebung und Secrets, startet
   aber noch nichts:

   ```bash
   cd /srv/maerchen-bot
   sudo ./ops/release-agent/install-release-agent.sh install
   ```

4. Den derzeit gesunden lokalen Bildstand explizit als ersten Rollback-Punkt
   einfangen. Der Befehl verweigert sich, falls einer der Dienste oder die
   öffentliche HTTPS-Seite nicht gesund ist:

   ```bash
   sudo ./ops/release-agent/install-release-agent.sh bootstrap
   ```

5. Erst danach Timer und erste kontrollierte Aktivierung einschalten:

   ```bash
   sudo ./ops/release-agent/install-release-agent.sh enable
   ```

Der erste Lauf zieht das neueste valide Digest-Release, erstellt den lokalen
Checkpoint, migriert, prüft die Dienste und schaltet dann um. Die vorherigen
lokalen Images bleiben als bekannter Rollback-Punkt erhalten.

Wenn eine Umgebungsvariable oder ein Secret bewusst geändert wird, wird die
versiegelte Kopie anschließend ebenfalls als root aktualisiert. Der Agent
kopiert **nie** selbstständig aus einem deploy-schreibbaren Pfad:

```bash
cd /srv/maerchen-bot
sudo ./ops/release-agent/install-release-agent.sh seal
```

Eine Secret-Rotation benötigt anschließend einen kontrollierten Container-Neustart
oder den nächsten erfolgreich aktivierten Release, damit die Prozesse die neue
Datei einlesen.

## Was automatisch aktiviert wird

Jeder valide `main`-Release aktualisiert automatisch die Images für Portal
(einschließlich Webseite), Bot, Worker und Datenbankmigrationen. Root-nahe
Host-Dateien werden bewusst **nicht** aus GitHub überschrieben: der Agent
selbst, die versiegelte Compose-Datei, das Caddyfile, systemd-Units sowie
Umgebung und Secrets brauchen eine überprüfte, lokale Root-Installation. Das
verhindert, dass ein kompromittierter Repository- oder CI-Zugang unmittelbar
Root-Verhalten auf dem Server verändern kann.

Nach einer absichtlich überprüften Änderung an diesen Host-Dateien wird der
Installer erneut als root ausgeführt und anschließend mit `--status`
kontrolliert. `bootstrap` ist ausschließlich für die allererste Installation
zulässig; der bestehende Timer muss bei einem späteren Host-Update nicht neu
freigeschaltet werden. Läuft gerade ein Release, verweigert der Installer die
Änderung statt den laufenden Ablauf zu unterbrechen.

## Betrieb

```bash
sudo maerchen-release-agent --status
systemctl list-timers maerchen-release-agent.timer
journalctl -u maerchen-release-agent.service -n 100 --no-pager
```

Ein manueller Rollback akzeptiert ausschließlich eine bereits gespeicherte,
gesunde Kennung aus `--status`; weder Image-Referenzen noch Shell-Befehle sind
als Argument zulässig:

```bash
sudo maerchen-release-agent --rollback release-<40-zeichen-commit>
```

Ein Rollback stellt nur die Anwendungsbilder wieder her. Datenbankmigrationen
werden absichtlich nicht automatisch rückgängig gemacht. Deshalb müssen neue
Migrationen expand/contract-kompatibel bleiben; destruktive Datenbankänderungen
gehören in einen separaten, überprüften Betriebsschritt.
