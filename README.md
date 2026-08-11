# Fuel

**A self-hosted, open-source nutrition tracker that keeps your data on your hardware.** Fuel makes everyday food, hydration, and weight tracking fast today, while migraine and chronic-patient modules are on the roadmap.

No cloud account, ads, telemetry, database, package install, or build step.

## Screenshots

| Mobile diary | Desktop diary |
| --- | --- |
| ![Fuel diary on a 390 px mobile viewport with two-tab bottom navigation](assets/screenshot-mobile.png) | ![Fuel diary on a 1280 px desktop viewport](assets/screenshot-desktop.png) |

## Features

- **Daily diary** — previous/next/today navigation and a focused top-to-bottom flow: daily hero → macros and protein → food logger → hydration → meals → food detail → favorites → meal timeline → daily note. Hydration and the meal timeline use the full desktop width.
- **Food logging** — bilingual German/English search with curated, USDA-backed generic foods placed ahead of Open Food Facts results; barcode lookup, drawer-based portion picker, editable values, recent foods, graceful upstream fallback, and manual entry.
- **Favorites** — save meals and re-log them in one tap.
- **Progress at a glance** — calories, macros, and micronutrients against daily targets.
- **Weight tracking** — enter weight on Analysis, directly above its 30-day trend; new entries automatically recalculate personal targets.
- **Analysis** — 7-day momentum, weekly summary, rolling averages, and weight trend in responsive-height charts that stay legible from phone to desktop.
- **Automatic personal targets** — the first-run wizard collects age, sex, height, weight, activity, goal, chronic-illness context, and protein preference, then uses Mifflin-St Jeor to calculate calorie, macro, and micronutrient targets. Goal adjustments are `lose -500`, `maintain ±0`, and `gain +300`; protein follows body weight, fat receives 28% of calories, and carbs receive the remainder.
- **Micronutrients** — fiber, sodium, sugars, saturated fat, cholesterol, potassium, calcium, iron, magnesium, zinc, vitamin C, vitamin D, and vitamin B12, with Open Food Facts mapping and editable targets.
- **Timezone-aware** — choose an IANA timezone (default `Europe/Vienna`) so “today” follows your locale.
- **Mobile-first SPA** — exactly two primary tabs, Diary and Analysis, in both desktop navigation and the mobile bottom bar; Settings is available only from the gear icon.
- **Private by default** — login gate, scrypt password hash, and an HMAC-signed 30-day `fuel_session` cookie.

## Quick start

Requires Python 3.13 or newer.

```bash
git clone https://github.com/MarioL-Tech/fuel.git
cd fuel
python3 server.py
```

Open <http://localhost:8123>. On the first run, Fuel creates `~/fuel-data/`, generates a strong password, and prints it once; log in with the printed credentials, then complete onboarding to calculate your targets.

See **[setup.md](setup.md)** for configuration, service, TLS, backup, and troubleshooting instructions.

## API

JSON endpoints use `Content-Type: application/json`. Except for login, every endpoint requires a valid `fuel_session` cookie.

| Method | Endpoint | Auth | Request / response |
| --- | --- | :---: | --- |
| `POST` | `/api/login` | No | Send `{"username":"…","password":"…"}`; sets the session cookie and returns `{"ok":true}`. |
| `POST` | `/api/logout` | Yes | Empty JSON object accepted; expires the cookie and returns `{"ok":true}`. |
| `GET` | `/api/data` | Yes | Returns the complete canonical data object. |
| `POST` | `/api/data` | Yes | Update `day` fields (`water`, `weight`, `note`), `targets`, or `favorites`; returns the data object. |
| `POST` | `/api/meals` | Yes | Append, update, or delete a meal for `date`; returns the data object. |
| `GET` | `/api/search?q=banana` | Yes | Searches Open Food Facts and returns normalized products with per-100 g nutrients. |
| `GET` | `/api/product?code=…` | Yes | Looks up a numeric barcode and returns one normalized Open Food Facts product. |
| `POST` | `/api/profile` | Yes | Save profile fields plus `weight_kg`; recalculates and returns `{"profile":…, "targets":…}`. |
| `POST` | `/api/settings` | Yes | Send `{"timezone":"Europe/Vienna"}`; validates the IANA timezone and returns settings. |

## Data schema

Fuel stores one JSON file, `~/fuel-data/food-log.json` by default. Older files are filled with new defaults when read.

```json
{
  "updated": "2026-08-11",
  "profile": {
    "age": 34,
    "sex": "other",
    "height_cm": 175,
    "activity": 1.55,
    "goal": "maintain",
    "chronic_illness": true,
    "chronic_illness_note": "Optional context",
    "protein_per_kg": 1.6,
    "created": "2026-08-11T08:00:00+00:00",
    "updated": "2026-08-11T08:00:00+00:00"
  },
  "settings": {
    "timezone": "Europe/Vienna"
  },
  "targets": {
    "kcal": 2200,
    "protein": 120,
    "carbs": 274,
    "fat": 68,
    "water": 2500,
    "fiber": 30,
    "sodium_mg": 2300,
    "sugars": 50,
    "sat_fat": 20,
    "cholesterol_mg": 300,
    "potassium_mg": 3500,
    "calcium_mg": 1000,
    "iron_mg": 14,
    "magnesium_mg": 400,
    "zinc_mg": 11,
    "vitamin_c_mg": 100,
    "vitamin_d_ug": 15,
    "vitamin_b12_ug": 2.4
  },
  "days": {
    "2026-08-11": {
      "meals": [
        {
          "name": "Breakfast",
          "time": "08:15",
          "source": "Open Food Facts",
          "items": [
            {
              "name": "Example food",
              "qty": "100 g",
              "kcal": 250,
              "protein": 20,
              "fat": 8,
              "carbs": 25,
              "fiber": 4,
              "sodium_mg": 120,
              "sugars": 6,
              "sat_fat": 2,
              "cholesterol_mg": 10,
              "potassium_mg": 300,
              "calcium_mg": 100,
              "iron_mg": 2,
              "magnesium_mg": 40,
              "zinc_mg": 1,
              "vitamin_c_mg": 12,
              "vitamin_d_ug": 1.5,
              "vitamin_b12_ug": 0.8
            }
          ]
        }
      ],
      "water": 1500,
      "note": "Training day",
      "weight": 75.4
    }
  },
  "favorites": []
}
```

## Design constraints

- **Tritan-safe, labeled data palette** — background `#0d1117`, panel `#161b22`, text `#e6edf3`, muted `#8b98a5`, protein `#ff5f5f`, carbs `#ffc02e`, fat `#3ecf8e`; accent blue `#5b8cff` is chrome only. Color is never the sole differentiator.
- **Minimal stack** — Python 3.13 standard library only, one `nutrition-overlay.html` frontend, one JSON data file, no database or build pipeline.
- **Auth-gated** — scrypt-derived password hash in a separate `auth.json`; stateless, HttpOnly, SameSite=Strict, HMAC-SHA256 signed session cookie. Use TLS outside a trusted LAN.
- **Accessible interaction** — touch-friendly responsive layouts and `prefers-reduced-motion` support.

## Roadmap

- Modular tracking architecture and optional modules.
- Migraine/chronic-patient module: attacks, aura and symptoms, triggers, medication, energy/PEM, and clinician-friendly views.
- Correlation insights across nutrition, hydration, symptoms, and attacks.
- PWA/offline logging and later sync.
- In-app photo-assisted meal logging.

## Tests

```bash
python3 -m unittest -v test_server.py
```

## License

[MIT](LICENSE) © 2026 Mario L
