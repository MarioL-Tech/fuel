# Working on Fuel

Fuel is a privacy-focused, self-hosted nutrition tracker. Favor fast daily use, accessibility, and a simple deployment over a larger stack. Preserve the open-source, self-hostable design.

## Safety and authorization

- Production data and authentication state are outside the repository. `/var/lib/hermes/fuel-data/` contains real personal data: never modify, delete, migrate, or overwrite it without Mario's explicit authorization. Do not copy real data into tests, fixtures, logs, commits, chat, or documentation. Never expose credentials, tokens, or cookies.
- Keep tests and smoke checks isolated in temporary directories, with explicit database and authentication paths. Do not run `migrate.py` against production without explicit authorization, verified paths, and backups; `--force` can replace data.
- Verify the actual host, deployment location, data paths, and routing before deployment; do not assume the current checkout is the production installation. Ask before writing to another machine.
- Do not expose plain HTTP directly to the public Internet; use a TLS reverse proxy or tunnel beyond a trusted LAN.

## Workflow

- Before repository changes, inspect `git status` and synchronize with `git pull --rebase origin main`, preserving unrelated local work. Resolve or report conflicts rather than discarding changes.
- Make changes on a feature branch and open a pull request. Never push directly to `main` or merge without Mario's explicit authorization. Stage only intended files and review the diff before committing.
- Clearly distinguish proposed, branch-only, merged, and deployed changes. Keep project history in `CHANGELOG.md`, not in this file.
- Run `python3 -m unittest test_server.py` and relevant UI or smoke checks. Verify generated artifacts and actual runtime behavior where affected, rather than relying solely on command success. Report checks not performed.

## Architecture and invariants

- Python 3.13+ standard library only: no pip dependencies, external database server, Node build, or frontend build pipeline. `server.py` serves the single-page `nutrition-overlay.html`; `db.py` stores the API document in SQLite with WAL and a five-second busy timeout.
- Preserve the existing JSON document and API compatibility. Keep server read-modify-write operations under `DATA_LOCK`; it is process-local and does not coordinate multiple server processes.
- Read `README.md`, `setup.md`, and the implementation for current configuration, behavior, and API shapes before changing them. Keep documentation and tests in sync with behavioral changes.
- Application data and APIs require login, except `/api/login`; the PWA shell and static installation assets must remain available before login. Preserve scrypt password hashing and signed, HttpOnly, SameSite=Strict session cookies, including the remember-me distinction.
- The service worker caches the application shell, not authenticated API responses or offline writes. PWA installation on phones requires HTTPS; a plain HTTP LAN address is not a secure context. Browser libraries in `static/vendor/` are local and must not become runtime CDN dependencies.
- When changing cached assets, review the service worker's shell list and cache version; test updates, authentication redirects, and offline behavior.
- Preserve English and German translations and language-aware food search/cache behavior. Generic USDA-backed foods and manual entry must remain useful when Open Food Facts is unavailable; barcode lookup relies on that service.
- Preserve timezone-aware dates, the profile-gated chronic-illness UI, and supported nutrient units and validation. When changing target calculations or data shapes, update backend, frontend, tests, and documentation together.
- Maintain mobile and desktop usability, touch-friendly controls, reduced-motion support, and accessible labels and visual distinctions that do not rely on color alone.
- The frontend renders HTML and reattaches handlers after rerenders. Escape user and server strings when interpolating markup, preserve input state and the intended date for delayed saves, and test dynamic content in both languages.
