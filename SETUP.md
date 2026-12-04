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

On first start Fuel creates the data directory (`~/fuel-data/` by default) and `fuel.db` (SQLite). Open <http://localhost:8123>.

**Security warning:** Fuel has no built-in login. Anyone who can access Fuel can read and write all sensitive data. Use the loopback default; restrict remote access to a private network or an access-control proxy. TLS alone is not access control. Never deploy without the user's explicit authorization.

### Onboarding

The onboarding wizard asks for age, sex, height, weight, activity level, goal, expected weight change per week, optional chronic-illness context, and protein grams per kilogram. The weekly-rate regulator uses 44 px −/+ buttons and a synchronized `0–1.5 kg/week` slider in `0.1` steps. Fuel saves the profile and calculates calorie, macro, and micronutrient targets. You can edit the profile, timezone, language, and targets later under the Settings gear. On profiles with chronic illness enabled, the Diary additionally shows the meal timeline, daily note, and a migraine symptom card (0–10 pain regulator plus five daily symptom flags); on other profiles those cards are hidden.

The calorie adjustment is `weight_change_per_week × 7700 / 7` kcal/day: subtract it for `lose`, add it for `gain`, and ignore it for `maintain`. The API accepts `0.0–3.0 kg/week`, defaults missing values to `0.0`, and keeps a 1200 kcal/day floor. The old fixed `−500`/`+300` adjustments are no longer used.

## Configuration

Environment variables and CLI flags are read at startup:

| Variable | Default | Description |
| --- | --- | --- |
| `FUEL_DATA_DIR` | `~/fuel-data` | Base directory used by the default data paths. |
| `FUEL_DB_FILE` | `$FUEL_DATA_DIR/fuel.db` | SQLite database-path override. |
| `FUEL_DATA_FILE` | `$FUEL_DATA_DIR/food-log.json` | Legacy JSON input used by `migrate.py`; the server does not read it. |
| `FUEL_HOST` | `127.0.0.1` | Bind address (loopback by default). |
| `FUEL_PORT` | `8123` | TCP port. |

Exact CLI flags:

| Flag | Equivalent setting |
| --- | --- |
| `--host HOST` | `FUEL_HOST` |
| `--port PORT` | `FUEL_PORT` |
| `--db PATH` | `FUEL_DB_FILE` |

CLI values override their environment-backed defaults. `FUEL_DATA_DIR` only establishes default paths; explicit `FUEL_DB_FILE` or `--db` takes precedence. `migrate.py` separately accepts `--data`, `--db`, and `--force`.

```bash
FUEL_DATA_DIR=/srv/fuel-data \
FUEL_DB_FILE=/srv/fuel-data/fuel.db \
FUEL_HOST=127.0.0.1 \
FUEL_PORT=8123 \
python3 server.py
```

Keep the loopback bind unless remote access is deliberately protected. Binding to `0.0.0.0` exposes Fuel on all interfaces; a firewall alone is not a substitute for appropriate access restrictions.

## Integration preferences

The Settings choices are a provider preference (**none, OpenAI, Anthropic, Google, or other**) and an MCP access preference (**disabled, read-only, or read-write**). They are inactive preferences only. Selecting a provider does not set up authentication, collect or store provider tokens, or make provider API calls. Selecting an MCP preference does not start or connect an operational MCP service, and neither preference provides access control or enforces a read-only restriction.

Fuel has no built-in authentication, even on a LAN: anyone who can reach it can read and write sensitive data, regardless of these settings. Keep the loopback bind and independently restrict remote access; TLS alone is insufficient. Before enabling any future integration, plan its authentication and authorization, data exposure, and safe read/write boundaries, and review the deployment with the user's explicit authorization. Do not rely on these preferences as security controls.

## Optional NixOS flake

This is an alternative to the Python installation, not a requirement for it. In a NixOS configuration flake, for example:

```nix
{
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  inputs.fuel.url = "github:MarioL-Tech/fuel"; # Pin the desired revision in flake.lock.

  outputs = inputs@{ nixpkgs, ... }: {
    nixosConfigurations.example = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        inputs.fuel.nixosModules.default
        ./configuration.nix
        { services.fuel.enable = true; }
      ];
    };
  };
}
```

