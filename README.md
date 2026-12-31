# health.local

Self-hosted Apple Health archive for [Life Dashboard on iPhone](https://owen282000.com/life-dashboard/apple-health-webhook/). Send signed webhooks to your own server, keep the original JSON, and query individual measurements with SQL, Python or a read-only HTTP API.

The name health.local is the project name. Use your own HTTPS hostname for the webhook.

One iPhone per instance. Node.js 24 and SQLite. The only runtime dependency generates QR codes locally.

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

### First sign-in and upgrades from token login

Open the dashboard over HTTPS or localhost. Before upgrading, take a database snapshot as described below. Keep your project directory, Docker volume and .env. Existing webhook deliveries and API clients keep working. Existing browser sessions require new enrollment.

    git pull --ff-only
    docker compose up -d --build
    docker compose exec health-local node scripts/reset-access.mjs https://health.example.org

Replace the example origin with the address you actually use. The command above only issues a link for an unconfigured account. It supersedes any previous unused link. Alternatively set HEALTH_ORIGIN in .env before startup, then use the private setup link from `docker compose logs health-local`. Each restart before enrollment replaces the previous link. No new link is issued on startup after enrollment.

The link grants permission to claim this archive. Keep it private, including in logs and screenshots. It works once and expires in one hour.

Open the link in a new tab or append the entire `#setup=…` fragment to your site's address in the open setup tab and press Enter. The wizard removes the fragment from the address bar and shows the password step. If the printed address points to localhost, you can also paste the full link, the fragment, or the 64-character code into the setup form on your own HTTPS site and select **Continue**.

1. Choose German or English. Enter your password twice. Use 16–200 Unicode characters including a letter, a number and a symbol. Spaces are allowed but do not count as symbols.
2. Scan the QR code in a TOTP authenticator or enter the displayed secret manually. Enter a fresh six-digit code within 15 minutes. Keep both device clocks synchronized.
3. Confirm the setup and open the dashboard. The default **Stay signed in for 30 days** persists through container restarts. Uncheck it for a 12-hour session on a shared device. Sign out before leaving a shared device.

New logins require the password and a fresh authenticator code. The password is stored as a salted scrypt hash. Previously accepted time steps cannot be reused. Sessions are stored by digest, use a Secure, HttpOnly, SameSite=Strict cookie and expire at a fixed deadline. The oldest session is evicted when more than 32 devices are signed in.

READ_TOKEN is still a separate bearer credential for /stats and /records. It cannot start a dashboard session. Keep those routes private even after setting up two-factor authentication. HMAC_SECRET is only for the signed webhook.

**Lost access:** to remove the password, paired authenticator and all signed-in devices, run the following command on the server. It preserves the health archive, HMAC_SECRET and READ_TOKEN.

    docker compose exec health-local node scripts/reset-access.mjs https://health.example.org --reset

For native installations use `node --env-file=.env scripts/reset-access.mjs https://health.example.org --reset`. Run the command with the same DB_PATH as the server. The separate health.sqlite.auth file beside the archive contains the authenticator seed and session digests. Protect it like a secret. The analytics snapshot intentionally excludes it. After restoring to a fresh volume, enroll again. Protect the entire volume using encrypted storage.

### Dashboard and trends

- Select a metric card or choose a series from the chart menu. Use 7, 30, 90 or 365 days or an inclusive range of up to 366 days. Tap a point or use the arrow keys to inspect a day. Missing values appear as gaps. The table scrolls horizontally on small screens.
- The cards show mean daily steps, sleep duration and mean heart rate plus the latest weight. They include the current day when selected. The period comparison excludes today and future dates. It compares available daily values to the immediately preceding period of equal calendar length. A difference is shown only when each period has at least 50% coverage. Check the sample counts before comparing.
- The dashed line is a trailing seven-day mean. A point requires a recorded value on that completed day and at least four recorded days within the window. The first six windows can include earlier data.
- Steps, distance, active energy and exercise minutes use Apple daily totals or the exercise ring. Weight, resting heart rate, body fat and VO₂ max use the latest daily reading. Pulse, HRV (SDNN), oxygen saturation and breathing rate use daily arithmetic means. Choose individual readings in Life Dashboard. HRV values explicitly labeled RMSSD are omitted.
- Sleep uses the Berlin date when the session ended. Overlapping asleep stages count once, with deep, REM, light and unspecified sleep in priority order. Awake and in-bed stages are excluded. Sessions without usable stages are omitted. Timed samples use Europe/Berlin. Apple totals use the phone's calendar date, which can differ while traveling.
- The relationships panel compares sleep with resting pulse and HRV on the waking day, and steps with sleep ending on the following calendar day. Pearson correlations require 14 complete pairs and variation in both series. These descriptive associations do not demonstrate causation.

### Release numbering

The footer shows the release date in Europe/Berlin, for example `2026.12.31`. Additional changed builds on that date use `-2`, `-3` and so on. Run `npm run build` after changing program files and commit `shared/version.mjs` with the change. The fingerprint ignores documentation, tests and line-ending changes. Unchanged builds keep the same number. CI and the Docker build check for stale versions. Refresh the page after updating.

### Connect your iPhone

Docker publishes port 8787 on all host interfaces by default. Restrict direct access to trusted hosts. For local-only access, set PORT=127.0.0.1:8787 in .env. Use a trusted HTTPS reverse proxy reachable from your phone, preferably over a private network or VPN. Expose only the routes you use. The example allows the dashboard and the webhook while keeping the raw API private. Terminate TLS at the proxy. The server backs off after repeated login failures. Apply general traffic limits at the proxy. Preserve the request body and X-Signature header, disable body logging and allow up to 32 MiB per request.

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

    npm ci --ignore-scripts
    npm test
    npm run check
    node --env-file=.env server.mjs
    node backup.mjs snapshot.sqlite

The native server defaults to 127.0.0.1:8080 and health.sqlite in the working directory. HOST and DB_PATH override these defaults. Tests use synthetic data and temporary databases. Never include real health records or credentials in issues, pull requests or test fixtures.

On GitHub Actions the browser smoke test runs in Chrome at 375 and 1280 pixels with synthetic samples. To reproduce it with Google Chrome installed:

    npm install --prefix browser-tests --no-save --ignore-scripts playwright-core@1.56.1
    node browser-tests/dashboard.mjs
