# Fuel

Fuel is a self-hosted nutrition dashboard with authenticated, server-side storage. It tracks meals and per-item macros, nutrition targets, hydration, body weight, daily notes, favorites, streaks, and rolling statistics.

- Python 3.13 standard library only
- Single-file frontend with inline CSS and JavaScript
- No package installation, CDN, fonts, database, or build step
- Mobile-first dark interface with a tritan-safe data palette
- Password hashing with `hashlib.scrypt`
- Stateless HMAC-signed sessions lasting approximately 30 days

## Run

```bash
python3 server.py
# Open http://localhost:8123
```

The server binds to `0.0.0.0:8123` by default. On first start it creates the external data directory, generates a strong password, prints it once, and writes only its scrypt hash to the auth file.

Default runtime files are outside the repository:

```text
~/fuel-data/food-log.json
~/fuel-data/auth.json
```

Override configuration at startup:

```bash
FUEL_USERNAME=alice \
FUEL_PASSWORD='use-a-long-random-password' \
FUEL_DATA_DIR=/srv/fuel-data \
FUEL_HOST=0.0.0.0 \
FUEL_PORT=8123 \
python3 server.py
```

`FUEL_PASSWORD` overrides the stored password for that process. `FUEL_DATA_FILE` and `FUEL_AUTH_FILE` can override the two file paths individually.

The service uses an `HttpOnly`, `SameSite=Strict` cookie. Plain HTTP is suitable only on a trusted LAN. Use a TLS reverse proxy before exposing Fuel beyond it.

## API

All data reads and writes require a valid session.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/login` | Authenticate with `{"username":"...","password":"..."}` |
| `POST` | `/api/logout` | Clear the session cookie |
| `GET` | `/api/data` | Read the canonical nutrition data |
| `POST` | `/api/data` | Update targets, favorites, water, weight, or a daily note |
| `POST` | `/api/meals` | Append, update, or delete a meal for a date |

Append a meal:

```bash
curl -b cookies.txt -H 'Content-Type: application/json' \
  -d '{"date":"2026-01-15","meal":{"name":"Lunch","time":"12:30","items":[]}}' \
  http://localhost:8123/api/meals
```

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
  "favorites": []
}
```

Writes are atomic. Keep backups of the external data directory.

## Test

```bash
python3 -m unittest -v test_server.py
```

## Design constraints

Nutrition data uses a tritan-safe palette with labels and position so color is never the only differentiator:

- Protein: `#ff5f5f`
- Carbs: `#ffc02e`
- Fat: `#3ecf8e`
- Blue chrome/accent only: `#5b8cff`

The dashboard remains dark, touch-friendly, mobile-first, and respects `prefers-reduced-motion`.

## License

MIT © 2026 Mario L