The module defaults to disabled. It installs its own package and Python using Fuel's locked nixpkgs input; it does not depend on host Python. `services.fuel.host` and `services.fuel.port` default to `127.0.0.1` and `8123`. The service runs as the dedicated `fuel` user, with private persistent state in `/var/lib/fuel` managed by systemd. The module does not open a firewall port or set up remote access. Changing the bind address can expose sensitive data; configure appropriate access control independently. No secrets belong in Nix configuration or the world-readable Nix store.

The login removal was handled separately in PR #2 and is now merged on main. When using an older auth-enabled Fuel revision with this module, its first start generates `/var/lib/fuel/auth.json` and may print the initial password to the system journal; restrict journal access and treat those logs and the auth file as secrets. Back up the auth file along with the database to retain login sessions and credentials. Do not put an auth file, password, or other runtime state in the Nix store. This module does not pass authentication-specific flags, and does not add authentication to the login-free version.

Update the consuming flake's lock file to update Fuel or its locked dependencies; review changes before rebuilding. Back up `/var/lib/fuel` securely before updates. Do not apply a configuration or migrate existing data without authorization and verified paths.

## Firewall

Fuel listens on TCP port **8123** by default (`FUEL_PORT`/`--port`). Loopback does not need a firewall opening. For remote access, prefer a protected proxy and restrict its firewall rules to authorized clients. The following broad port-opening examples do not provide access control and must only be used on an appropriately restricted private network:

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

For a reverse-proxy setup, keep `FUEL_HOST=127.0.0.1` and expose only the proxy port to authorized clients. Configure access control at the proxy or restrict access to a private network; TLS alone is insufficient.

## Run as a service

For NixOS, see the optional [flake module](#optional-nixos-flake) above. The following is an example for a conventional Linux installation; adjust paths and your Python binary.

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
sudo journalctl -u fuel -f
```

## TLS / reverse proxy

Bind Fuel to `127.0.0.1`. For remote access, use a private network or configure an access-control proxy, and use TLS to protect traffic. TLS alone does not authenticate or authorize users. The examples below only terminate TLS and proxy traffic; they do **not** configure access control and must not be exposed without additional restrictions.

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

Fuel includes a web app manifest, PNG icons, and a service worker. The shell caches the frontend and locally vendored htmx 2.0.4 and Alpine.js 3.14.9; it uses network-first navigation with a cached-shell fallback. API responses and writes are not cached, so offline tracking is not yet available.

Service workers require a secure context. Installation works on `https://` deployments and on `http://localhost`; plain HTTP on a LAN address remains fully usable as a website but normally cannot install or activate the offline shell. The manifest, service worker, icons, and vendored assets support installation and updates of the shell.

### Install Fuel as an app on your phone (Android)

The install prompt requires Fuel to be served over HTTPS or from `http://localhost`. In Chrome on Android, open your Fuel HTTPS URL, open the browser menu, then choose **Add to Home screen** or **Install app**.

A plain-HTTP LAN address remains fully usable in the browser, but Android cannot install it as an app. Phone installation therefore needs a TLS reverse proxy or tunnel with appropriate access restrictions (see [TLS / reverse proxy](#tls--reverse-proxy)) and suitable firewall rules (see [Firewall](#firewall)).

## Data and backups

Runtime state is outside the repository by default:

```text
~/fuel-data/
├── fuel.db         # SQLite: profile, settings, targets, days, meals, favorites, recent items
├── fuel.db-wal     # may exist while Fuel is running
└── fuel.db-shm     # may exist while Fuel is running
```

Stop Fuel before a file-level backup so SQLite checkpoints its WAL, then copy `fuel.db`. Protect backups as sensitive personal data.

```bash
install -d /backup/fuel
cp --preserve=mode,timestamps ~/fuel-data/fuel.db /backup/fuel/fuel-$(date +%F).db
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

### Port already in use

```bash
FUEL_PORT=9000 python3 server.py
# or
python3 server.py --port 9000
```

### Cannot reach Fuel from another device

- Confirm the protected proxy or private network is reachable and configured to allow the authorized device.
- Check the bind address and firewall rules (see [Firewall](#firewall)); do not expose Fuel broadly to troubleshoot connectivity.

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
