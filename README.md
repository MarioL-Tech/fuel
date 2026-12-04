# Fuel

**A self-hosted, open-source nutrition tracker that keeps your data on your hardware.** Fuel makes everyday food, hydration, and weight tracking fast today, while migraine and chronic-patient modules are on the roadmap.

No cloud account, ads, telemetry, package install, external database server, or build step.

## Screenshots

| Mobile diary | Desktop diary |
| --- | --- |
| ![Fuel diary on a 390 px mobile viewport with two-tab bottom navigation](assets/screenshot-mobile.png) | ![Fuel diary on a 1280 px desktop viewport](assets/screenshot-desktop.png) |

## Features

- **Daily diary** — previous/next/today navigation and a focused top-to-bottom flow: daily hero → macros and protein → food logger → hydration → meals → food detail → favorites → meal timeline → daily note → migraine symptoms. Hydration and the meal timeline use the full desktop width. On chronic-illness profiles the meal timeline, daily note, and symptom tracker are shown; other profiles get a leaner diary.
- **Bilingual UI** — the complete interface ships in English and German. Switch any time under Settings; the choice persists and Open Food Facts search results and product names follow the selected language.
- **Hydration** — ±250 ml, ±500 ml, ±1 L, and −/+ glass buttons with a daily goal, plus a seven-day history whose bars show a tooltip with the exact volume and share of the goal on hover, focus, or tap.
- **Migraine symptoms (chronic-illness profiles)** — a daily card with a 0–10 pain regulator and five flags (fatigue, tiredness, nausea, light sensitivity, dizziness), debounced auto-save per day, and inclusion in the JSON export.
- **Food logging** — bilingual German/English search with curated, USDA-backed generic foods placed ahead of Open Food Facts results; barcode lookup, drawer-based portion picker, editable values, recent foods, graceful upstream fallback, and manual entry.
- **Favorites** — save meals and re-log them in one tap.
- **Progress at a glance** — calories, macros, and micronutrients against daily targets; exceeding the energy goal shows `+N kcal over` in a warning color instead of a misleading `0 kcal left`.
- **Weight tracking** — enter weight on Analysis, directly above its 30-day trend; delete individual entries there, and automatically recalculate personal targets after a new entry.
- **Analysis** — 7-day momentum, weekly summary, rolling averages, and weight trend in responsive-height charts that stay legible from phone to desktop.
- **Rate-based personal targets** — onboarding and Settings collect an expected weekly weight change with synchronized −/+ controls and a slider. Fuel uses Mifflin-St Jeor and adjusts TDEE by `weight_change_per_week × 7700 / 7` kcal/day: a deficit for `lose`, a surplus for `gain`, and no adjustment for `maintain`, with a 1200 kcal/day floor.
- **Micronutrients** — fiber, sodium, sugars, saturated fat, cholesterol, potassium, calcium, iron, magnesium, zinc, vitamin C, vitamin D, and vitamin B12, with Open Food Facts mapping and editable targets.
- **Timezone-aware** — choose an IANA timezone (default `Europe/Vienna`) so “today” follows your locale.
- **Focused Settings** — profile and nutrition-target rows open floating panels: a bottom sheet on mobile and a centered modal on desktop. Settings cards stay stacked in one full-width column.
- **Installable PWA shell** — manifest, 192/512/maskable/Apple icons, and a versioned service-worker cache provide an offline application shell. Navigation is network-first, while API data and writes still require the Fuel server; the app installs on Android phones when served over HTTPS.
- **No runtime CDN** — htmx 2.0.4 and Alpine.js 3.14.9 are vendored under `static/vendor/`.
- **Mobile-first SPA** — exactly two primary tabs, Diary and Analysis, in both desktop navigation and the mobile bottom bar; Settings is available only from the gear icon.
- **Local-first** — Fuel binds to loopback by default; access must be restricted externally.

## Quick start

Requires Python 3.13 or newer.

```bash
git clone https://github.com/MarioL-Tech/fuel.git
cd fuel
python3 server.py
```

Open <http://localhost:8123> and complete onboarding to calculate your targets. Fuel creates `~/fuel-data/` on first run.

**Security warning:** Fuel has no built-in login; anyone who can access Fuel can read and write all its sensitive data. Use the loopback default and restrict any remote access to a private network or an access-control proxy. TLS alone is not access control. Never deploy without the user's explicit authorization.

See **[SETUP.md](SETUP.md)** for configuration, service, TLS, backup, and troubleshooting instructions. The standard Python installation remains available on NixOS and other distributions.

## Integration preferences

Integration settings are preferences only: provider selection offers **none, OpenAI, Anthropic, Google, or other**, and the MCP access preference offers **disabled, read-only, or read-write**. These selections are inert: they do not configure provider authentication or tokens, make provider API calls, or enable an operational MCP connection or server. They do not provide access control or enforce read-only behavior.

Fuel is unauthenticated, including on a LAN: anyone who can reach it can read and write sensitive data regardless of these preferences. Keep it on loopback or independently restrict access. Before any future integration becomes operational, plan and review authentication, authorization, data sharing, and safe read/write boundaries; do not treat these preferences as safeguards.

## Optional NixOS flake

