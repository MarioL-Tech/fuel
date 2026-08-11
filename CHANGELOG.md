# Changelog

All notable changes to Fuel are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows SemVer-ish versioning while it is pre-1.0.

## [Unreleased]

### Added

- First-login onboarding for age, sex, height, weight, activity level, goal, chronic-illness context, and preferred protein per kilogram.
- Editable profile, IANA timezone, and micronutrient targets in Settings.
- Profile-based Mifflin-St Jeor calorie and macro calculator, including goal adjustment and automatic target recalculation after a weight change.
- Diary progress for fiber, sodium, sugars, saturated fat, cholesterol, potassium, calcium, iron, magnesium, zinc, vitamin C, vitamin D, and vitamin B12.
- Open Food Facts mapping for supported micronutrients.
- Timezone-aware “today”, defaulting to `Europe/Vienna`.

### Changed

- Improved generic-food search results for foods without barcodes, such as banana.
- Reordered the diary around the primary daily logging flow and improved small-screen readability.
- Moved the weight trend from Diary to Analysis.
- Simplified mobile navigation to Diary and Analysis bottom tabs; Settings remains available from the gear instead of a bottom tab.

## [0.4.0] - 2026-08-11

### Added

- Three-page Diary, Analysis, and Settings SPA.
- Mobile bottom navigation and responsive breakpoint fixes.

### Fixed

- Open Food Facts text search now uses the correctly filtering CGI endpoint instead of the v2 endpoint that ignored search terms.

## [0.3.0] - 2026-08-11

### Added

- Diary-style previous, next, and today navigation.
- Manual meal logging with Open Food Facts search, barcode lookup, portion scaling, recent foods, and manual fallback entry.

## [0.2.0] - 2026-08-11

### Added

- Login page, scrypt password storage, logout, and HMAC-signed session cookies.
- Server-side JSON persistence separated from the repository.
- Setup documentation and a public-facing screenshot.

### Changed

- Scrubbed personal data and machine-specific details in preparation for open-source release.

## [0.1.0] - 2026-08-10

### Added

- Initial Actuarius-built nutrition dashboard with calorie, macro, hydration, weight, and daily-note views.
- Meal data model and photo-assisted logging workflow.

[Unreleased]: https://github.com/MarioL-Tech/fuel/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/MarioL-Tech/fuel/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/MarioL-Tech/fuel/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/MarioL-Tech/fuel/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/MarioL-Tech/fuel/releases/tag/v0.1.0
