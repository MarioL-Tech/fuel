# Fuel — Setup Guide

Fuel runs directly on Python's standard library. This guide covers first run, configuration, service operation, TLS, backups, and common problems.

## Requirements

- Python **3.13+**
- No pip packages, Node.js, external database server, or build step; SQLite is included with Python
- Linux is the primary target; macOS works, and WSL is recommended on Windows

```bash
python3 --version
```

## Install and first run

```bash
git clone https://github.com/MarioL-Tech/fuel.git
cd fuel
python3 server.py
```

On first start Fuel:

1. Creates the data directory (`~/fuel-data/` by default).
2. Creates `fuel.db` (SQLite) and `auth.json`.
3. Generates a strong random password and prints it **once** to the terminal. Only its scrypt hash is stored.

Open <http://localhost:8123> and log in. The default username is `mario`; use the generated password. If `FUEL_USERNAME` or `FUEL_PASSWORD` was set before the first run, use those credentials instead.

### First-login onboarding

After login, the onboarding wizard asks for age, sex, height, weight, activity level, goal, expected weight change per week, optional chronic-illness context, and protein grams per kilogram. The weekly-rate regulator uses 44 px −/+ buttons and a synchronized `0–1.5 kg/week` slider in `0.1` steps. Fuel saves the profile and calculates calorie, macro, and micronutrient targets. You can edit the profile, timezone, language, and targets later under the Settings gear. On profiles with chronic illness enabled, the Diary additionally shows the meal timeline, daily note, and a migraine symptom card (0–10 pain regulator plus five daily symptom flags); on other profiles those cards are hidden.

The calorie adjustment is `weight_change_per_week × 7700 / 7` kcal/day: subtract it for `lose`, add it for `gain`, and ignore it for `maintain`. The API accepts `0.0–3.0 kg/week`, defaults missing values to `0.0`, and keeps a 1200 kcal/day floor. The old fixed `−500`/`+300` adjustments are no longer used.

## Configuration

Environment variables and CLI flags are read at startup:

| Variable | Default | Description |
| --- | --- | --- |
| `FUEL_USERNAME` | `mario` | Login username. On an existing auth file, this overrides the stored username for the process. |
| `FUEL_PASSWORD` | generated on first run | Password override. It is hashed into a newly created auth file; with an existing auth file, it applies only to the current process and is not persisted. |
| `FUEL_DATA_DIR` | `~/fuel-data` | Base directory used by the default data and auth paths. |
| `FUEL_DB_FILE` | `$FUEL_DATA_DIR/fuel.db` | SQLite database-path override. |
| `FUEL_DATA_FILE` | `$FUEL_DATA_DIR/food-log.json` | Legacy JSON input used by `migrate.py`; the server does not read it. |
| `FUEL_AUTH_FILE` | `$FUEL_DATA_DIR/auth.json` | Individual auth-file override. |
| `FUEL_HOST` | `0.0.0.0` | Bind address. |
| `FUEL_PORT` | `8123` | TCP port. |

Exact CLI flags:

| Flag | Equivalent setting |
| --- | --- |
| `--host HOST` | `FUEL_HOST` |
| `--port PORT` | `FUEL_PORT` |
| `--db PATH` | `FUEL_DB_FILE` |
| `--auth PATH` | `FUEL_AUTH_FILE` |

CLI values override their environment-backed defaults. `FUEL_DATA_DIR` only establishes default paths; explicit `FUEL_DB_FILE`/`FUEL_AUTH_FILE` or `--db`/`--auth` take precedence. `migrate.py` separately accepts `--data`, `--db`, and `--force`.

```bash
FUEL_USERNAME=alice \
FUEL_PASSWORD='use-a-long-random-password' \
FUEL_DATA_DIR=/srv/fuel-data \
FUEL_DB_FILE=/srv/fuel-data/fuel.db \
FUEL_HOST=127.0.0.1 \
FUEL_PORT=8123 \
python3 server.py
```

The default bind (`0.0.0.0`) is reachable from the LAN. Do not expose plain HTTP to the Internet.