Add `github:MarioL-Tech/fuel` as a flake input, import `inputs.fuel.nixosModules.default`, and set `services.fuel.enable = true;` in your NixOS configuration. A complete example and options are in [SETUP.md](SETUP.md#optional-nixos-flake). The module is off by default, listens on loopback, and opens no firewall ports. Its package uses Fuel's locked nixpkgs input rather than requiring Python on the host.

## API

JSON endpoints use `Content-Type: application/json`. The backend does not authenticate API requests; restrict access externally as described above.

| Method | Endpoint | Request / response |
| --- | --- | --- |
| `GET` | `/api/data` | Returns the complete canonical data object, including `profile.weight_change_per_week` (default `0.0`). |
| `POST` | `/api/data` | Update `day` fields (`water`, `weight`, `note`, `symptoms`), `targets`, or `favorites`; `symptoms` accepts a `pain` value from 0–10 plus the five boolean flags `fatigue`, `tiredness`, `nausea`, `light_sensitivity`, `dizziness`; returns the data object. |
| `POST` | `/api/meals` | Append, update, or delete a meal for `date`; returns the data object. |
| `GET` | `/api/search?q=banana` | Searches Open Food Facts and returns normalized products with per-100 g nutrients. |
| `GET` | `/api/product?code=…` | Looks up a numeric barcode and returns one normalized Open Food Facts product. |
| `POST` | `/api/profile` | Save `age`, `sex`, `height_cm`, `activity`, `goal`, `weight_change_per_week`, chronic-illness fields, `protein_per_kg`, and `weight_kg`; recalculates and returns `{"profile":…, "targets":…}`. The weekly rate is validated from `0.0` to `3.0` kg/week. |
| `POST` | `/api/settings` | Update any combination of `timezone`, `language`, `ai_provider`, and `mcp_access`. Values are validated; integration preferences are inert and do not enable AI or MCP. Returns settings. |

## Data schema

Fuel stores runtime data in SQLite (`~/fuel-data/fuel.db` by default). `db.py` enables WAL mode and a 5-second `busy_timeout`; it stores metadata, the singleton profile, and date-keyed days separately while preserving the JSON-compatible API document below. Override the path with `FUEL_DB_FILE` or `--db`.

Existing `food-log.json` installations can be imported with `python3 migrate.py`. The migration creates `food-log.json.bak`, skips a populated database unless `--force` is supplied, and leaves the source JSON intact. See [SETUP.md](SETUP.md#migrate-from-json) for the safe migration procedure.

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
    "weight_change_per_week": 0.5,
    "created": "2026-08-11T08:00:00+00:00",
    "updated": "2026-08-11T08:00:00+00:00"
  },
  "settings": {
    "timezone": "Europe/Vienna",
    "language": "en",
    "ai_provider": "none",
    "mcp_access": "disabled"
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
      "weight": 75.4,
      "symptoms": {
        "pain": 7,
        "fatigue": true,
        "tiredness": false,
        "nausea": false,
        "light_sensitivity": false,
        "dizziness": false
      }
    }
  },
  "favorites": [],
  "recent": []
}
```

### Target calculator

Fuel calculates `BMR = 10 × weight_kg + 6.25 × height_cm − 5 × age + sex_adjustment`, where the adjustment is `+5` for male, `−161` for female, and `−100` for other. It then applies:

```text
daily_rate_kcal = weight_change_per_week × 7700 / 7
goal_adjustment = -daily_rate_kcal for lose, +daily_rate_kcal for gain, 0 for maintain
kcal_target = max(1200, round(BMR × activity + goal_adjustment))
```

`7700 kcal` approximates 1 kg of body-weight change. The previous fixed `−500` kcal/day loss and `+300` kcal/day gain adjustments are no longer used. `weight_change_per_week` defaults to `0.0`, is validated from `0.0` to `3.0` kg/week by the API, and is ignored when the goal is `maintain`.

Worked example: for a 26-year-old male at 180 cm and 80 kg, BMR is 1800 kcal and activity `1.55` gives TDEE 2790 kcal. Losing `0.5 kg/week` applies a 550 kcal/day deficit, producing a target of **2240 kcal/day**.

## Design constraints

- **Tritan-safe, labeled data palette** — background `#0d1117`, panel `#161b22`, text `#e6edf3`, muted `#8b98a5`, protein `#ff5f5f`, carbs `#ffc02e`, fat `#3ecf8e`; accent blue `#5b8cff` is chrome only. Color is never the sole differentiator.
- **Minimal stack** — Python 3.13 standard library only, one `nutrition-overlay.html` frontend, SQLite from the standard library, vendored browser libraries, and no build pipeline.
- **Externally restricted access** — no built-in login for now; bind to loopback and use a private network or access-control proxy for remote access. TLS alone does not restrict access.
- **Accessible interaction** — touch-friendly responsive layouts and `prefers-reduced-motion` support.

## Roadmap

- Modular tracking architecture and optional modules.
- Migraine/chronic-patient module: attacks, aura, triggers, medication, energy/PEM, and clinician-friendly views. A daily symptom and pain tracker is already available on chronic-illness profiles.
- Correlation insights across nutrition, hydration, symptoms, and attacks.
- Offline data entry and later synchronization; the installable offline shell is already available.
- In-app photo-assisted meal logging.

## Tests

```bash
python3 -m unittest -v test_server.py
```

## License

[MIT](LICENSE) © 2026 Mario L
