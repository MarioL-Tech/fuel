# Fuel

**A self-hosted, open-source nutrition tracker that keeps your data on your hardware.** Fuel tracks everyday food, hydration and weight, with optional symptoms and migraine logging.

No cloud account, ads, telemetry, package install, external database server, or build step.

## Screenshots

| Mobile diary | Desktop diary |
| --- | --- |
| ![German diary in light mode with bottom navigation](assets/screenshot-mobile.png) | ![English diary in dark mode with hydration and favorites beside the food log](assets/screenshot-desktop.png) |

## Features

- **Daily diary** — a calorie dial and labeled macro bars show remaining energy and intake against daily goals. Expand protein and micronutrients, individual food details or seven-day hydration history when needed. Chronic-illness profiles also have a meal timeline, daily note and symptom tracker.
- **Streak** — consecutive diary dates with a meal, positive weight or water amount, or a nonblank daily note. Counts back from today in the diary time zone, or yesterday if today has no qualifying entry. Sleep or steps alone do not count.
- **Bilingual UI** — the complete interface ships in English and German. Switch any time under Settings; the choice persists and Open Food Facts search results and product names follow the selected language.
- **Appearance** — choose a persistent dark or light theme in Settings; interface motion respects the device's reduced-motion preference.
- **Hydration** — ±250 ml, +500 ml, +1 L, and −/+ glass (300 ml) buttons with a daily goal, plus a seven-day history whose bars show a tooltip with the exact volume and share of the goal on hover, focus, or tap.
- **Unconfirmed health edits** — if a direct sleep, check-in, dose or migraine change is not confirmed, copy your edits and reload that date before trying again. The change may already be saved.
- **Sleep** — with chronic illness enabled, record time asleep on the wake date and optionally rate quality from 1 to 5. Analysis averages recorded nights over 30 days. Choose **Compare sleep** to compare duration with fatigue, migraine peak pain or previous-day food intake.
  A rating includes the duration shown. If tab logging reports a conflict,
  **Use mine** can replace newer minutes as well as the rating. Check
  both versions before confirming. To keep the server's duration,
  choose **Keep server**, review the wake date and rate it again if needed.
- **Medication history** — enable chronic illness, then use Diary → Medication. Record a dose with its unit and mark it taken or skipped. Add a time and optional reported effect for taken doses. Set weekly schedules with start and optional end dates, one time per schedule. Analysis shows the 30 days ending on the selected date. New records from a scheduled prompt check the original plan and diary time zone before saving, including in the tab queue. Schedules are not alarms or dosing advice. An absent entry is unknown, not a skipped dose. To record doses after an offline restart, explicitly include medication schedules, entries and notes in a new encrypted copy. Draft schedule additions, edits and removals offline and review them after login. Pending changes are not active plans. Saved schedules can be outdated.
  In a private offline copy, match look-alike medication choices by date
  and **Record** number or by **Schedule** number. These are positions
  in the saved lists, not doses, permanent IDs or Pending numbers.
- **Migraine symptoms (chronic-illness profiles)** — a daily card with a 0–10 pain regulator and five flags (fatigue, tiredness, nausea, light sensitivity, dizziness), debounced auto-save per day, and inclusion in the JSON export.
  New tab edits from v162 use the profile-checked `dailySymptoms` operation. If tracking was disabled before delivery, discard just that date’s local symptom edits or retry after deliberately enabling tracking again. Older queued `symptoms` operations remain unchanged.
