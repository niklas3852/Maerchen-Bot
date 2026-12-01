# Runtime watchdog

The root-owned watchdog runs once per minute on the existing production host.
It reads only the root-owned active immutable release state and the sealed
Compose inputs. It reports incidents by launching the already-active bot image
only long enough to store a `NOTIFY_ADMIN` job in PostgreSQL; the normal worker
delivers that job as a retryable Discord DM.

It never removes Docker data, images or volumes. It never automatically
restarts PostgreSQL, ClamAV or Caddy. Only `bot`, `worker` and `portal` may be
recreated after an unhealthy/missing state, and recovery is verified on the
next bounded watchdog pass.

`external-availability.yml` is intentionally independent of the server. It
needs the GitHub production-environment secret `OPERATIONS_WEBHOOK_URL`, a
Discord webhook pointing at a private operations channel. The workflow stores
only the non-secret healthy/outage state in a GitHub Actions variable and sends
one outage notification plus one recovery notification per incident.
