# Produktions-Runbook

Alle Befehle werden als `root` auf dem vorhandenen Server ausgeführt. Niemals
`docker volume rm`, `docker system prune` oder eine Datenbank-Rückgabe gegen
die laufende PostgreSQL-Instanz verwenden.

## Tägliche Prüfung

```bash
cd /srv/maerchen-bot
docker compose --env-file /etc/maerchen-bot/production.env ps
curl --fail --silent https://adventsspecial.de/ >/dev/null
/usr/local/lib/maerchen-bot/release_agent.py --config /etc/maerchen-bot/release-agent.env --status
```

## Sicherer Rollback-Drill

Zuerst den Kandidaten ohne Änderung prüfen. Die `releaseId` muss aus `--status`
stammen; freie Image-Namen werden nicht akzeptiert.

```bash
/usr/local/lib/maerchen-bot/release_agent.py --config /etc/maerchen-bot/release-agent.env --rollback RELEASE_ID --dry-run
```

Ein echter Rollback ersetzt nur Portal, Bot und Worker durch einen gespeicherten
gesunden Stand. Er ist eine bewusste Wartungsentscheidung, weil kurz Discord-
Verbindungen neu aufgebaut werden können:

```bash
/usr/local/lib/maerchen-bot/release_agent.py --config /etc/maerchen-bot/release-agent.env --rollback RELEASE_ID
```

Danach immer `ps`, Website und `--status` prüfen. Ein Rollback setzt niemals
eine Datenbankmigration zurück.

## Datenbank-Restore-Drill

Der Drill startet eine kurzlebige, nicht veröffentlichte PostgreSQL-Instanz,
spielt eine Checkpoint-Datei ausschließlich dort ein und entfernt sie wieder.
Er verbindet sich nie mit der produktiven Datenbank.

```bash
latest=$(find /var/lib/maerchen-bot/release-agent/checkpoints -name 'checkpoint-*.dump' -type f -print | sort | tail -n 1)
/usr/local/lib/maerchen-bot/verify_restore.py --checkpoint "$latest"
```

## Alarmbehandlung

1. Bei `CRITICAL` zuerst `systemctl status --no-pager maerchen-release-agent.timer maerchen-runtime-watchdog.timer` und `docker compose ... ps` prüfen.
2. Bei einer Website-Warnung extern `https://adventsspecial.de/` öffnen und Caddy/Portal-Status prüfen.
3. Bei wiederholten Neustarts keine Datenbank neu starten; die betroffene App zuerst anhand der Journallogs untersuchen.
4. Bei einer fehlgeschlagenen Veröffentlichung den automatisch gespeicherten Rollback-Status prüfen, nicht manuell an Containern oder Volumes arbeiten.

## Discord-Fallback-Drill

Die private Operations-Webhook-URL liegt ausschließlich als GitHub-
Produktions-Secret `OPERATIONS_WEBHOOK_URL` vor. Nach dem Einrichten kann der
Workflow **External production availability** manuell gestartet werden. Ein
grüner Lauf bestätigt Kanalzugriff, ohne eine Störung zu simulieren.
