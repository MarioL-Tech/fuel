# Fuel

**Self-hosted tracking for everyone.** Fuel is a private, open-source tracker for nutrition, hydration, body weight, and daily notes — with first-class **migraine & chronic-illness integration** on the roadmap (attack log, aura/symptoms, triggers, medication, energy/PEM, correlation insights).

Your data stays on your hardware. No cloud, no accounts, no ads, no telemetry.

![Fuel dashboard](assets/screenshot.png)

## Features

- **Nutrition** — meals with per-item macros, calorie ring and macro bars vs. daily targets, day picker, photo-log friendly JSON
- **Food logging** — Open Food Facts search and barcode lookup, portion scaling, macro overrides, recent items, and an always-available manual fallback
- **Hydration** — water goal tracking with history
- **Body weight** — trend chart and delta stats
- **Daily notes** — one note per day, stored server-side
- **Favorites, streaks, rolling stats, export**
- **Full meal editing** — add, update, delete meals from the UI
- **Login-protected** — scrypt password hashing, stateless 30-day signed sessions, logout
- **Server-side storage** — data lives outside the repository, atomic writes, survives browser changes
- **Accessible by default** — mobile-first dark UI, tritan-safe palette, `prefers-reduced-motion`

## Planned

- **Migraine & chronic module** — attack log, aura/symptoms, triggers, medication adherence, energy/PEM autoregulation, trigger → attack correlations (designed for patients *and* their neurologists)
- **AI meal entry** — photo logging directly in the app
- **PWA / offline** — log from anywhere, sync later
- **Multi-user** — family accounts, read-only doctor view

## Quick start

```bash
git clone https://github.com/MarioL-Tech/fuel.git
cd fuel
python3 server.py
```

Open <http://localhost:8123> and log in. On first start the server generates a strong password and prints it once (only the scrypt hash is stored). Override it anytime with `FUEL_PASSWORD`.

Full installation, configuration, service setup, and troubleshooting: **[setup.md](setup.md)**.

## Why Fuel?

- **Privacy-first** — self-hosted; data lives in `~/fuel-data/` by default, never in the repository, never on someone else's server
- **Zero dependencies** — Python 3.13 standard library only; no pip, npm, database, or build step
- **Free forever** — MIT licensed, no paid tiers, no accounts
- **Built with chronic illness in mind** — logging takes seconds, works on a phone, and the roadmap targets what existing apps get wrong for chronic patients

## API

All data reads and writes require a valid session cookie.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/login` | Authenticate with `{"username":"...","password":"..."}` |
| `POST` | `/api/logout` | Clear the session cookie |
| `GET` | `/api/data` | Read the canonical nutrition data |
| `GET` | `/api/search?q=skyr` | Search Open Food Facts; returns up to 8 normalized products |
| `GET` | `/api/product?code=...` | Look up one normalized product by numeric barcode |
| `POST` | `/api/data` | Update targets, favorites, water, weight, or a daily note |
| `POST` | `/api/meals` | Append, update, or delete a meal for a date |

Append a meal:

```bash
curl -b cookies.txt -H 'Content-Type: application/json' \
  -d '{"date":"2026-01-15","meal":{"name":"Lunch","time":"12:30","items":[]}}' \
  http://localhost:8123/api/meals
```

## Tests

```bash
python3 -m unittest -v test_server.py
```

## Design constraints

- **Tritan-safe palette** — protein `#ff5f5f`, carbs `#ffc02e`, fat `#3ecf8e`; blue `#5b8cff` is chrome/accent only. Color is never the only differentiator (labels and position always accompany it).
- Dark, touch-friendly, mobile-first; respects `prefers-reduced-motion`.

## License

MIT © 2026 Mario L