## Firewall

Fuel listens on TCP port **8123** by default (`FUEL_PORT`/`--port`). To reach it from another device you must open that port in the host firewall:

### ufw (Ubuntu, Debian)

```bash
sudo ufw allow 8123/tcp comment 'Fuel nutrition tracker'
sudo ufw reload
```

### firewalld (Fedora, RHEL)

```bash
sudo firewall-cmd --permanent --add-port=8123/tcp
sudo firewall-cmd --reload
```

### nftables

```bash
sudo nft add rule inet filter input tcp dport 8123 accept
```

### NixOS

Add the port to the system firewall declaratively and rebuild:

```nix
networking.firewall.allowedTCPPorts = [ 8123 ];
```

For a reverse-proxy setup, open only the proxy's public port (for example `443/tcp` for TLS) and keep `FUEL_HOST=127.0.0.1` so Fuel itself stays unreachable from the network. If you change the port, open the new port instead and keep it consistent with `FUEL_PORT`/`--port`.

## Run as a service

The repository does **not** currently ship a service file. The following is an example for a conventional Linux installation; adjust paths and your Python binary.

```bash
sudo useradd --system --home /var/lib/fuel --shell /usr/sbin/nologin fuel
sudo install -d -o fuel -g fuel /var/lib/fuel
sudo cp -a . /opt/fuel
sudo chown -R root:root /opt/fuel
```

Create `/etc/systemd/system/fuel.service`:

```ini
[Unit]
Description=Fuel nutrition tracker
After=network-online.target
Wants=network-online.target

[Service]
User=fuel
Group=fuel
WorkingDirectory=/opt/fuel
ExecStart=/usr/bin/python3 /opt/fuel/server.py
Environment=FUEL_DATA_DIR=/var/lib/fuel
Environment=FUEL_HOST=127.0.0.1
Restart=on-failure
PrivateTmp=true
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now fuel
sudo journalctl -u fuel -f   # the first-run password appears here once
```

## TLS / reverse proxy

Bind Fuel to `127.0.0.1` and terminate TLS at a reverse proxy when it is accessible beyond a trusted LAN.

### Caddy

```caddyfile
fuel.example.com {
    reverse_proxy 127.0.0.1:8123
}
```

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name fuel.example.com;

    ssl_certificate     /etc/letsencrypt/live/fuel.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/fuel.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8123;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

Fuel does not issue TLS certificates itself. Configure certificate renewal in Caddy, nginx, or your ACME client.

### Install as a PWA

Fuel includes a web app manifest, PNG icons, and a service worker. The shell caches the frontend and locally vendored htmx 2.0.4 and Alpine.js 3.14.9; it uses network-first navigation with a cached-shell fallback. API responses, login, and writes are not cached, so offline tracking is not yet available.

Service workers require a secure context. Installation works on `https://` deployments and on `http://localhost`; plain HTTP on a LAN address remains fully usable as a website but normally cannot install or activate the offline shell. The manifest, service worker, icons, and vendored assets are intentionally served without authentication so browsers can install and update the shell before login.

### Install Fuel as an app on your phone (Android)

The install prompt requires Fuel to be served over HTTPS or from `http://localhost`. In Chrome on Android, open your Fuel HTTPS URL, open the browser menu, then choose **Add to Home screen** or **Install app**.