- **Energy & PEM** — with chronic illness enabled, rate energy, fatigue and exertion separately in Diary. Log post-exertional malaise (PEM) on the day symptoms worsen, even if the activity happened earlier. Analysis averages each rating only over days you recorded it. Fuel does not diagnose PEM or infer a cause.
- **Health report** — Analysis → Energy & PEM → Review report. Preview 7, 30 or 90 calendar days ending on the selected date and use the browser to print or save PDF. Includes daily ratings, checked symptoms, pain and migraine starts. Explicit No answers, wake-date sleep duration and quality (when the Sleep tracker is visible), attack medication notes, possible triggers and recorded dose history are separate opt-ins each time. Dose notes and schedules are never printed in this report. General notes, food, weight and profile details are omitted.
- **Migraine attacks** — enable chronic illness in Profile, then use **Diary → Migraine → + Attack** on the start date. Record separate attacks with optional peak pain, aura, possible triggers and medication notes. Leave the end blank for an ongoing attack. Edit it on a later day to set the end. Diary and Analysis show each attack’s recorded time zone, even if you later change the diary zone. Analysis shows logged starts, distinct start dates and attacks with reported aura for the 30 calendar days ending on the selected date. Missing entries do not imply symptom-free days. The tracker does not determine triggers or recommend medication.
- **Local food search** — 7,090 bilingual BLS 4.0 records and 27 USDA-based staples. Try *Semmel*, *Kaiserschmarrn*, *Reis roh* or *cooked rice*. Preparation matters: check the full name and weight before logging. Use the **Open Food Facts** button for an external search, or [import an optional local product index](SETUP.md#food-databases).
- **Austrian products** — browse 7,270 bundled foods from [Open Food Facts](https://world.openfoodfacts.org/) in **Log food → Search → Catalog**. Pick Austria or filter by BILLA, SPAR, Hofer or Lidl. The date shows the loaded export, not live inventory. The [separate Austrian database](static/austria.json) is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). [Monthly updates](SETUP.md#optional-catalog-updates) are opt-in.
- **Camera barcode entry** — choose **Log food → Barcode → Scan with camera** over HTTPS or localhost. Center an upright EAN-8 or EAN-13 in good light. Fuel stops scanning after two matching reads or 30 seconds, including time waiting for permission. A browser prompt can stay open longer; late streams are stopped when received. Frames stay on-device. Review the digits and tap **Lookup** to search; an unknown code may be sent to Open Food Facts. Verify the product and portion before logging. Manual input remains available.
- **My foods** — save a manual food with an optional barcode, or adjust a portion and save it from the food picker. This saves the portion size and converts the values back to 100 g without logging a meal. Your saved version takes priority; removing it reveals the original. Historical meals are not rewritten.
- **Recipes** — choose **Add to recipe** in the portion picker for each ingredient. Give the recipe a name and enter its final cooked weight or leave it blank for the ingredient total. Save to My foods, then log portions by weight. A nutrient is only totaled if every ingredient supplies it. No cooking-loss adjustment is assumed. The unsaved draft is in memory only.
  Recipe names allow 300 characters. While saving, wait for the result.
  Changes made meanwhile stay in the draft; saving again creates a
  separate recipe. If the result is uncertain, reload and check My foods
  before saving again. Copy any unsaved changes first.
- **Unconfirmed My foods changes** — a save, correction or removal may
  have succeeded even if the reply was lost. Copy your edits, reload
  and check My foods before making another change.
- **Favorites** — expand a saved meal to check the portions, or tap **Log** to repeat it immediately. Removing a star asks for confirmation. Check the list position each time: removing one Favorite moves the next one up. Diary entries and schedules stay.
- **Undo deletion** — after deleting a meal or weight in the app, select **Undo** promptly. The 30-second limit includes server suspend and preparing the restore in SQLite. Only the latest deletion in the session is reversible. It restores the original date and meal position, not an earlier copy of the whole diary. Reloading loses the button; signing out or restarting the server ends the opportunity. Conflicting changes are not overwritten.
  While **Undo** is shown, meal and weight delete buttons in this tab
  are paused. Choose **Done** to keep the deletion and close the offer.
  Deleting in another tab can still replace the session's last undo.
  If a deletion or restore is unconfirmed, further meal and weight
  deletions pause in this tab. Copy unsaved edits, reload and check
  the indicated date. The change may already have happened.
- **Automatic backups** — seven daily SQLite nutrition snapshots by default. Saved foods and recurring meal or medication schedules count even without a diary entry. Before rotating old files, Fuel verifies all older daily snapshots, including those it plans to keep. A damaged copy stops rotation and reports failure instead of displacing a usable one. See **Settings → Backup & export** for the last scheduled check. Restore is local to the server, not a browser operation. Use separate database and snapshot names without SQLite sidecar suffixes. See [setup and recovery](SETUP.md#nutrition-snapshots).
  **Last check** is when the server finished checking, not when it copied
  the data. **Refresh** reads status only. Even a recently verified daily
  file can lack edits made after that day's snapshot.
- **Progress at a glance** — calories, macros, and micronutrients against daily targets; exceeding the energy goal shows `+N kcal over` in a warning color instead of a misleading `0 kcal left`.
- **Weight tracking** — enter weight for the selected date on Analysis, review the latest 30 entries, delete individual entries, and automatically recalculate personal targets after a new entry.
  Check the date, weight and goals before confirming a deletion. With a
  profile, even deleting an older reading can replace manual calorie and
  macro goals using the latest remaining weight. With no readings left,
  the goals stay unchanged.
- **Analysis** — 7-day momentum, weekly summary, rolling averages, and weight trend in responsive-height charts that stay legible from phone to desktop.
- **Rate-based personal targets** — onboarding and Settings collect an expected weekly weight change with synchronized −/+ controls and a slider. Fuel uses Mifflin-St Jeor and adjusts TDEE by `weight_change_per_week × 7700 / 7` kcal/day: a deficit for `lose`, a surplus for `gain`, and no adjustment for `maintain`, with a 1200 kcal/day floor.
- **Micronutrients** — fiber, sodium, sugars, saturated fat, cholesterol, potassium, calcium, iron, magnesium, zinc, vitamin C, vitamin D, and vitamin B12, with Open Food Facts mapping and editable targets.
- **Timezone-aware** — choose an IANA timezone (default `Europe/Vienna`) for “today”. Previous and Next, weekday labels, hydration history and weight chart spacing follow calendar dates regardless of device time changes.
  If you leave Settings before a time zone save finishes, Fuel keeps the date shown in Diary or Analysis. Choose **Today** to switch to the new local day.
- **Focused Settings** — profile and nutrition-target rows open floating panels: a bottom sheet on mobile and a centered modal on desktop. Settings groups stack on narrow screens.
- **Offline logging** — while connected, choose **Settings → Backup & export → Offline logging → Enable for tab** on a private device. Keep the signed-in tab open. Add meals, adjust water, or record weight, notes and symptoms without a connection. Pending edits sync automatically on reconnect; conflicting values require your choice. **Keep server** discards all pending edits to that record on that date after confirmation. Other queued changes wait for review. [Limits and privacy](SETUP.md#offline-logging).
  From v163, if disabled tracking blocks a queued sleep, Energy & PEM, dose or attack edit, **Discard these local edits** drops only the listed changes to that record. Review the remaining queue before sending it.
  From v198 the same option is available when the server returns HTTP 400 for a queued edit. Check the listed edits and the diary first. Discarding does not undo a change already saved.
- **Private offline editing** — save a passphrase-protected 30-day meal and water copy, then restart without a connection. New copies distinguish unknown nutrients (—) from zero and flag incomplete calorie totals. Combine 2–20 unsent portions from one date into a named meal, or split it back into editable portions before sending. Add manual meals and water, correct a saved water total, edit pending entries and save them encrypted. Enable **Food search** when saving to use cached Core and Austrian foods by name or barcode with your saved corrections. Optionally include and update weight, daily notes and, for chronic-illness profiles, sleep, daily pain and symptoms, energy/PEM check-ins, medication records and migraine attacks including trigger and medication notes. Select **Draft removal** to mark a saved weight, daily note, daily pain and symptom group, dose record, migraine attack, sleep entry or energy/PEM check-in for deletion after signed-in review. Each daily edit checks the previous value before replacing it. After signing in, use **Settings → Backup & export → Private offline startup → Review offline entries** to send each one. The viewer checks its five-minute limit before saving or sending. Separate from tab logging. [Setup and limits](SETUP.md#private-offline-startup).
- **Local search** — when refining a photo suggestion or searching the encrypted copy, use up to 300 characters. Check preparation and fortification before choosing a result.
- **Missing offline search results** — if a catalog is unavailable in the private copy, search again to retry the local cache. If it is still missing, use manual entry.
- **Offline package labels** — choose **Label per 100 g** in the encrypted editor, type the printed nutrition and enter the grams you ate. No photo or Food search needed. Review the scaled totals, save and edit after an offline restart, then send explicitly after sign-in. Choose **Meal** for already-scaled totals.
- **Offline barcode photos** — with Food search included, unlock the private copy and choose **Find food offline**. Read one upright barcode from a photo locally, check the digits and search cached foods. If the file picker hides Fuel, the copy locks; type the digits instead.
- **Photo-assisted meals** — in Diary, open **Use a meal or label photo**. Choose a picture, rotate or crop the preview locally, search for each food, set the portion and choose **Add to plate**. Review the list and save one meal with **Log plate**. If an online save is uncertain, use **Retry same save** in that preview. This reuses the original meal and time, not the photo. Discarding the preview cannot undo a save. Leaving or reloading loses this retry option; check the diary before entering the meal again. A horizontal EAN-8/13 in the photo can also populate the barcode field before you choose Lookup. Preview and barcode reading are local. With [optional server vision](SETUP.md#optional-server-vision), confirm one image transfer to suggest foods and grams or transcribe a printed per-100 g label. For suggested foods, select a local match and adjust grams beside the photo. **Add to plate** stages the reviewed portion; **Log plate** saves the combination. Label review also supports sugars, saturated fat, fibre and salt or sodium. Closing either photo panel or leaving the tab cancels local preparation, not an upload already started. If analysis fails, retry only after reviewing the photo again. Check every suggestion before logging. The full portion picker preserves unedited nutrient amounts instead of saving rounded preview totals. Enter 0 explicitly for a known zero. If an edited total falls below the portion’s sugars or saturated fat, check the label and correct the relevant field. Oversized previews can be resized locally before analysis. Crop small labels first for better detail.
- **Recurring meals** — Diary → Recurring meals → + New. Combine one or more entries from the selected day or Favorites, name the meal and choose a time and weekdays. On matching days, tap **Log** to record it once. Nothing is counted automatically. Expand a meal to review portions or change its schedule. Changes do not rewrite previous logs. **Different version in diary** means the saved meal differs from the current schedule. Check the logged portions before adding anything else. For offline restarts, select **Recurring meals and portions** when saving a private copy. Offline, turn an unsent meal into a new weekly schedule instead of logging it. Edit saved names, times and weekdays, remove portions or draft schedule deletion. Confirm the saved portions separately when eaten. If a different version won on another device, the local draft stays available for comparison. If a schedule was processed but the diary time zone changed, check its local time in the diary rather than submitting it again.
- **Tracking modules** — Settings → Backup & export → Tracking modules controls the weight entry and trend, recurring meals, meal photo helper, migraine attacks, medication, sleep and energy/PEM tools in this browser. Health tools still require a chronic-illness profile.
- **No runtime CDN** — htmx 2.0.4 and Alpine.js 3.14.9 are vendored under `static/vendor/`.
- **Responsive navigation** — top navigation on desktop and a bottom bar on mobile. **Log food** opens the diary logger from any page. Choose Search, Barcode, or Manual. Meals, favorites, water, and weight use the date selected in Diary or Analysis, not necessarily today. On phones, sign out at the bottom of Settings.
- **Local access** — a shared password protects the API; the backend accepts loopback binds only.

## Quick start

Run **one server per diary**. Use the actual database file, not a
symbolic link: Fuel refuses to serve file links because it cannot
back them up. Fuel keeps an empty private
`<database>.server.lock` file next to the database. Leave it in place,
even after shutdown. See [service operation](SETUP.md#service-operation).
If startup reports SQLite sidecars, preserve the database and companion
files together. Never delete them to start a new diary.

Requires Python 3.13 or newer.

```bash
git clone https://github.com/MarioL-Tech/fuel.git
cd fuel
python3 server.py --set-password  # enter and confirm interactively
python3 server.py
```

Open <http://127.0.0.1:8123> on the same machine, log in, and complete onboarding. Fuel creates `~/fuel-data/` by default. Password setup requires a terminal, accepts passwords of at least 6 characters and at most 1024 UTF-8 bytes, and revokes all existing sessions on reset. A six-digit PIN is much weaker than a longer passphrase; restrict access upstream.

**Security:** Login and throttling do not guarantee full security. Restrict access upstream and review the complete deployment. No HTTPS proxy is included.

**Deployment warning:** The current LAN-direct deployment must be redesigned before deploying this implementation: the backend refuses non-loopback binds. Remote access requires a separately configured HTTPS reverse proxy and exact origin/Host forwarding; no proxy or deployment is assumed. Review access controls and obtain explicit authorization before deployment. See [SETUP.md](SETUP.md#tls--reverse-proxy).

See **[SETUP.md](SETUP.md)** for configuration, service, TLS, backup, and troubleshooting instructions. The standard Python installation remains available on NixOS and other distributions.

## Integration preferences

After login, Settings lets you save, replace, or remove API tokens for **OpenAI, Anthropic, Google, and other** independently. The UI and API show only whether a token is stored; they never return the token. Tokens are stored as plaintext files under the private authentication directory (`auth/providers` by default), protected by file permissions, not encryption. Treat the files and backups as secrets. Use HTTPS for access except local development; see [SETUP.md](SETUP.md#tls--reverse-proxy).

The separate provider selection (**none, OpenAI, Anthropic, Google, or other**) and MCP access preference (**disabled, read-only, or read-write**) are inert. Saving a token or choosing a preference makes no AI requests and enables no provider connection, ChatGPT sign-in, or MCP connection or server. Preferences do not provide access control or enforce read-only behavior.

**Experimental local MCP** is a separate operator opt-in, not a browser preference. A trusted local stdio client can request one date at a time with independently granted access to nutrition, water alone, weight, sleep, migraine attacks alone (`attacks:read`), symptoms including attacks, recorded doses, current medication schedules (`medication-plans:read`) or recurring meals. A separate `foods:read` grant enables local bilingual food and barcode search, including My foods and corrections but not recipe ingredients. With `nutrition:write` a client can propose adding water, or a meal if it also has `foods:read`. Separate `weight:write`, `sleep:write` and `symptoms:write` grants allow proposals for empty daily records, including wellbeing. To propose a scheduled meal, combine `routines:read`, `routines:write` and `nutrition:write`. `medication:write` permits proposing reported doses, not reading plans, making recommendations or inferring missed doses. `attacks:write` separately allows reported migraine starts, including ongoing or overnight attacks, without private notes. Only a signed-in person can accept or decline in **Settings → MCP requests → Check requests**. No direct writes or remote MCP transport. The shared login does not grant or revoke client credentials. See [local MCP setup and limits](SETUP.md#local-mcp).

In **MCP requests**, each request has a number for the current list.
Numbers can change after a refresh. Check the client ID and name,
date and proposed entry again in the **Add once** confirmation.
Cancel if you cannot tell which request you are reviewing.
For a weight request, check the four nutrition targets shown as well.
With a profile, approving even an older weight can replace manual
targets using the latest weight. If those targets change, copy any
unsaved edits, reload and review the diary and pending requests again.
These targets are for the signed-in reviewer, not the proposing client.

For questions like “How much protein did I log today?”, grant only
`nutrition-totals:read` to a trusted local MCP client. The
`get_nutrition_totals` tool returns one date's logged food totals
without meal names, times, water or targets. If any portion lacks
protein, the protein total is unknown, not zero. Repeated calls can
still reveal eating patterns across dates.

Server vision is separate. Only an operator configuration enables it. A signed-in user can then explicitly send a preview to the Fuel server and its loopback model. No stored provider credential is read. This requires a trusted local-only model service and a review of its data handling. Fuel rejects short replies with a declared length and ambiguous model JSON such as repeated portion weights or label fields. A well-formed response can still be wrong; review every suggestion.

Fuel also rejects replies that omit or change the model name you confirmed,
including its tag. This check happens **after** sending the image. A matching
name cannot prove which model ran or where the image was processed.

From v234, check protein, carbs and fat for the selected grams beside
**Add to plate** and again on the plate. A dash means unknown, not zero.
Removing a hand-adjusted portion asks first because adding it again
won’t restore those picker edits.

From v237, changing grams after editing calories or macros in the
portion picker keeps your corrections visible. Restore the original
grams to keep them, or discard the edits to recalculate for the new
amount. Choosing the same amount keeps your edits.

From v243, the portion picker also shows sugars, saturated fat, fibre
and sodium when any of these are known. Check the line for the grams
you chose, not the per-100 g reference. For example, 1.25 g salt per
100 g gives 375 mg sodium in a 75 g portion.

From v231, **Remove photo** asks before discarding a draft, including
staged portions and meal time. **Rotate 90° right** and **Restore
original** ask before clearing a typed label or suggestions. These two
actions keep the portions and time. Cancel to keep editing.

From v226, choosing an unreadable replacement keeps the previous
photo, edits and plate. Check which preview is showing before sending.
If the preview moves during a crop drag, Fuel restores the previous
edges. Wait until it stops moving, then drag again.

From v240, **Apply crop** asks before clearing a typed label or photo
suggestions, even if you closed those sections. Decline to keep adjusting
the edges, or choose **Cancel crop** to return to the original review.
Applying the crop keeps staged portions and meal time. Opening Crop stops
local preparation. Cancelling does not restart analysis or recall an upload.

From v204, an unexpected model or diary check stops the photo upload.
If analysis fails after sending starts, the photo may already have reached
Fuel. There is no automatic retry. An unexpected status or error field
does not replace your existing review of the same photo.

From v209, Fuel also keeps your edits if any suggestion is malformed,
even when the request succeeded. For example, an estimated food with
no gram amount invalidates the whole list. A blank label reading is
allowed: check the package and fill in missing values yourself.

In a label review, change or clear a nutrient to see the model’s
original reading beside it. **Model: no reading** means the model
gave no value, not zero. Check the package before choosing a portion.

From v170, both photo tasks check the loaded diary before upload.
**No photo sent** means the check stopped this attempt. If the diary
changed after the check, Fuel can receive the upload but refuse analysis.
Reload and verify the diary before sending again.

## Optional NixOS flake

Add `github:MarioL-Tech/fuel` as a flake input, import `inputs.fuel.nixosModules.default`, and set `services.fuel.enable = true;` in your NixOS configuration. A complete example and options are in [SETUP.md](SETUP.md#optional-nixos-flake). The module is off by default, listens on loopback, and opens no firewall ports. Its package uses Fuel's locked nixpkgs input rather than requiring Python on the host.

Before deployment, you can [boot the default service in a disposable VM](RELEASE.md#boot-the-default-service-in-a-test-vm) on x86_64 Linux with KVM. The test checks private state, login, clean and automatic restarts, recovery of a confirmed diary edit from SQLite's write-ahead log, and daily and manual snapshots. It also restores an older diary and checks that the pre-restore safety copy brings back the newer records without reviving stale edits. It does not activate the module on the host.

The VM also fills a separate 8 MiB test filesystem during a diary write.
It checks that neither the edit nor its sync receipt was committed, then
retries the same operation after freeing space. A failed request on a real
server can still have committed. Check the diary before adding anything again.

The VM also checks what happens when an older daily snapshot is damaged.
Fuel can publish today's copy but still report a failed check. It keeps
the old copies if verification fails before rotation. The test restores
the damaged fixture from a separate verified copy and checks that the
next startup keeps the newest seven daily copies and both manual backups.

A [separate HTTPS VM test](RELEASE.md#check-https-in-a-test-vm) runs Fuel
behind a temporary loopback proxy. It checks access restrictions, the
app shell, uploads and two independent login sessions. It distinguishes
an interrupted upload stopped at the proxy from a saved edit whose
reply was never read. Retrying that saved edit after sign-out and a
newer change must not count it twice. The test also disconnects while
Fuel waits for SQLite. The same proxy status can mean the edit was
saved or not saved. Check the diary and retry only the original queued
operation, not a new entry. The VM neither configures a proxy on your
host nor verifies your deployment.

## API

Use valid Unicode in JSON keys and strings. Unpaired surrogate escapes
are rejected before processing, including in nested metadata. Ordinary
UTF-8 text and correctly paired escapes for emoji are supported.

JSON endpoints use `Content-Type: application/json`. At the backend, JSON uploads require a single decimal `Content-Length` of 1–1,000,000 bytes and no `Transfer-Encoding`. API requests require an exact `Host` matching the configured origin. `POST /api/auth/login` takes `password` and optional boolean `remember`; it requires the exact `Origin` and returns a CSRF token and session cookie. Other API endpoints require the session cookie; `GET /api/auth/session` returns the CSRF token, and `POST /api/auth/logout` revokes the current session. Mutating API requests require the exact `Origin` and `X-CSRF-Token`. GET/HEAD requests with an Origin must match it too. Static assets are public.

Five failed logins trigger a global 60-second lock; this can be abused to deny service, so restrict access upstream. Sessions expire after 12 hours, or 30 days with remember me; logout revokes the current session and resetting the password revokes all sessions. The cookie is HttpOnly and SameSite=Strict, with Secure set for HTTPS. This is a shared password, not per-user authorization.

| Method | Endpoint | Request / response |
| --- | --- | --- |
| `GET` | `/api/data` | Returns the complete canonical data object, including `profile.weight_change_per_week` (default `0.0`). |
| `POST` | `/api/data` | Update `day` fields (`water`, `weight`, `note`, `symptoms`), `targets`, or `favorites`; `symptoms` accepts a `pain` value from 0–10 plus the five boolean flags `fatigue`, `tiredness`, `nausea`, `light_sensitivity`, `dizziness`; returns the data object. |
| `POST` | `/api/routines` | Send `{id,expected,value,timezone}` to create, edit or remove a meal schedule. Optional `copies` on creation only. Returns the updated diary, or 409 for a changed schedule, match count or diary zone. Legacy requests without `timezone` skip the zone check. |
| `POST` | `/api/meals` | Append, update, or delete a meal for `date`; returns the data object. For `action` update or delete, supply an in-range zero-based integer `index` (decimal digit strings also accepted). An update preserves the existing `routineId` even if omitted; it cannot assign or change one. These index-only actions do not detect a reordered list. Prefer `/api/diary/delete` for checked deletion. |
| `GET` | `/api/backups/status` | Scheduled backup state (`disabled`, `checking`, `waiting`, `verified`, `failed`), retention count `keep` and, when verified, UTC snapshot `date`. Completed checks include the UTC response header `X-Fuel-Backup-Checked` (`YYYY-MM-DDTHH:MM:SSZ`). No paths or backup contents. |
| `POST` | `/api/diary/delete` | Send `date`, `kind` (`meal` or `weight`), the exact displayed record or weight as `expected`, and the zero-based `index` for meals only. Optional meal-only `copies` checks the number of matching records. Optional weight-only `expectedTargets` checks the four goals below. Returns `{data, undo: {id, seconds}}`. |
| `POST` | `/api/diary/undo` | Send `{id}` from the last reversible deletion. Returns `{data}`. Requires the same session and is single-use. |
| `POST` | `/api/diary/attack` | Send `{date,expected,value:{key,entry}}` on a chronic-illness profile. Returns `{data}`, 409 if that attack changed or 403 if logging is disabled. |
| `POST` | `/api/medication-plans` | Send `{id,expected,value,timezone}` for a weekly plan. Optional `copies` on creation only. Returns the updated diary, or 409 for a changed plan, match count or diary zone. Legacy requests without `timezone` skip the zone check. |
| `POST` | `/api/diary/dose` | Send `{date,expected,value:{key,entry}}` to record or edit one dose. Returns `{data}`. For a new scheduled entry the optional `value.plan` compares the original schedule; a changed or removed plan returns 409. Both medication endpoints require chronic illness and reject stale edits with 409. |
| `POST` | `/api/diary/sleep` | Send `{date,expected,value}` on a chronic-illness profile. Returns `{data}`, 409 if that sleep entry changed, 403 if disabled. |
| `POST` | `/api/diary/wellbeing` | Send `{date,expected,value}` on a chronic-illness profile. Returns `{data}`, 409 on a changed check-in, 403 when disabled. |
| `POST` | `/api/diary/water` | Send `{date,delta}` with a signed adjustment in ml (−10000 to 10000). Applies once per request to the latest total, floored at zero. Returns `{data}`. Check before retrying after an uncertain response. |
| `POST` | `/api/diary/sync` | Start with `{"start":true}` for a database generation. Submit one operation at a time as described below. |
| `GET` | `/api/search?q=banana` | Searches Open Food Facts. Generic matches remain available if live search fails, including on an upstream 404. Live search and barcode results omit missing or invalid per-100 g nutrients; a reported zero remains zero. |
| `GET` | `/api/products?q=…` | Up to 12 matches from the optional local branded index. No upstream requests. The browser searches the public reference and personal foods separately. |
| `GET` | `/api/product?code=…` | Numeric barcode: personal food first, then the optional operator index, the bundled Austrian products, and finally live Open Food Facts. |
| `POST` | `/api/my-foods` | Send `{foodId,expected,food}`. The expected record is null on creation; food is null on deletion. Returns `{myFoods}`, or 409 on conflict. |
| `POST` | `/api/profile` | Save `age`, `sex`, `height_cm`, `activity`, `goal`, `weight_change_per_week`, chronic-illness fields, `protein_per_kg`, and `weight_kg`; recalculates and returns `{"profile":…, "targets":…}`. The weekly rate is validated from `0.0` to `3.0` kg/week. |
| `POST` | `/api/settings` | Update any combination of `timezone`, `language`, `theme` (`dark` or `light`), `ai_provider`, and `mcp_access`. Values are validated; integration preferences are inert and do not enable AI or MCP. Returns settings. |
| `GET` | `/api/provider-credentials` | Returns `{"providers":{"openai":false,"anthropic":false,"google":false,"other":false}}` with a boolean per provider indicating whether a token is stored; never returns token values. |
| `POST` | `/api/provider-credentials` | Save or replace with `{"provider":"openai","action":"set","token":"…"}`; remove with `{"provider":"openai","action":"delete"}`. Provider is `openai`, `anthropic`, `google`, or `other`. Returns the same status object. Tokens must be 1–4096 printable ASCII characters without spaces. Requires a session, exact Origin, and CSRF token. |

From shell v58 the authenticated `GET /api/data` response header
`X-Fuel-Generation` ties offline setup to the loaded database. Preserve it
through the proxy. The tab checks the generation before sending a batch;
each operation still requires the server-side generation check.
From v205 all start-only checks require a direct HTTP 200 without an
error field. An unverified check does not send the pending edit. Keep
the original tab or encrypted copy and verify the diary before retrying.

From shell v115, direct `POST /api/meals` writes include the loaded
`generation` after a start-only sync check. The server checks this optional
field under the diary lock before append, update or delete. A malformed
value returns 400; a different generation returns 409. Older requests
without the field do not receive this protection. This does not detect
changes within a diary or make index-only edits safe against reordering.

From v168, direct recurring meal confirmation uses `POST /api/meals`
with `{action:"logRoutine",generation,date,id,expected,timezone}`.
`expected` is the complete reviewed schedule. The server checks it and
the diary zone, requires a scheduled weekday and an empty slot for
this schedule on this date, then copies the stored portions. A conflict
returns 409. Older servers reject this action; never retry as an
unchecked append. Legacy appends and offline meal sync are unchanged.

Shell v116 also sends the optional top-level `generation` for direct
`POST` requests to `/api/routines`, `/api/medication-plans` and
`/api/diary/{sleep,wellbeing,attack,dose}`. The server checks it before
applying the original record and schedule checks. A mismatch returns
409 `diary changed`, not a conflict that can be resolved by replacing
the current entry. Older servers reject the extra field.

From v219, both signed-in schedule editors send `copies` on creation
(`expected: null`). This nonnegative integer counts matching schedules
of that kind before the save. Weekday order doesn't matter. All other
details must match, including dose text, dates, portion order and food
metadata. A changed count returns 409 `schedule count changed`, even
when the editor chose a fresh ID. Legacy requests omit the check.
Older servers reject the new field. Update both together.

From v203, direct meal and medication schedule changes check the returned
schedule and diary time zone before showing success. If unconfirmed, copy
edits and reload to check the schedules first. Creating again could add
a duplicate.

From shell v117 direct writes to `POST /api/data`, `/api/diary/water`
and `/api/diary/delete` also include `generation`. A stale generation
returns 409 before changing the diary or issuing an undo. Undo still
takes only its session-bound ID. Older servers ignore the extra field
on `/api/data` and reject it on water and deletion requests. This is
not a per-record conflict check or a guarantee against duplicate retries.

Shell v118 extends this check to `POST /api/profile`, `/api/settings`
and `/api/my-foods`. The optional top-level `generation` is checked under
the diary lock and never copied to profile, settings or food records.
Older servers reject these requests with the extra field. The header
is not an authentication credential and does not identify a user.

From shell v119 the signed-in MCP request list also checks the loaded
diary. Preserve `X-Fuel-Generation` in both directions for
`GET /api/mcp/reviews`. Approval and decline check the loaded diary
as well as the proposal's own generation. See [SETUP.md](SETUP.md)
for proxy requirements and older-client limitations.

## Data schema

Optional `days[date].sleep` holds one record per wake date: `{"minutes":440,"quality":4}`. Duration is a self-reported whole number of minutes from 0 to 1440, not calculated from wall times. Explicit zero means a sleepless night, not missing data. Quality is 1–5 or null, and must be null for zero minutes. Use the previous object for `expected` (null when creating), and null `value` to delete. Tab sync field `sleep` uses the same comparison. Sleep is included in JSON exports and snapshots, not the printable report.

Optional `medicationPlans` maps 32-character lowercase hexadecimal IDs to `{name,dose,time,weekdays,start,end}`. Times are local HH:MM; weekdays use Monday = 1 to Sunday = 7. Start and optional end (null if open) are inclusive YYYY-MM-DD. A schedule uses the current diary time zone, not a fixed UTC interval. Doses under `days[date].doses` use the plan ID for that date or a fresh independent ID for a separate entry. Each record contains `{name,dose,scheduled,time,timezone,status,effect,note}`. Name and dose are text up to 120 characters. Scheduled time is nullable; actual time is required for `taken` and null for `skipped`. The time zone is captured with the record. Effect is null or, only for taken doses, `none`, `partial`, `helped` or `unsure`. Notes are limited to 1,000 characters. These are personal observations, not clinical evaluations.

Use the previous plan or entry for `expected` (null on creation), null for the replacement plan or entry to delete. Changing a plan does not change logged records. Offline tab field `dose` compares the same single record. The API does not parse doses, convert units, recommend treatment or infer intake from migraine notes.

Optional `routines` maps independent 32-character lowercase hexadecimal IDs to `{name,time,weekdays,items}`. Use a 24-hour HH:MM time, distinct ISO weekdays (Monday = 1 through Sunday = 7) and 1–100 copied food items. Use null for `expected` when creating, the previous schedule when changing it, and null for `value` when deleting. Confirming an occurrence appends a meal snapshot with `routineId` to the selected date. Only the first such append for that ID while present on that date counts, including across devices. A manual meal or favorite is separate.

Optional `days[date].wellbeing` is one self-reported daily check-in: `{"energy":0,"fatigue":8,"exertion":null,"pem":"unsure"}`. All keys are required, with at least one non-null answer. Ratings are integers 0–10 (none to highest); `pem` is `"yes"`, `"no"`, `"unsure"` or null. Unknown is not zero or “no”. Send the previous object as `expected` (null on creation), and the replacement as `value` (null to delete). Offline field `wellbeing` compares the same whole check-in. Confirmed deletion has no undo. This does not change the separate daily symptom flags or nutrition targets.

Optional `days[date].attacks` maps independent 32-character lowercase hex keys to entries. Use the start date for all edits, even after midnight. An entry contains `start` (HH:MM), `end` (YYYY-MM-DDTHH:MM or null), `timezone` (IANA), `pain` (integer 0–10 or null), `aura` (boolean or null), and strings `triggers` and `medication` (up to 1,000 characters each). Times are local to the recorded zone; skipped minutes are invalid. Repeated clock minutes are not distinguished. End must be later in local clock order. The app does not infer elapsed duration. Use null for `expected` on creation and the previous entry otherwise. A null `entry` deletes it after UI confirmation; the meal and weight undo feature does not apply. Offline operations use field `attack` with the same `value` and `expected` and a separate operation ID. Conflicts affect only that attack.

Optional `myFoods` contains private saved foods with `foodId`, `name`, `brand`, `code`, `serving: {g}` and `per100` in the same units as logged items. IDs use `bls:`, `staple:`, `barcode:` or `custom:`. Recipes also store final weight and ingredient names and grams in `recipe: {yield, ingredients: [{name, g}]}`. These are snapshots, not live links to future food updates. My foods belongs to the shared diary, not individual login sessions. It is included in nutrition backups, not the partial diary JSON export.

Sync operations carry `{generation,id,date,field,value,expected}`. Use a fresh random 32-character lowercase hex ID. For `meal` (append) and `water` (signed ml delta, clamped at zero), send null for `expected`. For `waterTotal`, send a saved nonnegative numeric total as `expected` and a different whole number of ml (0–100000) as `value`. A changed or missing total returns 409. For `routinePlan`, send a new weekly meal schedule as `value` and `expected:{timezone}` from the original diary copy. A changed zone blocks creation. Legacy null `expected` skips this check. The operation ID doubles as the schedule ID; `date` identifies the source draft, not an occurrence. No intake is created. For `routineChange`, send `value:{key,timezone,plan}` and the private copy of the original routine as `expected`. Use `plan:{name,time,weekdays,keep}` with ascending unique zero-based portion indices and optional `add` (an array of copied food items appended after retained portions, 1–100 total), or null to remove the schedule. The date is the snapshot date. Retained items come from the server. For `medicationPlan`, use `value:{key,plan,timezone}` with the original plan as `expected` (null on creation), null `plan` for removal and the source plan’s start date or new start date as `date`. The active chronic profile, saved timezone and original schedule must match; no doses change. For `note`, `weight` and `symptoms`, send the previous field value or null if absent. The encrypted editor uses `dailySymptoms` for the same `symptoms` record with an additional live chronic-profile check and at least one nonblank answer when saving. To remove `dailySymptoms`, `note` or `weight`, send null `value` with the original field as `expected`. Legacy `symptoms` payloads are unchanged. HTTP 409 with `{error:"changed",current}` requires review; `schedule changed` indicates a plan conflict; `operation unavailable` indicates an invalidated generation or reused ID with different content. Retry an unconfirmed request unchanged. Accepted IDs and request digests are recorded in the local SQLite `sync_log` in the same transaction as the edit. An exact retry returns `{id,data}` with the current document without applying the operation twice. Receipts accumulate until restore or replacement by migration. Neither receipts nor the generation are included in API documents or snapshots.

From v235 **Analysis → Log weight** shows four goals that saving
can replace. Direct saves send `{generation,weightEdit:{date,expected,value,expectedTargets}}`
to `/api/data`. Tab logging sends `expectedTargets` at the top level
of a `weight` sync operation. Both compare `{kcal,protein,carbs,fat}`
under the diary lock before the first write. A mismatch returns 409
`targets changed` without saving or creating a receipt. Sync also returns
`currentTargets` for review. A receipt replay does not recalculate.
New tab entries include these values **unencrypted** in session storage.
Update app and server together. Older servers reject the extra field;
older entries and requests without it do not check for changed goals.

From v236 **Review offline entries** also sends `expectedTargets`
for new weight submissions, including removals. Check the goals from
the signed-in diary before confirming. They stay encrypted with the
attempted entry until resolved. If the goals changed, compare the diary
before discarding the local draft. Retry uncertain deliveries only with
the original comparison. Already attempted older requests keep their
original payload without this check. Resolve reviewed weight entries
before rolling back: v235 and earlier cannot unlock that pending copy.

From v225, encrypted review adds an optional top-level `copies` to
sync requests for new `routinePlan` and `medicationPlan` schedules only.
This nonnegative integer counts matching schedules in the loaded diary
at first confirmation, ignoring weekday order but not portion metadata.
The server checks it before insertion under the diary lock. HTTP 409
`schedule count changed` means no insertion or receipt. The count is part
of the receipt digest; retry with the **original** count, not a recount.
Legacy requests omit the check. Older servers reject the new field.

From v206, a sync receipt must be a direct HTTP 200 without an error
field, with the original operation ID and a diary with a days object.
An unexpected parsed success reply pauses the tab queue. Check the
diary before using **Retry**, which resumes the queue in order. In
encrypted review or an open plate, retry only the same entry. Starting
over with a new ID could duplicate a save.

In an encrypted copy, changing grams for a logged meal or recurring
schedule shows **Saved** and **New** portion amounts before you confirm.
The new amounts are a preview, not a saved draft or a diary update.

From shell v88, `routineChange` also accepts an optional `plan.resize`
map from retained original position strings to grams. For example,
`{"1":75.5}` changes the second original portion, even when the first
is unchecked. The same saved-reference rules as logged meals apply.
Schedule changes leave prior diary entries and pending confirmations
alone. Older servers reject this field.

For a checked replacement, use `POST /api/diary/sync` with
`field: "mealCorrection"`, the complete original meal in `expected` and
`value: {index, meal}` (zero-based integer and full replacement). Copy
metadata you want to keep. Fuel preserves the original `routineId` even
if omitted. A missing or changed original at that position returns 409
without recording a receipt. Object key order does not matter; preserve
JSON types, including integer versus floating-point representation.
An identical replacement at the same index is indistinguishable.
Retry an uncertain submission with the exact same operation and ID.
A receipt confirms earlier processing, not that the corrected meal still
exists. Inspect the returned diary. Never fall back to an unchecked update
on older servers.

The encrypted editor uses a narrower `mealCorrection` form with
`value: {index, name, time, keep}`. Opt into **Correct logged meals**
when saving a copy to include complete meal records, including notes
and metadata. Change the name or time, or uncheck extra portions.
`keep` lists distinct, ascending zero-based item positions. From shell
v79 optional `add` contains portions moved from same-day unsent meal
drafts, using the same food fields as recurring schedule additions.
Keep and add 1–100 portions in total; an empty `keep` replaces all items.
Old servers reject additions; never retry as a separate meal.
From shell v86, optional `resize` maps retained original index strings
to new gram amounts, e.g. `{"1":75.5}` for the second original portion.
Only unadjusted gram portions with matching saved per-100 g nutrients
can be resized. The server recalculates those amounts, not the serving
reference or metadata. Older servers reject this operation.
This form compares JSON numbers by value (1.0 equals 1, not true).
From v172, leaving the displayed name unchanged keeps the original,
including hidden line breaks. When the original would be trimmed or
exceeds the editor limit, the browser also sends `keepName: true`.
This requires an exact match with the stored name. Older servers
reject this field; do not remove it or re-enter the meal.
Review after login. The weekly schedule
and other days are unchanged.

With the same opt-in, **Draft removal of entire meal** removes a single
logged meal after separate signed-in approval. Sync uses `field: "mealRemoval"`,
`value: {index}` and the complete original as `expected`. The meal must still
match at that index and be unique on the date. This does not remove a
recurring schedule. There is no undo for synced removals.

For checked deletions and edits, JSON booleans are distinct from numbers,
even inside meal metadata or symptom answers. A valid but mismatched original
returns 409 without applying the change. Browser comparisons still accept
equivalent numbers such as `1` and `1.0`; exact full-meal replacement and
receipt digests retain their stricter representation checks.

From v217 the browser includes `copies` on meal deletions. This positive
integer counts all meals on that date equal to `expected`, including
the selected meal. A mismatch returns 409 without replacing an earlier
undo. Omitting it retains the older index and value check. Older servers
reject the new field; update both ends together. This is not a permanent
meal ID or a retry receipt.

From v232 Analysis includes `expectedTargets:{kcal,protein,carbs,fat}`
on weight deletions. A mismatch returns 409 `entry changed` without
deleting the reading or replacing an earlier undo. Older requests
without this field still work but do not protect newer goals. Update
the app and server together; older servers reject the new field.

The delete and undo endpoints return HTTP 409 for stale deletions or unavailable undo. Changes to that day's meal list block meal undo; changes to weights, profile or targets block weight undo. Other edits, such as hydration, survive. At most 32 sessions have pending undo records in server memory; old records may be evicted. Existing `/api/data` and `/api/meals` deletes do not create undo records.

Fuel stores runtime data in SQLite (`~/fuel-data/fuel.db` by default). `db.py` enables WAL mode and a 5-second `busy_timeout`; it stores metadata, the singleton profile, and date-keyed days separately while preserving the JSON-compatible API document below. Override the path with `FUEL_DB_FILE` or `--db`.

Never point `--db` or `FUEL_DB_FILE` at a backup to inspect it. Use
`--check-backup`, then restore to a separate, fresh database if needed.
Fuel refuses to serve a file with the snapshot marker, even if renamed.
Older versions could change it simply by opening the diary.

Before upgrading, check the [diary layout](SETUP.md#service-operation).
Fuel now refuses incomplete or customized SQLite layouts instead of
creating missing tables or silently omitting extra columns. This cannot
distinguish two valid diaries. Verify the intended file separately.
Fuel also refuses ambiguous local receipt keys. A receipt stored as
bytes instead of text can make a retry look like a new entry even
when SQLite reports no damage. Preserve the original files and pending
edits; do not delete the receipt table or resend under a new ID.

On a customized SQLite database, conflicting inserts could previously
drop records even after a successful save or restore. Fuel now rolls
back the write instead of letting table rules skip or replace rows.
Verify important dates against an independent copy; this cannot recover
records already lost.

JSON request bodies and legacy imports must have unique field names at every
level. Fuel rejects non-finite numbers and nonzero numeric literals that
would be stored as zero. Ordinary decimal values still use floating-point
precision. These checks do not repair previously saved data.

Existing `food-log.json` installations can be imported with `python3 migrate.py`. The migration atomically refreshes a private plaintext `food-log.json.bak` from the validated input, skips a populated database unless `--force` is supplied, and leaves the source JSON intact. See [SETUP.md](SETUP.md#migrate-from-json) for the safe migration procedure.

Stop Fuel before migration. Forced replacement requires explicit
`--data` and `--db` paths and saves a verified `before-migration-…`
snapshot of the existing diary, separate from the incoming JSON backup.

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
    "theme": "dark",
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

Day weights, water, targets and supplied nutrient numbers must be finite. Meal and favorite items must be objects. Invalid updates are rejected without committing partial changes.

### Target calculator

Profile and weight changes recalculate calories, protein, fat and carbs, preserving hydration, micronutrient and weight goals. The profile slider covers 0–3 kg/week; the buttons adjust by 0.1. Editing other fields preserves the exact saved rate.

Before saving a profile, check the four targets shown above the button.
Saving replaces them, even if you set them manually. If another tab
changes one while the form is open, Fuel stops the save. Copy your
edits before reloading. To keep custom goals after recalculation, set
them again in Settings.

Fuel calculates `BMR = 10 × weight_kg + 6.25 × height_cm − 5 × age + sex_adjustment`, where the adjustment is `+5` for male, `−161` for female, and `−100` for other. It then applies:

```text
daily_rate_kcal = weight_change_per_week × 7700 / 7
goal_adjustment = -daily_rate_kcal for lose, +daily_rate_kcal for gain, 0 for maintain
kcal_target = max(1200, round(BMR × activity + goal_adjustment))
```

`7700 kcal` approximates 1 kg of body-weight change. The previous fixed `−500` kcal/day loss and `+300` kcal/day gain adjustments are no longer used. `weight_change_per_week` defaults to `0.0`, is validated from `0.0` to `3.0` kg/week by the API, and is ignored when the goal is `maintain`.

Worked example: for a 26-year-old male at 180 cm and 80 kg, BMR is 1800 kcal and activity `1.55` gives TDEE 2790 kcal. Losing `0.5 kg/week` applies a 550 kcal/day deficit, producing a target of **2240 kcal/day**.

## Design constraints

- **Labeled data palette** — macro bars pair red, yellow and green with nutrient names and gram values. The calorie dial shows an explicit overage instead of relying on color alone. Both themes use local artwork and `static/workspace.css`.
- **Minimal stack** — Python 3.13 standard library only, one `nutrition-overlay.html` frontend, SQLite from the standard library, vendored browser libraries, and no build pipeline.
- **Restricted access** — shared-password API login, loopback-only backend, and HTTPS reverse proxy required for remote access; review additional access restrictions.
- **Accessible interaction** — touch-friendly responsive layouts and `prefers-reduced-motion` support.

## Updating the installed app

After an update, open Fuel online and run **Settings → Backup & export → Device check**.
Compare **Worker for this window** with **Waiting worker** if shown.
A lower waiting number can mean a rollback. Check that the switch is
intended and sync pending edits before closing Fuel. After reopening,
run the check again in both the browser and the installed app. These
numbers identify the app shell, not the server or your diary.

**Cached installation icons** checks the four icon files separately.
A missing icon does not mean your diary is lost. Check installation and
the displayed icon on the intended device; the cache check cannot do that.

**Local JPEG barcode test** tries a generated image, not your photos.
If the decoding API is available but the test fails, you can still type
barcode digits manually. A pass does not test the camera or AI recognition.

If cached assets are missing, save pending work, reopen online and run a
local food search without a store filter. Check again before going offline.
This can restore evicted public files, not a lost private copy.
If an update is waiting, sync pending tab edits and save any drafts first.
Close all Fuel tabs and installed app windows, then reopen. Reloading one tab
alone may keep the previous version. Never clear site data to force an update:
that can erase the encrypted offline copy.

## Checking photo portions

Each photo suggestion has a number. Check the selected product and
grams beside **Add to plate**. Suggestion numbers follow the analysis
result, while plate numbers follow the order you add portions.

After choosing a match, close the suggestion to check your food and
grams. **Not on plate** means that choice won't be included in **Log plate**.
Reopen it to compare the original estimate. **On plate** means the
portion is staged. Neither status checks for a separate diary entry.

If **Core** or **Austria** is unavailable, you can still choose from
the other foods, including **My foods**. Use **Retry food lists** to
load missing lists without sending the photo again or sharing your
search. Fuel keeps your selections, grams and staged portions. To see
new matches for a selected food, edit its search and choose again.

Before **Log plate**, check each numbered portion. The brand and
barcode appear when available. Two products with the same name and
calories can have different nutrients. **Remove** takes only that
portion off the draft plate; it does not delete a diary entry.

Logging an earlier meal? Select the day before choosing the photo.
After adding a portion, choose **Set meal time** and enter the time
you ate in the displayed diary zone. Otherwise **Log plate** uses
the current clock time, even on a past date. Fuel does not read the
meal time from your photo.

On the same preview, cancelling a second analysis, a failed request or
an empty result leaves your previous review intact. New suggestions
replace those edits. Portions already on the plate stay there.

An unreadable table and a failed analysis are different. If the model
reports an unclear column, Fuel discards the readings. If the readings
are malformed, Fuel reports that analysis is unavailable instead.

Check the **per 100 g** heading even when the serving column comes
first. A dash in that column is not zero. Check kcal separately from
kJ and salt in grams separately from sodium in milligrams. The
[fictional label examples](RELEASE.md#optional-synthetic-label-check)
show which readings should stay blank.

If you correct a displayed match in **My foods**, choose the match
again before adding it. The photo review keeps your gram amount.
For example, after changing 200 to 300 kcal per 100 g, a 75 g
portion should show 225 kcal. If you already added the portion,
remove it from the plate first. No new photo analysis is needed.

To use a package **without sending the photo**, choose the photo, then
**Enter label per 100 g**. Type the printed values, choose **Check portion**
and set the weight you ate. For example, 208 kcal per 100 g becomes
156 kcal for 75 g. **Enter portion totals** opens Manual instead: for
that same portion, enter 75 g and **156** kcal there, not 208.

**Manual → Add to diary** logs one food separately, not on the plate.
From v238 it keeps the photo and staged portions on the same diary
screen. Check the plate before logging it too, so you don't count a
food twice.

In label review, enter a food name of up to 200 characters. If it is
too long, shorten it yourself and check the product before continuing.
Your nutrient edits stay in the form.

If you edit a portion while **Add to diary** or a **My foods** change is
pending, the picker stays open. The earlier request doesn't include
the new edits. Adding again creates another diary entry, not a correction.

The label form uses **per 100 g** values. The portion picker uses
**the selected weight**. For example, 12 g protein per 100 g becomes
6 g for a 50 g portion. If you edit a macro, the picker checks the
portion weight and allows up to 2% for rounding in the combined protein,
carbs and fat. Check the original label even if these checks pass.

**Printed serving** is optional. If a package lists 32.5 g per serving,
enter 32.5 here and keep the nutrients per 100 g. In the picker, change
the portion to what you ate. When no serving is given, leave it blank:
the picker starts at 100 g without a **Use serving** shortcut. Saving to
**My foods** uses the portion you choose as your personal serving.

To find a reviewed label by barcode later, type the package’s 8 or 13
digits (including leading zeros) in **Barcode**. Check them against the
package: Fuel checks the last digit, not the product. Choose **Check
portion**, then **Save to My foods**. This saves the food, not a meal.
If the code is already saved, review the existing entry in **My foods**
or leave the barcode blank to save a separate food.

## Adjusting a recurring meal

Schedule names can contain up to 120 characters. If you turn a longer
meal draft into a schedule, shorten the schedule name and save again.
The draft stays intact until you confirm the replacement.

If two schedules look alike, expand them before logging. Check the
brand and barcode where available. In both Recurring meals and Favorites,
each portion shows calories, protein, carbs and fat for the saved amount,
including hand adjustments. A dash means unknown, not zero. The numbers
beside schedules identify rows in the current list only and can change
when you switch days.

In an encrypted offline copy, the logging and editing menus share
schedule numbers. These can differ from the signed-in list. Check the
selected portions before confirming, especially after updating the copy.

In **Diary → Recurring meals**, choose **+ New** or expand a meal and
select **Edit schedule & foods**. Select a diary meal or Favorite to copy
it. Where a gram field appears, adjust the portion for this schedule.
Check the updated total before saving. Changing a schedule never logs a
meal or changes the original portions in your diary or Favorites.

The name field is a single line. If you leave it unchanged, both the
signed-in and encrypted offline editors keep the saved schedule name,
including any line breaks that the field cannot display.

If **Log** asks you to reload, check the selected date and existing
meals first. Another device may already have logged this occurrence or
changed the schedule. Review the current portions before logging.

If you see **Different version in diary**, expand the schedule. Compare
**In diary** with **Current schedule**. For example, if you logged 75 g
and later changed breakfast to 150 g, the diary still counts 75 g.
The summaries omit notes and some food details, so they can look alike
even when the records differ. Don't log the meal a second time.

## Daily notes

Daily notes accept up to 20,000 Unicode characters (code points).
If a note is too long, Fuel keeps the text in the editor without
saving or queuing it. Shorten it before reloading or leaving. In the
encrypted editor, save the corrected draft before the copy locks.
An earlier saved note or draft stays unchanged.

If an older tab queued a note over the limit, Fuel pauses when it
reaches that note. Copy needed text privately and check the diary.
**Discard these note edits** removes all queued note changes for the
displayed date, including later corrections or a clear. Other entries
stay pending. Review them before **Send all**, then re-enter a shorter
note if needed. This is separate from encrypted drafts.

## Editing an attack after a time zone change

Use the local date and time in the recorded zone. During a clock
change, a skipped minute is unavailable and a repeated minute cannot
distinguish the two occurrences. Fuel does not move your entry to
another minute.

Fuel keeps the original zone. If the browser does not recognize it,
you can still correct peak pain, aura and notes. Start and end are
read-only. Use a browser that supports the recorded zone to change
times or end an ongoing attack.

## Editing an encrypted draft

Check the **Entry** number under **Pending** before sending or discarding
a draft. Even identical glasses of water have different numbers. Numbers
can change when the list changes. Discarding an entry locally cannot
undo a delivery.

If the offline copy changed in another tab, leave Settings and return
to **Private offline startup → Review offline entries** before replacing
or deleting it. If deletion is not confirmed, check browser storage.
**Do not clear site data**: that can erase unsent drafts.

Manual meal names can contain up to 200 characters. If a name is too
long, shorten it and save again. Your previous draft stays unchanged.
Correct it before leaving the tab: locking discards unsaved edits.

When combining portions or renaming a logged meal, use up to 120
characters for the meal title. If you only change the time or portions,
leave the existing title untouched to keep it, even if it is longer.

If your browser cannot use the diary time zone, choose the date
explicitly after signing in. **Date** replaces **Today** in Diary and
Analysis. Check that date before logging. A new encrypted copy asks
you to confirm the end date of its 30-day window.

If the browser cannot use your saved time zone, Fuel shows your offline
copy and pending entries read-only. Sign in on the same browser to review
the entries. Don't clear site data or enter them again.

Choose **Edit** beside a pending entry. Check the original date and
entry type above the form. **Update encrypted draft** replaces that
draft, not the online diary. To add something else, choose **Cancel
edit** first. This keeps the saved draft but drops unsaved form changes.

## Reviewing an offline retry

If the browser reports offline but you can reach Fuel on your local
network, choose **Send all** to try sending this tab's queued edits.
Keep the tab open. While the browser still reports offline, new edits
made during the send wait for another **Send all** or reconnection.

From v165, if health tracking is disabled during signed-in review of
an encrypted copy, Fuel pauses health sends when it learns of the
change. Other drafts can still be sent. Check the diary and profile
before retrying the same entry; do not enter it twice.

For **Offline logging** in a tab, **First edit processed** means the
server confirmed that edit but returned a different or missing record.
Check the queued changes against the server value. **Discard these
local edits** removes the listed edits for that record only, not the
server entry. Review the remaining queue before choosing **Send all**.

For migraine attacks, **Possible triggers** and **Medication and time**
each allow 1,000 characters. If an entry is too long, Fuel keeps it in
the form for correction. Shorten it and save again before leaving.

Medication names and doses each allow 120 characters, and a dose note
allows 1,000. In both signed-in and encrypted editors, shorten an overlong
entry and check the full name, dose and unit before saving again. Earlier
versions may have cut off pasted text. Check existing entries against
your own records; Fuel cannot restore missing text.

For encrypted meal corrections, **Correction processed** means the server
confirmed the correction, but the full meal no longer matches at the
reviewed position. Even a changed note can cause this warning. Check the
diary before discarding the local copy. Do not send the correction again.

If a dose, attack or daily record changed or disappeared after an
encrypted edit was processed, Fuel keeps the original draft for review.
Check the diary before discarding it. A receipt confirms processing,
not that the entry is still there or that a medication was taken.

## Daily pain and symptoms

With chronic illness enabled, the diary keeps a separate pending pain
value for each date while you move between days. Toggling a symptom
saves it together with that date's latest pain value. Wait for the save
or tab queue confirmation before reloading or signing out. Pending slider
changes are in memory only. Daily pain is separate from migraine peak pain.

If **Symptoms changed** appears, your draft has not replaced the newer
answers. Review your edits before reloading: reloading clears the draft.
Check the saved answers and enter only the changes you still want.
Earlier overwritten answers are not restored automatically.

## Android Health Connect

[Fuel Bridge](android/README.md) is an optional, experimental Android 14+ companion.
Transfer one completed day of weight, steps and staged sleep via a local file.
Bridge rechecks selected permissions, date and device time zone before saving.
Bridge skips sleep sessions with overlapping or out-of-session stages.
Bridge 0.5 omits invalid or conflicting latest weights without substituting
older readings. Invalid step totals no longer block other measurements.
The preview distinguishes omitted steps from a recorded zero.
If Bridge 0.6 reports **Save unconfirmed**, a plaintext file may remain.
Delete that export instead of importing it.
Bridge 0.7 shows the phone's start and end times with UTC offsets.
Check them before exporting. A sleep session counts by its wake time.
The file does not include these boundaries or convert between zones.
Bridge 0.8 also shows how many sleep records were usable or skipped.
Only the longest usable sleep duration goes into the file. Multiple
records can describe the same night; their durations are never added.
After a successful export, Bridge 0.9 repeats the date, zone and both
day boundaries without the measurements. Check them against the day
you intend to import. **Saved** does not mean **Imported**.
Bridge 0.10 shows the latest weight record's time and UTC offset before
export, including when that reading is invalid or conflicting. The time
is for review on the phone only. No timestamp is added to the file.
Bridge 0.11 shows **Session end** for the sleep minutes in the preview.
If the longest records tie in whole minutes but end at different times,
Bridge tells you instead of choosing one time. Check the records on your
phone. Only the duration transfers, never the end time.

Use **Settings → Backup & export → Android · Health Connect** to review and select
entries. If a measurement is already in the loaded diary, Fuel shows
whether the value matches and keeps the entry locked. For example, if
the file says 7 h 01 min and the diary says 7 h 00 min, both durations
are shown. You can still import missing steps without changing sleep.

**Before selecting weight**, check the four nutrition targets shown
beside it. With a profile, importing even an older weight recalculates
calories, protein, carbs and fat from the most recent day's weight.
This can replace manual goals. Leave weight unchecked to keep them.
If any of those targets change during review, Fuel stops the whole
selection that includes weight. Reload and review before trying again.

**Check server day** is optional. It sends the file's date to your
Fuel server, not the file or measurements. Compare the start and
exclusive end, including UTC offsets, with the Bridge preview or
**Saved** message. Fuel checks the browser clock at each boundary and
the date just before it. No warning does not verify the phone. If unsure, stop before
**Import selected**. Fuel never shifts the file to another day.

If Fuel says **No measurements sent this time**, it detected a change
before uploading the selection. Reload, check the date and reopen the
file. Select only missing values. Changes not yet loaded in this tab
can still reach the server for review.

**Import not confirmed** means Fuel could not verify the reply. The
server may have saved the measurements. Reload the diary and check the
date before trying again. Reopen the file and select only missing values.

Only the latest file selection can update the review. Fuel
rejects repeated file fields and requires whole decimal counts
for steps and sleep minutes. No automatic transfer or writes to Android. The file is unencrypted;
delete it after use. This requires a separate Android build and device validation.

From shell v90 the browser sends `{date,values,timezone,generation}` to
`POST /api/diary/connect` after checking the diary generation with a
start-only sync request. Step removals also include `generation`.
The server rejects a changed generation with 409 before writing.
Earlier clients omit this check. From shell v80 the browser sends the
reviewed time zone for imports to
`POST /api/diary/connect`. The server compares the reviewed diary time zone
with the current setting under the write lock. A mismatch returns 409
without importing any measurement. Legacy `{date,values}` imports skip
this check. The file does not identify the phone zone; dates are not
converted. The `values` object accepts one or more of numeric
`weight` (kg, >0 through 1000), integer `steps` (0–1000000) and `sleep`
(1–1440 minutes and null quality, chronic profile only). Any existing selected
field rejects the entire import with 409. Alternatively send `{date,removeSteps}`
with the current count to remove only steps. Both return `{data}`.

From shell v230, weight imports also send
`expectedTargets:{kcal,protein,carbs,fat}` alongside `values`.
A mismatch returns 409 `targets changed` without importing any field.
Requests without weight must omit this comparison. Older weight imports
without it remain unchecked for goal changes. Upgrade both ends together.

From shell v110, the weight log and nutrition profile accept fractional
kilograms without a 0.1 kg increment. An imported 71.25 kg can be used
unchanged for recalculation or logged again without rounding to 71.3.
The profile form still takes 1–500 kg and the signed-in weight log starts
at 1 kg; these are narrower than the import range. Check individual
history entries or chart point labels for the recorded value. Summary
figures such as the latest weight and change still round to tenths.

In **Analysis → Steps → Recorded days**, choose **View day** to check an
import. The 30-day window ends on the selected date. The average includes
recorded zeros but skips missing days. A dash means no count for the selected
date. If the window has no counts, the panel stays hidden. You can also
hide it via Tracking modules. Steps persist in daily
JSON and backups without changing activity level or calorie targets. Imported
weight uses normal target recalculation.

Finish edits in all tabs before signing out. Fuel also asks other open
tabs to clear their signed-in view, but local notification is best effort.
Other tabs retain stored pending edits for review after signing back in.
If Fuel cannot discard edits in the tab where you sign out, they may
remain **unencrypted**. Keep the device private. Sign back in to the
same tab and review the queue. Do not clear site data: that can erase
the separate encrypted offline copy and its unsent entries.

**JSON exports are sensitive.** Save only on a private device. Signing
out clears temporary export links in that tab, not files already saved.
Use verified SQLite snapshots for restoration, not the browser export.
Fuel refuses to load a diary with ambiguous JSON, duplicate or non-text
day and metadata keys, conflicting metadata, unexpected profile rows,
or a malformed profile, settings or targets container. This prevents
an unrelated edit or a new snapshot from silently dropping those rows.
Preserve the original files and follow the [recovery guidance](SETUP.md#nutrition-snapshots).

## Incomplete portions

When a logged portion lacks calories, Fuel withholds the plate, meal and
diary calorie totals and the remaining calorie estimate. A missing macro
does not hide other complete values. Analysis counts each nutrient separately.
The 7-day chart and 7/30-day averages end on the selected date. The weekly
summary uses up to seven logged food days through that date, not necessarily
consecutive days. Missing values create gaps, not zeros or missed goals.

In **Protein & micronutrients**, a partial amount is the sum of reported
portions, not the daily total. For example, “Partial · 1/2” means one of
two portions has a value. Only complete amounts get a target bar. A dash
means no usable amount; a reported zero is still a value.

## Reported medication effects

Changing **Taken** to **Skipped** removes the actual time and reported
effect. From v244, check the previous time, zone and effect before you
confirm. Cancel to keep editing. Switch back to **Taken** to see those
fields again. Recording a new skipped entry needs no extra confirmation.

If the browser cannot use an entry's original time zone, you can still
edit its notes and update the reported effect for a taken dose. To
change the status or intake time, use a browser that recognizes the
recorded zone.

With chronic illness and Medication enabled, open **Analysis → Medication
→ Reported effects by dose**. The 30 days ending on the selected date
include scheduled and as-needed entries marked taken. Each exact name and
dose has its own counts: helped, some relief, no relief, unsure and effect
not recorded. A skipped dose is not an outcome. These are counts of diary
entries, not days, treatment comparisons or evidence of effectiveness.

An effect-only edit keeps the saved name and dose, including any leading
or trailing spaces. Records that differ only by spacing can belong to
different groups even when they look alike. Diary and Analysis show a
spacing hint for leading, trailing or repeated spaces. For example,
**Name · Spaces: 2 after word 1** describes the saved spelling, not
the number of doses. In the encrypted offline editor, check the hint
below the selector if the option is cut off. It describes the original
selection, not changes you type into the form.

Open **Entries counted** under a dose to check the dates, times and
reported effects behind its totals. For example, two taken doses on
the same day appear separately. If several records share a date, match
the date and **Entry** number to **Review history** to edit one. Skipped
records have a place in the history but are not counted as effects.
**Schedule** numbers on Diary prompts refer to the separate **Schedules**
list. These numbers can change. They are list positions, not dose counts
or instructions.

In Diary → Medication, **Record differs from schedule** compares a
scheduled entry with its linked schedule if that schedule still applies
on the selected date. Expand to see only differences in name, dose,
planned time or time zone. If the two values look identical, check the
spacing hints below the recorded and current values. They describe the
text, not a change in quantity. The comparison uses the loaded diary, not
unsent encrypted schedule drafts. An actual intake later than planned
does not by itself count as a difference. A difference does not tell
you which was edited or what to take. Fuel keeps the original entry
and does not prompt again for that schedule on that date.

History, offline dose reviews and opt-in dose reports use the time zone
saved with each record, even if the diary zone has changed. For skipped
doses a displayed time is the planned time only, never an intake time.

## Diary patterns

With chronic illness enabled, open **Analysis → Energy & PEM → Compare food & water with symptoms**. Pick water, calories, protein, carbs or fat and compare with fatigue, energy, daily pain, migraine peak pain or PEM. Alternatively use **Analysis → Sleep → Compare sleep**. Sleep duration or quality can be the first measure (e.g. compare with fatigue or migraine) or the second (e.g. compare with the preceding day’s calories or macros). Inspect the paired dates and values. This uses the loaded diary in the browser, after pending edits sync. No external service, new stored data or report inclusion.

**Sleep & fatigue** starts with **Fatigue (0–10)** from Energy & PEM.
If you logged fatigue under Migraine symptoms instead, change **Compare
with** to **Fatigue (Yes/No)**. Only recorded answers count. A missing
answer is not a No, and a rating of zero is not a Yes/No answer.
Neither comparison uses the separate Tiredness button.

In **Analysis → Sleep → Unrated nights**, you can add a remembered
quality rating to a recorded night, including a Health Connect import.
The list excludes missing nights and recorded zero sleep.

Choose **Sleep quality (1–5)** on either side to use your wake-date rating
(1 poor, 5 excellent). The quick comparisons start with duration. Change the
sleep selector to quality to keep the other measure and date offset.
Unrated nights, including imported sleep without a rating, do not count
toward quality comparisons. They still count for duration. Compare only
one sleep measure at a time.

Open **Why dates were excluded** to see which measurements were missing
or unusable, even when there are too few pairs for a score. For example,
**Prior food & sleep** can exclude a night because the previous day's
calories were incomplete. An arrow shows the first date and then the
second.

For migraine, the list distinguishes a day with no logged attack starts
from one with starts but no peak pain ratings. Neither means you were
attack-free. **Inspect matched days** shows the highest recorded peak
and how many attacks starting that day had a rating. For example, if
one of two attacks was rated 0 and the other was unrated, the comparison
uses 0 and shows **Attacks with a peak rating: 1 of 2**.

Recorded zero minutes count for sleep duration, but there is no sleep
to rate. The list distinguishes this from an unrated night. It also
distinguishes a recorded 0 ml of water from a missing water entry;
neither counts toward a water comparison.

At the start of the supported calendar, only pairs with both dates
on or after `0001-01-01` count toward the comparison window. The
matched-day count uses that shorter window, not dates in year zero.

- The selected date ends a 30- or 90-day window of **second-measure dates**. Compare the first measure on each such date or the preceding calendar date (which can fall just before the window). Gaps are never bridged. Sleep uses the wake date; these calendar dates do not prove which event occurred first.
- For food, every logged meal must contain items and each item must have a nonnegative numeric value for the selected nutrient. This cannot detect omitted meals or distinguish recorded zeros from default zeros. Water requires a positive numeric log. Ratings of zero count. PEM uses explicit yes/no only. Migraine uses the highest recorded peak among attacks starting on that date, not occurrence risk. No entry does not mean no attack.
- Spearman’s rank correlation uses average ranks for ties, with Yes ranked above No for PEM and Fatigue (Yes/No). Scores require 14 matched days, variation on both sides and, for these two outcomes, at least five of each response. These display rules do **not** establish statistical significance. Repeated observations, incomplete logging, symptoms affecting intake and trying many comparisons can produce misleading patterns. A score does not establish a trigger or guide treatment.

An operator can separately enable `compare_patterns` for a trusted local MCP client. It uses saved server records, not pending browser edits, and returns a matched count and score or reason, not the underlying pairs. It requires both source permissions as well as `analysis:read`; those permissions also allow individual diary reads. See [local MCP setup](SETUP.md#local-mcp).

For comparisons only, Fuel rounds each daily food or water total to
**ten significant digits** before ranking it. This reduces false differences
from adding decimal portions (for example 0.1 g + 0.2 g versus 0.3 g).
It also treats differences below that precision as ties when the rounded
totals match. Inspect matched days shows those intake values. Stored
measurements, sleep, health ratings and diary totals are unchanged.

## Extending the tracker

`static/trackers.js` registers bundled UI modules by stable ID and localized label. A module provides render functions for the `diary`, `analysis` or `logger` slots and a `mount(host,date)` hook to bind controls after rendering. Use the supplied date for delayed edits. Logger DOM can survive a refresh, so binding must be idempotent. Set `chronic:true` for profile-only tools. Register new scripts in the HTML and service worker, and test both languages and the disabled state.

These are built-in modules, not downloadable plugins. The shared diary and API stay authoritative. Visibility preferences (`fuel.hide.<id>` in browser storage) are not permissions: hiding a panel does not delete records, disable API endpoints or redact summaries, reports and exports. Blocked storage defaults to enabled for otherwise eligible modules.

See [Release gates](RELEASE.md) for staging, physical phone checks and rollback preparation.

## Tests

```bash
python3 -B -m unittest discover -v -p 'test_*.py'
```

Optional frontend regression tests: `node --test test_frontend.js` (Node 22+ built-ins, no install or build step). These use a simulated DOM, network, timers and service worker, not a browser. Node is not required to run Fuel.

With Python and Node available, run `python3 -B check_sleep.py -v` to check browser and MCP sleep comparisons against independently calculated synthetic results. This separate check is included in the Nix regression suite.

For isolated release commands and the Nix check that reruns both suites
against the packaged files, see [Review and build](RELEASE.md#1-review-and-build).

## License

[MIT](LICENSE) © 2026 Mario L (software). Food data have [separate attribution and licenses](static/food-sources.txt), including BLS 4.0 (Max Rubner-Institut, 2025, CC BY 4.0), converted via Martin F.'s waistline-bls and adapted for Fuel. Open Food Facts products are separate (ODbL).
