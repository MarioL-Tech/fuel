# Fuel — Setup Guide

Fuel runs directly on Python's standard library. This guide covers first run, configuration, service operation, TLS, backups, and common problems.

## Requirements

- Python **3.13+**
- No pip packages, Node.js, database, or build step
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
2. Creates `food-log.json` and `auth.json`.
3. Generates a strong random password and prints it **once** to the terminal. Only its scrypt hash is stored.

Open <http://localhost:8123> and log in. The default username is `mario`; use the generated password. If `FUEL_USERNAME` or `FUEL_PASSWORD` was set before the first run, use those credentials instead.

### First-login onboarding

After login, the onboarding wizard asks for age, sex, height, weight, activity level, goal, optional chronic-illness context, and protein grams per kilogram. Fuel saves the profile and calculates calorie, macro, and micronutrient targets. You can edit the profile, timezone, and targets later under the Settings gear.

## Configuration

Environment variables and CLI flags are read at startup:

| Variable | Default | Description |
| --- | --- | --- |
| `FUEL_USERNAME` | `mario` | Login username. On an existing auth file, this overrides the stored username for the process. |
| `FUEL_PASSWORD` | generated on first run | Sets/resets the password; Fuel writes its new scrypt hash to the auth file. |
| `FUEL_DATA_DIR` | `~/fuel-data` | Base directory used by the default data and auth paths. |
| `FUEL_DATA_FILE` | `$FUEL_DATA_DIR/food-log.json` | Individual data-file override. |
| `FUEL_AUTH_FILE` | `$FUEL_DATA_DIR/auth.json` | Individual auth-file override. |
| `FUEL_HOST` | `0.0.0.0` | Bind address. |
| `FUEL_PORT` | `8123` | TCP port. |

Exact CLI flags:

| Flag | Equivalent setting |
| --- | --- |
| `--host HOST` | `FUEL_HOST` |
| `--port PORT` | `FUEL_PORT` |
| `--data PATH` | `FUEL_DATA_FILE` |
| `--auth PATH` | `FUEL_AUTH_FILE` |

CLI values override their environment-backed defaults. `FUEL_DATA_DIR` only establishes default paths; explicit `FUEL_DATA_FILE`/`FUEL_AUTH_FILE` or `--data`/`--auth` take precedence.

```bash
FUEL_USERNAME=alice \
FUEL_PASSWORD='use-a-long-random-password' \
FUEL_DATA_DIR=/srv/fuel-data \
FUEL_HOST=127.0.0.1 \
FUEL_PORT=8123 \
python3 server.py
```

The default bind (`0.0.0.0`) is reachable from the LAN. Do not expose plain HTTP to the Internet.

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

## Data and backups

Runtime state is outside the repository by default:

```text
~/fuel-data/
├── food-log.json  # profile, settings, targets, days, meals, favorites
└── auth.json      # username, password salt/hash, session secret
```

The **single JSON data file** (`food-log.json`, or your `--data` path) is the complete tracker backup. Writes are atomic. Copy `auth.json` too if you want existing credentials and signed sessions to survive migration.

```bash
install -d /backup/fuel
cp --preserve=mode,timestamps ~/fuel-data/food-log.json /backup/fuel/food-log-$(date +%F).json
cp --preserve=mode,timestamps ~/fuel-data/auth.json /backup/fuel/auth-$(date +%F).json
```

Stop Fuel or take a filesystem snapshot if you require a point-in-time pair. To restore, stop the service, copy the files back to the configured paths, preserve ownership and restrictive permissions, then restart.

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
# Reset to a chosen password while retaining the auth file
FUEL_PASSWORD='new-long-random-password' python3 server.py

# Or create a new auth file and print a newly generated password
rm ~/fuel-data/auth.json
python3 server.py
```

Use the configured `FUEL_AUTH_FILE`/`--auth` path if it differs. Deleting `auth.json` also rotates the session secret and invalidates all existing sessions.

### Port already in use

```bash
FUEL_PORT=9000 python3 server.py
# or
python3 server.py --port 9000
```

### Cannot reach Fuel from another device

- Keep `FUEL_HOST=0.0.0.0` for direct LAN access, or use the reverse proxy address.
- Confirm both devices are on the same network and permit the chosen port through the firewall.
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

Validate that the configured data file contains a JSON object with a `days` object and that the service user can read/write both the file and its parent directory. Restore your latest backup rather than hand-editing a partially understood file.

## Verify the installation

```bash
python3 -m unittest -v test_server.py
```