A plain-HTTP LAN address remains fully usable in the browser, but Android cannot install it as an app. Phone installation therefore needs a TLS reverse proxy or tunnel (see [TLS / reverse proxy](#tls--reverse-proxy)) and the relevant port opened in the host firewall (see [Firewall](#firewall)).

## Data and backups

Runtime state is outside the repository by default:

```text
~/fuel-data/
├── fuel.db         # SQLite: profile, settings, targets, days, meals, favorites, recent items
├── fuel.db-wal     # may exist while Fuel is running
├── fuel.db-shm     # may exist while Fuel is running
└── auth.json      # username, password salt/hash, session secret
```

Stop Fuel before a file-level backup so SQLite checkpoints its WAL, then copy `fuel.db`. Copy `auth.json` too if you want existing credentials and signed sessions to survive restoration.

```bash
install -d /backup/fuel
cp --preserve=mode,timestamps ~/fuel-data/fuel.db /backup/fuel/fuel-$(date +%F).db
cp --preserve=mode,timestamps ~/fuel-data/auth.json /backup/fuel/auth-$(date +%F).json
```

To restore, stop the service, copy the files back to the configured paths, preserve ownership and restrictive permissions, then restart. A filesystem snapshot or SQLite-aware backup tool is required for a consistent backup while Fuel is running.

## Migrate from JSON

If an older installation has `food-log.json`, stop Fuel and run the idempotent migration before starting the SQLite-backed server:

```bash
python3 migrate.py \
  --data ~/fuel-data/food-log.json \
  --db ~/fuel-data/fuel.db
```

The script validates the JSON document, refreshes `food-log.json.bak`, imports profile/settings/targets/days/meals/favorites/recent data, and reports record counts. It leaves the original JSON in place. If the target database already contains application data, migration is skipped; use `--force` only when you deliberately want to replace that database's contents.

Environment equivalents are `FUEL_DATA_FILE` for the legacy JSON input and `FUEL_DB_FILE` for the SQLite output. Verify the reported paths and counts before starting Fuel with the same `FUEL_DB_FILE` or `--db` path.

## Update

```bash
cd /opt/fuel
git pull --ff-only
sudo systemctl restart fuel
```

Updates do not modify the external data directory.

## Troubleshooting

### Reset authentication

Stop Fuel before changing auth state.

```bash
# Temporary override without modifying an existing auth file
FUEL_PASSWORD='new-long-random-password' python3 server.py

# Persist a chosen password in a new auth file (also rotates the session secret)
rm ~/fuel-data/auth.json
FUEL_PASSWORD='new-long-random-password' python3 server.py

# Or omit FUEL_PASSWORD to generate and print a random password
rm ~/fuel-data/auth.json
python3 server.py
```

Use the configured `FUEL_AUTH_FILE`/`--auth` path if it differs. Removing `auth.json` invalidates all existing sessions. Fuel never stores the plaintext password.

### Port already in use

```bash
FUEL_PORT=9000 python3 server.py
# or
python3 server.py --port 9000
```

### Cannot reach Fuel from another device

- Keep `FUEL_HOST=0.0.0.0` for direct LAN access, or use the reverse proxy address.
- Confirm both devices are on the same network, then open the port in the host firewall (see [Firewall](#firewall)).
- Use the server's LAN address, for example `http://192.168.1.20:8123`.

### Login does not stick

- Use one hostname consistently; switching between IP and hostname creates separate cookie scopes.
- The `fuel_session` cookie is HttpOnly and SameSite=Strict, and expires after 30 days.
- Redirecting through a portal or URL shortener may prevent the strict cookie flow.

### Open Food Facts search is slow or unavailable

Fuel merges a curated USDA-backed generic-food list ahead of Open Food Facts results and understands German and English generic-food names. If `world.openfoodfacts.org` is unavailable, generic-food search still works and manual entry remains available; barcode lookup still requires Open Food Facts. Avoid rapid automated searches and retry upstream-only queries later. Results are cached briefly by the server.

### Timezone is rejected or “today” is wrong

Settings accepts a valid **IANA timezone name**, such as `Europe/Vienna` or `America/New_York`; abbreviations such as `CET` may not mean what you expect. The server validates names against the host's timezone database. On minimal systems, install/update the OS `tzdata` package, restart Fuel, and save the setting again. The default is `Europe/Vienna`.

### Data store unavailable

Confirm that `FUEL_DB_FILE`/`--db` points to the intended SQLite database and that the service user can read/write the file and its parent directory. Fuel uses WAL mode and a 5-second busy timeout, so the directory must also allow SQLite to create `-wal` and `-shm` files. Restore your latest backup rather than hand-editing the database.

## Verify the installation

```bash
python3 -m unittest -v test_server.py
```
