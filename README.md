# health.local

Self-hosted Apple Health archive for [Life Dashboard on iPhone](https://owen282000.com/life-dashboard/apple-health-webhook/). Send signed webhooks to your own server, keep the original JSON, and query individual measurements with SQL, Python or a read-only HTTP API.

The name health.local is the project name. Use your own HTTPS hostname for the webhook.

One iPhone per instance. Node.js 24 and SQLite. No npm dependencies.

## Quick start

On a Linux host with Docker Compose v2 and OpenSSL:

    git clone https://github.com/metwork/health.local.git
    cd health.local
    sh start.sh
    curl -fsS http://127.0.0.1:8787/healthz

Expect {"ok":true}. The first run generates two independent secrets in .env. Keep them private. Compose stores the database in the health volume. Removing the volume destroys the archive. Check startup errors with docker compose logs --tail 30 health-local.

### Docker Compose

The helper script creates .env only if it is missing, then runs the same Compose build shown below. For manual setup, copy .env.example to .env, restrict it with chmod 600 .env, and fill both empty values using two separate runs of openssl rand -hex 32.

    docker compose config --quiet
    docker compose up -d --build
    docker compose ps

The health check probes /healthz every 30 seconds. To update, back up first, then run git pull --ff-only and docker compose up -d --build in the same directory. Keep the same Compose project name so the existing volume stays attached.

### Web dashboard

Visit the root of your HTTPS site and sign in with the existing READ_TOKEN from .env. Keep HMAC_SECRET on the webhook side. Never place either value in a URL. No new environment variables, migrations or changes on the phone are required. The dashboard uses German labels and local assets.

- Select a metric card to change the chart. Choose 7, 30, 90 or 365 days or enter an inclusive range of up to 366 days. Tap a date on the plot or use the arrow keys to inspect that day. Refresh to see new deliveries.
- Steps, kilometers and active energy use Apple daily totals. Missing totals stay blank. Use raw readings in Life Dashboard for heart rate. The chart shows daily means and the latest resting rate per day. Weight uses the last reading per day. Period averages include only days with data, including partial days.
- Sleep uses the Berlin date when the session ended. Overlapping asleep stages count once, with deep, REM, light and unspecified sleep in priority order. Awake and in-bed stages are excluded. Sessions without usable stages are omitted. The session duration alone does not measure sleep.
- Dates for timed samples use Europe/Berlin. Apple daily totals retain the phone's date. Travel may shift comparisons. A successful delivery does not guarantee every Apple Health type was sent.
- POST /session exchanges the read token for a random, server-side session. The Secure, HttpOnly, SameSite=Strict cookie expires after eight hours. Sign out to revoke the session. Restarting the process clears all sessions. The browser session only grants access to the dashboard summary. The raw API still requires a bearer token.
- Use HTTPS or localhost. Keep proxy access logs free of credentials. If upgrading a webhook-only proxy, enable the dashboard routes in the example below. A proxy already forwarding the entire site needs no route change.

### Connect your iPhone

Docker publishes port 8787 on all host interfaces by default. Restrict direct access to trusted hosts. For local-only access, set PORT=127.0.0.1:8787 in .env. Use a trusted HTTPS reverse proxy reachable from your phone, preferably over a private network or VPN. Expose only the routes you use. The example allows the dashboard and the webhook while keeping the raw API private. The server itself has no TLS or rate limiting. Preserve the request body and X-Signature header, disable body logging and allow up to 32 MiB per request.

Example Caddy site on the same host, with a placeholder hostname:

    health.example.org {
        @hook {
            method POST
            path /webhook
        }
        @ui path / /app.js /style.css /session /dashboard
        handle @ui {
            reverse_proxy 127.0.0.1:8787
        }
        handle @hook {
            reverse_proxy 127.0.0.1:8787
        }
        handle {
            respond 404
        }
    }

For Caddy on a different machine, use the Docker host's LAN address in the Caddyfile, for example `reverse_proxy 192.168.1.10:8787`. No extra configuration is needed on the Docker host. If you change PORT in .env, run `docker compose up -d` and update the port in Caddy and the curl examples. Do not forward the API port on the router.

For a containerized proxy, join the same private Docker network and use health-local:8080 instead.

1. In Life Dashboard, open Health → Add destination → Webhook. Enter your own URL ending in /webhook.
2. Copy the value of HMAC_SECRET from .env into HMAC Signing Secret. Use the literal text after the equals sign. Save and run Test ping. A successful ping does not create records.
3. In What to send, enable the desired types and grant Apple Health read access. Choose individual readings where available. Run Sync Now and check /stats.
4. Use Send history → All history to import older records. Keep the phone unlocked during the import. Check the app logs and repeat failed windows. Enable Background App Refresh for ongoing sync.

A 401 response indicates a signature mismatch. Check the secret and proxy settings. A 413 means the body exceeded the size limit. A 422 indicates a missing or invalid timestamp or a malformed deletion list. For 500 errors check available disk space and permissions.

## Query the archive

Run these commands locally from the project directory with your own trusted .env file:

    . ./.env
    curl -fsS -H "Authorization: Bearer $READ_TOKEN" http://127.0.0.1:8787/stats
    curl -fsS -H "Authorization: Bearer $READ_TOKEN" 'http://127.0.0.1:8787/records?type=heart_rate&from=2026-01-01&until=2027-01-01&limit=100'

| Endpoint | Authentication | Result |
| --- | --- | --- |
| POST /webhook | HMAC-SHA256 | Signed, uncompressed JSON from Life Dashboard |
| GET /healthz | None | Process liveness |
| GET /stats | Bearer token | Last delivery, counts, time ranges and up to ten past deletion warnings |
| GET /records | Bearer token | Current samples of one type, ordered by internal ID |

Use type names from /stats. Append &after= followed by the returned next ID until next is null. The default page size is 500, with a maximum of 2,000. Pagination is for reading records, not tracking changes. Optional ISO 8601 bounds filter by measurement start, from inclusive and until exclusive. Date-only bounds use midnight UTC. Omit both bounds to include records without a start time. Stats timestamps ending in _ms are Unix milliseconds.

## Backup and analysis

Use encrypted storage and restrict host access. The database and backups contain personal health data in plaintext, including device names. SQLite uses WAL, so use the snapshot tool for a consistent copy while the server is running.

    umask 077
    name="health-$(date +%Y%m%d-%H%M%S).sqlite"
    docker compose exec -T health-local node backup.mjs "/data/$name" &&
      docker compose cp "health-local:/data/$name" "./$name"
    python3 analyze.py "./$name" Europe/Berlin

The snapshot also remains inside the volume. Keep encrypted off-host backups and periodically verify a restore by starting a separate local instance with a copy as health.sqlite. Compare /stats before relying on the backup.

The example uses Python 3.9+ with SQLite JSON support. An explicit time zone requires IANA time zone data. Omit the zone to use local system time. The report shows up to 30 days with data. Mean bpm averages samples across sources. Travel can shift day boundaries. Use daily_totals for steps to avoid double counting phone and watch readings.

## Storage and limitations

- deliveries.body stores the exact signed body as a BLOB. For local inspection use SELECT id, CAST(body AS TEXT) FROM deliveries. Duplicate bodies are skipped. The server acknowledges successful imports after the transaction commits.
- current_samples exposes kind, uid, at_ms, end_ms, origin, data (JSON) and delivery. Records are keyed by type and UUID. Daily totals and activity rings use the calendar date. The receiver tracks sequence numbers, delayed requests and counter resets.
- Deletion events remove samples from the current view. Original messages and backups retain deleted data indefinitely. Sleep stage deletions leave the original session span intact. It does not measure time asleep.
- Only data sent by Life Dashboard is available. Compare date ranges and counts with Apple Health. Missing samples never imply deletion. Review deletions_unavailable warnings and resend affected history. Unindexed array entries without usable IDs or dates stay in the archive and contribute to archive_only.
- No direct Apple XML import, Health Auto Export import, Android processing or specialized bucket aggregation. Use a separate instance and volume for each phone.

## Local development

Use Node.js 24.24 or newer in the 24.x line. Set HMAC_SECRET and READ_TOKEN in .env to different random values of at least 32 characters each. Generate each separately with openssl rand -hex 32.

    node --test test.mjs
    node --env-file=.env server.mjs
    node backup.mjs snapshot.sqlite

The native server defaults to 127.0.0.1:8080 and health.sqlite in the working directory. HOST and DB_PATH override these defaults. Tests use synthetic data and temporary databases. Never include real health records or credentials in issues, pull requests or test fixtures.
