# Fuel — Setup Guide

Complete guide to installing, configuring, and running Fuel. Covers first run, configuration options, running as a service, TLS, backups, and troubleshooting.

## Requirements

- **Python 3.13+** (standard library only — no packages to install)
- Tested on Linux; works on macOS and Windows (WSL recommended on Windows)

Verify:

```bash
python3 --version   # needs 3.13 or newer
```

## 1. Install

```bash
git clone https://github.com/MarioL-Tech/fuel.git
cd fuel
```

No dependencies, no build step, no database. The whole app is `server.py` + one HTML file.

## 2. First run

```bash
python3 server.py
```

On first start the server:

1. Creates the data directory (`~/fuel-data/` by default)
2. Generates a **strong random password** and prints it **once** to the terminal
3. Stores only the scrypt hash in `~/fuel-data/auth.json` (permissions `0600`)

Open <http://localhost:8123> and log in with:

- **Username:** `mario` (default)
- **Password:** the one printed on first start

> Keep the printed password somewhere safe. If you lose it, see [Forgot your password?](#forgot-your-password).

## 3. Configuration

All options are environment variables, or CLI flags with the same effect.

| Variable | Default | Description |
| --- | --- | --- |
| `FUEL_USERNAME` | `mario` | Login username (used on first start) |
| `FUEL_PASSWORD` | generated | Password for this process. If set, it replaces the stored password and is written (hashed) to the auth file |
| `FUEL_DATA_DIR` | `~/fuel-data` | Directory for runtime data (overrides both file paths) |
| `FUEL_DATA_FILE` | `~/fuel-data/food-log.json` | Data file path (individual override) |
| `FUEL_AUTH_FILE` | `~/fuel-data/auth.json` | Auth file path (individual override) |
| `FUEL_HOST` | `0.0.0.0` | Bind address |
| `FUEL_PORT` | `8123` | Listen port |

CLI flags: `--host`, `--port`, `--data`, `--auth` (defaults come from the env vars above).

Example:

```bash
FUEL_USERNAME=alice \
FUEL_PASSWORD='use-a-long-random-password' \
FUEL_DATA_DIR=/srv/fuel-data \
FUEL_HOST=0.0.0.0 \
FUEL_PORT=8123 \
python3 server.py
```

The server binds to `0.0.0.0:8123` by default, so any device on your LAN can reach it — the login screen is what keeps your data private. **Do not expose plain HTTP beyond a trusted network** (see [TLS](#5-tls--reverse-proxy)).

## 4. Run as a service

### systemd (most Linux distros)

Create a dedicated user and directory, then a unit file:

```bash
sudo useradd --system --home /var/lib/fuel --shell /usr/sbin/nologin fuel
sudo mkdir -p /var/lib/fuel /opt/fuel
sudo chown -R fuel:fuel /var/lib/fuel
# copy the repo to /opt/fuel
```

`/etc/systemd/system/fuel.service`:

```ini
[Unit]
Description=Fuel tracker
After=network.target

[Service]
User=fuel
WorkingDirectory=/opt/fuel
ExecStart=/usr/bin/python3 /opt/fuel/server.py
Environment=FUEL_DATA_DIR=/var/lib/fuel
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now fuel
journalctl -u fuel -f   # first-run password appears here
```

### NixOS

Add a module like this to your configuration (adjust paths):

```nix
systemd.services.fuel = {
  wantedBy = [ "multi-user.target" ];
  serviceConfig = {
    ExecStart = "${pkgs.python3}/bin/python3 /srv/fuel/server.py";
    WorkingDirectory = "/srv/fuel";
    Restart = "on-failure";
    User = "fuel";
    StateDirectory = "fuel";
  };
  environment.FUEL_DATA_DIR = "/var/lib/fuel";
};
```

## 5. TLS / reverse proxy

Plain HTTP is fine on a trusted LAN. If you expose Fuel beyond that (subdomain, Internet), put it behind a TLS-terminating reverse proxy and bind Fuel to localhost only.

**Caddy** (automatic HTTPS):

```
fuel.example.com {
    reverse_proxy 127.0.0.1:8123
}
```

With Fuel started as:

```bash
FUEL_HOST=127.0.0.1 python3 server.py
```

## 6. Data, backup, migration

All personal data lives in the data directory (default `~/fuel-data/`):

```text
~/fuel-data/
├── food-log.json   # all tracked data (meals, water, weight, notes, favorites, targets)
└── auth.json       # username + scrypt password hash
```

- Writes are **atomic** (temp file + rename), so the JSON is never half-written.
- **Backup** = copy the directory:

```bash
cp -r ~/fuel-data /backup/fuel-data-$(date +%F)
```

- **Migrate** to another machine: copy `fuel-data/` and the repo, run `server.py` — done.

## 7. Update

```bash
cd fuel
git pull
# restart the service (systemd: sudo systemctl restart fuel)
```

Your data directory is untouched by updates — it is deliberately outside the repository.

## Troubleshooting

### Forgot your password?

Stop the server, then either:

```bash
# Option A: reset via env (restart with a known password)
FUEL_PASSWORD='new-long-password' python3 server.py

# Option B: delete the auth file → a new random password is generated and printed
rm ~/fuel-data/auth.json
python3 server.py
```

### Port already in use

```bash
FUEL_PORT=9000 python3 server.py
```

### Can't reach Fuel from your phone

- The server must bind `0.0.0.0` (the default) — check `FUEL_HOST`
- Phone and server must be on the same network
- Check the firewall: `sudo ufw allow 8123` or the equivalent
- Use the server's LAN IP, e.g. `http://192.168.1.20:8123`

### Login doesn't stick / redirect loops

- The session cookie is `SameSite=Strict` — access Fuel directly by IP/hostname, not through a portal or URL shortener that redirects
- Use the same hostname consistently (IP vs. hostname switches reset the session)
- Cookies are valid 30 days; clearing browser cookies logs you out

### Wrong time or dates in the day picker

The dashboard renders dates in your browser's local timezone. Server and client clocks should be roughly in sync.

### Food search or barcode lookup is unavailable

Fuel connects to `world.openfoodfacts.org` for food search and barcode data. Temporary upstream errors return a friendly message; the dashboard's manual entry form still works and stores the item normally.

## API reference

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/login` | Authenticate with `{"username":"...","password":"..."}` |
| `POST` | `/api/logout` | Clear the session cookie |
| `GET` | `/api/data` | Read the canonical nutrition data |
| `GET` | `/api/search?q=skyr` | Search Open Food Facts; returns normalized products with per-100 g macros |
| `GET` | `/api/product?code=...` | Look up one normalized product by numeric barcode |
| `POST` | `/api/data` | Update targets, favorites, water, weight, or a daily note |
| `POST` | `/api/meals` | Append, update, or delete a meal for a date |

Update daily fields:

```json
{"day":"2026-01-15","set":{"water":1500,"weight":75.4,"note":"Training day"}}
```

Update or delete a meal by zero-based index:

```json
{"date":"2026-01-15","action":"update","index":0,"meal":{"name":"Lunch","items":[]}}
{"date":"2026-01-15","action":"delete","index":0}
```

## Data schema

```json
{
  "updated": "2026-01-15",
  "targets": {
    "kcal": 2000,
    "protein": 150,
    "carbs": 200,
    "fat": 65,
    "water": 2500,
    "weightGoal": 75
  },
  "days": {
    "2026-01-15": {
      "water": 1500,
      "weight": 75.4,
      "note": "Training day",
      "meals": [
        {
          "name": "Lunch",
          "time": "12:30",
          "source": "manual",
          "notes": "",
          "items": [
            {"name":"Example food","qty":"1 serving","kcal":250,"protein":20,"carbs":25,"fat":8}
          ]
        }
      ]
    }
  },
  "favorites": [],
  "recent": []
}
```

## Tests

```bash
python3 -m unittest -v test_server.py
```
