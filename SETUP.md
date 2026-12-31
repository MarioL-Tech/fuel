# Fuel — Setup Guide

Fuel uses Python 3.13+ and its standard library; there are no pip packages, external database server, or frontend build step. The current authentication implementation requires Linux facilities including `/proc/self/fd`.

## Weekly schedules and diary time

From v220, if you save a time zone while viewing today's records and
stay in Settings until the save is confirmed, the selected day follows
**Today** in the new zone. A different selected date stays selected.
If you leave Settings while saving, the displayed date stays selected,
even if it's now tomorrow in the new zone. Check the date before logging.
Choose **Today** to switch to the new local day.

Leaving Settings does not cancel the save. If Fuel cannot confirm the
reply, copy unsaved edits, reload and check the zone and date before
logging. A missing reply doesn't mean the server kept the old zone.

From v177, browser checks for migraine times, taken doses and custom
plate times keep four-digit years and check the start of the minute,
including historical offsets with seconds. Both local and UTC dates
must fit years 0001–9999. A repeated minute is accepted without storing
which occurrence it was. Browser and server zone rules can still differ.

From shell v159 an unavailable diary clock no longer makes the device
date count as Today. At startup choose a calendar date before continuing.
Use **Date** in Diary or Analysis to choose again. The streak shows a
dash. Verify the selected day before saving; the browser cannot check
whether it is in the future. If possible use a browser that supports
the configured zone. Changing the diary zone affects schedules.

Without a usable diary clock, saving an encrypted copy asks you to
confirm the selected date as the end of its 30 days. Declining preserves
the old copy. Refresh after a signed-in send keeps the existing end
date if the returned zone is unavailable; a synced record outside that
window can be in the diary but not the copy. Existing snapshots are not
repaired. Check the displayed dates before relying on them.

From shell v158 manual food entries, the food picker and Favorites
require a usable diary clock before sending or queuing a meal. If the
zone is unavailable, no meal is logged. Check the configured zone and
browser support, then reload and verify the selected date before trying
again. Copy unsaved input before reloading. The check uses the loaded
settings, not a fresh server lookup. It does not verify matching
time zone rules or change scheduled meal times.

From shell v83 the signed-in medication and recurring meal editors show
the diary time zone used when opening the form. Creating, editing or
removing a schedule checks that zone and the original schedule before
saving. If another session changes the zone, reload and review the local
time before making a fresh change. Older tabs omit the zone check and
older servers reject the new field. Do not retry without it.

This check does not pin schedules to a zone: their clock times continue
to follow the diary setting. After changing that setting, review your
schedules. Editing a schedule never changes past logs.

From v219, creating a recurring meal or medication schedule in the
signed-in editor asks for confirmation if the same schedule is already
loaded. Cancel to keep editing. A second copy can show another Log or
Record prompt. It does not mean you ate another meal or took a dose.

Fuel checks the number of matches again on the server before adding the
schedule. If it changed, copy any edits, reload and check your schedules.
Closing the editor doesn't cancel a save. After an uncertain reply,
check before trying again, even if you don't see a duplicate warning.
Different dates, spacing, doses or portion details can make a schedule
distinct. The check is not a receipt: changes can restore the same
count. It doesn't apply to edits. From v225, the signed-in review of
new encrypted schedule drafts also checks for matches (see below).
Update the app and server together; don't retry without the count.

From v151, the signed-in recurring meal list checks the displayed schedule
and diary zone against this tab's loaded data before opening an existing
schedule or logging it. Log checks after earlier writes finish and also
stops if that occurrence is already loaded. Reload and review the date,
portions and recorded meals before trying again.

From v168, direct **Log** also checks the schedule and diary zone on
the server at save time. A changed or removed schedule, an unscheduled
day or a competing log stops the save. Opening the editor does not fetch
changes. With tab offline logging enabled, even while connected, Log
instead queues the displayed meal. Queued and encrypted confirmations
keep their original portions; the first occurrence wins while present.
Older clients using ordinary appends lack the direct schedule check.

From v176 the signed-in list numbers recurring meal schedules and
associates Log and Edit with the current row heading. Expand to verify
each saved portion, including brand and barcode when available. The
editor repeats those details beside gram controls. Positions are not
stored; logging and editing still use the original schedule ID.

From v239, expand a signed-in schedule or Favorite to check each portion's
calories, protein, carbs and fat. These are portion totals, not per-100 g
values. A dash means unknown. The schedule editor updates the amounts
as you adjust grams and shows the original portion when unchecked.
**Different version in diary** compares the recorded and scheduled totals
for each portion. The display rounds to at most ten significant digits
and omits notes and other details, so matching text does not prove that
the records are identical. Logging still copies the saved amounts.

From v181 the encrypted copy numbers saved schedules before filtering
by weekday or sorting by time. Both menus use those numbers, so gaps
are normal. New schedule drafts follow the saved schedules. Numbers
are local to the current copy, not identifiers for later use. Offline
gram fields show the saved product name, brand and barcode when present.

From v171, editing a recurring schedule without changing its displayed
name preserves the original name, including outer spaces and line
breaks. New or renamed schedules still trim outer whitespace. When
creating or editing a recurring meal, the server limit is 120 Unicode
code points. From v186, the signed-in editor, encrypted schedule editor
and **Make a weekly schedule instead** keep overlong input for correction
rather than cutting it off. A manual meal draft can have a longer name.
Shorten the proposed schedule name, then save and review the replacement.
The original portions keep their names. Existing drafts and previously
saved changes are not rewritten.

From shell v96 the signed-in recurring meal form also lets you adjust
individual portions in grams when creating or editing a schedule.
Use 0.1–100,000 g in steps of 0.1 g. The editor uses the saved numeric
per-100 g reference, never a new catalog lookup. Only portions with a
gram quantity and reproducible nutrient values qualify. Hand overrides,
missing references or inconsistent amounts stay fixed. Unchecking a
meal excludes its portions from the schedule. Missing calories keep
the total incomplete. If another session changes the schedule, reload
and check the new portions before editing again.

## Editing an ongoing migraine attack

From shell v195, both the signed-in and encrypted editors retain
overlong trigger and medication notes for correction. Save checks
each note separately against 1,000 Unicode code points. Shorten the
indicated note and save again. A rejected edit is not queued or saved
in the encrypted copy. Earlier versions may have clipped long text;
check those records against your original notes.

From shell v130, setting an end time or updating peak pain leaves the
original trigger and medication notes intact. In the encrypted editor,
reopening a pending draft uses its latest notes, while sync still checks
the original diary record. New or deliberately changed notes still have
outer whitespace trimmed. Check older drafts before sending; this change
cannot recover formatting already lost.

## Review medication effects

From shell v244, saving **Skipped** over **Taken** asks before removing
the actual time and any reported effect. Check the original date, local
time, zone and effect. Cancel leaves the editor open with your changes.
Switch back to **Taken** to see the time and effect fields. This also
applies when editing a saved encrypted draft. Saving locally does not
change the server diary.

If the server entry was marked **Taken**, check the warning in the
encrypted draft's first **Send once** confirmation or when choosing
**Use mine** after a tab conflict. A retry of a frozen draft uses the
same operation; check the diary before retrying. These are review
prompts, not an undo history. They cannot recover earlier edits.

From shell v155, when the recorded zone is unavailable, the signed-in
and encrypted editors keep the displayed status and intake time fixed.
An effect edit preserves the original time and zone. Skipped entries
still have neither an intake time nor an effect. Use a browser that
supports the recorded zone to correct those times or change status.
This does not enable editing a read-only copy or resolve differences
between browser and server clock rules.

From shell v109, signed-in and encrypted dose and schedule forms check
the medication name and dose for unsupported characters before saving.
For example, copied text may contain a nonbreaking space (U+00A0 or
U+202F). Retype the selected character using an ordinary space if one
belongs there. Recheck the exact name, dose and unit before saving.
This does not validate dosage. Browser and server Unicode versions can
differ for newly introduced characters; the server still validates saves.

Existing drafts are not rewritten. Edit an unsent dose offline, or
discard and recreate an unsent plan. If delivery was attempted, check
the diary and pending entries before discarding anything or logging
again. Retrying sends the same text.

From v194, signed-in and encrypted medication forms retain long input
for correction instead of cutting it off. Saving checks 120 Unicode
code points each for the name and dose including units, and 1,000 for
the dose note. Shorten the indicated field, check the exact text and
save again before leaving the editor. Invalid edits are not queued or
encrypted. This does not restore text clipped by earlier editors.

From shell v129, changing only a reported effect or a schedule time keeps
the untouched medication name and dose exactly as saved, including outer
spaces from older imports. This also applies to encrypted edits and to
recording a dose from a schedule. Untouched dose notes keep their original
line endings. New or edited text still has outer whitespace trimmed.
Check older drafts before sending: this does not restore text already
changed by earlier editors.

From shell v166, medication prompts, schedule buttons, recorded rows
and effect groups identify leading, trailing and repeated spaces in
the saved name and dose. Word numbers count non-space runs from one.
These hints do not change entries, reports or group membership.
Identical labels can still refer to different records.

From shell v228, signed-in Medication lists distinguish look-alike rows:

- With multiple schedules, a **Record** prompt shows the position in
  **Schedules**, including plans for other dates. For example, the only
  prompt today could be **Schedule 4**.
- With multiple records on a date, **Entry** numbers match that date in
  Diary, **Review history** and **Entries counted**. The first two lists
  include skipped entries. An effect group may therefore have gaps.
  Numbers start over on each date.

The editor repeats the position from the list you opened. Positions are
not permanent IDs or the order of intake. They can change after edits
or reloads. Check the date and details, including any notes, before
saving or deleting. No notes are added to the lists.

From shell v189, expand **Record differs from schedule** to check
spacing separately for the recorded and current name or dose. Only
fields that differ are shown. No records are rewritten.

From shell v167, the encrypted editor includes the same hints in the
schedule, saved dose and planned dose choices. Check the selected
hint below the control before editing or drafting a removal. Changing
the selection replaces the form fields. The hint describes the selected
text, not your edits. No copy refresh or draft conversion is required.

From shell v81, **Analysis → Medication → Reported effects by dose**
uses the loaded diary. Sync pending work and reload to include changes
from other devices. The section appears only with taken entries in the
30-day window. Differences in names, capitalization or dose units create
separate groups. Editing a schedule does not relabel past entries. Use
**Review history** to check individual records. This summary excludes
notes and does not change the report or assistant permissions.

From shell v123, expand **Entries counted** under an exact name and dose
to see which taken records contributed. Each row shows the recorded date,
actual local time and time zone, planned time or as-needed status, and
reported effect (including missing answers). Dates and clock times are
not converted to the current zone. The list is read-only and uses the
same loaded records as the totals, not a new server request.

## Opening health entries after a background save

From shell v160, if a background save refreshes the diary while the
old buttons are still visible, Fuel checks the displayed sleep record,
Energy & PEM check-in or migraine attack before opening the editor.
This includes empty slots and changes to notes not shown on the card.
New attacks check the loaded diary zone; existing attacks keep their
recorded zone. If Fuel reports a change, review unsaved input and tab
edits before reloading. Check the wake date or attack start date again.
Opening the editor does not fetch the latest server state. Changes made
elsewhere can still cause a conflict when saving.

## Reviewing unrated nights

From shell v148, **Analysis → Sleep → Unrated nights** lists wake dates
with recorded sleep but no quality rating in the selected 30 days.
The rating count excludes missing entries and zero sleep; the duration
average still includes recorded zero. Health Connect supplies minutes
only. Rate a night only if you remember it. The rating form keeps the
displayed minutes and saves the whole sleep entry with the usual check
against the original. If tab logging shows a conflict, **Use mine**
applies the whole record, including duration, or deletes it for a queued
removal. From shell v247, check the wake date, server entry and first
queued edit before confirming. Zero minutes is not a missing entry.
Cancelling leaves the queue paused. Confirming rechecks the server
entry and continues the queue in order, including any later edits.
To keep newer minutes, choose **Keep server**, review all the local
sleep changes for that date before discarding them and rate separately.
Use **Wake dates** to correct or clear an existing rating.

## Checking gaps in diary comparisons

From shell v126, **Analysis → Sleep → Compare sleep** and the comparisons
under **Energy & PEM** can show **Why dates were excluded**. Each excluded
date in the selected window appears once, with both reasons if neither
measure was usable. With previous-day comparisons the first date is the
day before the outcome, even at the start of the window. Zero recorded
sleep counts for duration but has no quality rating. A missing sleep
entry and an unrated entry are different. From shell v190, the list
identifies zero minutes separately from both. A recorded zero for
water also has its own explanation, distinct from a missing entry.

From shell v208, migraine comparisons distinguish missing attack starts
from starts without peak pain ratings. **Inspect matched days** shows
the number rated out of all logged starts on the second date. An
overnight attack counts only on its start date. A rating of zero counts;
an unrated attack does not contribute to the maximum.

From shell v227, choose **Fatigue (Yes/No)** to use the daily answer
under **Migraine symptoms**. Check **Inspect matched days** for each
answer and **Why dates were excluded** for gaps. The Yes and No counts
cover only dates with a usable first measure. A score needs at least
14 matches, at least five of each answer and variation in the first
measure. **Sleep & fatigue** still selects the separate **Fatigue (0–10)**
rating under **Energy & PEM**.

The list uses the loaded diary. It does not change scoring, contact the
server, add dates to MCP results or change printable reports. If all dates
match, there is no list. A score can still be withheld, for example when
all values are equal.

## Daily pain

From shell v113, each daily symptom button in Diary shows **Yes**,
**No** or **Not recorded**. No is an explicit negative answer; an
unanswered question is not evidence that the symptom was absent.
The first tap on an unanswered symptom sets Yes. Later taps switch
between Yes and No. These labels reflect local edits immediately;
check the save status separately. The printable report lists only
symptoms marked Yes by default. From shell v128, select **Include
symptoms marked No** to show both answers with explicit labels, even on
days with only negative answers. Unanswered symptoms are still omitted.
This option resets when you reopen the report and is independent of
sleep and medication. The daily fatigue flag is separate from the
fatigue rating. You can compare either with sleep, never a mix of both.

From web shell v91, daily pain changes wait 350 ms after the last
adjustment **on that date**. Changing dates does not cancel the save.
Until saved or queued, changes exist only in this page, not in the
encrypted copy. Check the day's save status before leaving or printing.

From shell v98, opening a health report or comparison starts any pending
pain saves immediately and waits for them. If a save failed, check the
date shown in the notice. In Diary, verify the rating and adjust it to
save again. Opening the preview does not retry failed saves. Sync any
queued entries before reviewing.

## Optional Android transfer

Bridge 0.7 displays the start and exclusive end of the phone's day,
including UTC offsets, before saving. For sleep this window applies to
the wake time. Time zone databases can disagree even with the same zone
name. Check both boundaries against the intended day before transfer.
The file still carries only the date and selected measurements; Fuel
cannot check the phone's offsets from it.

After **Saved**, Bridge 0.9 repeats that phone-day window, not the
measurements, in the temporary result. Check it before reading again.
It is not a file identifier, proof of import or a check against the
server's time zone rules. If the day is uncertain, do not import.

Bridge 0.10 adds **Latest weight record** to the preview when a weight
record falls inside the selected day. It uses the phone's zone for that
day and the UTC offset at the reading, not the offset at midnight.
If the latest record is invalid or multiple readings at that instant
disagree, check the displayed time in Health Connect. Bridge omits weight
instead of substituting an earlier reading. Neither the file nor the
save message includes the weight timestamp.

Web shell v178 adds optional **Check server day**. Selecting a file
still reads it locally. On request the browser verifies the loaded
diary with a start-only sync, then sends the date and diary generation
to authenticated, CSRF-checked `POST /api/diary/connect-window`.
No measurements, filename or raw file. Do not log request bodies.
Serve both endpoints directly without redirects. A restore after
preflight can still receive the date; a generation mismatch is refused.
The response contains only date, current diary zone and ISO start and
exclusive end with offsets. Midnight gaps use the first available time,
overlaps the earlier occurrence. Skipped dates and unrepresentable
boundaries cannot be verified. No data is imported by this check.

Compare both boundaries with the phone. Z means +00:00. Fuel also
compares the browser's clock in that zone at those two server instants.
From v201 it also checks the calendar date one second before each
boundary and handles historical offsets with seconds. Both requests
require direct HTTP 200 responses without an error field. Malformed
timestamps or an empty or reversed interval fail verification. This
does not check every minute or the phone's clock. It is not a required
step or an automatic correction. A later import checks the diary and
zone name independently; it does not pin the time zone rules.

Bridge 0.8 counts usable and skipped sleep records in the preview
only. Check these counts on the phone before exporting. They cover
returned sessions ending on the selected day, not unique nights or
providers. An unstaged session or less than one whole minute of sleep
is separate from invalid intervals or over 24 hours of staged sleep.
The longest usable duration still wins. No usable record means sleep
is omitted, not zero. Other selected measurements can still be saved.

Bridge 0.11 shows the end of the session contributing those minutes
in the phone preview, with the offset at that instant. This is the
recorded session end, not the last sleeping stage or a measured wake
time. If the longest sessions have the same number of whole minutes
but different ends, check the records in Health Connect. Bridge shows
the disagreement rather than using record order to pick a time. Neither
the end nor the warning is in the file or the save result.

The [Android 14+ companion](android/README.md) is built separately and is not
part of the server package. Fuel needs no new permissions, listener, account
or Android SDK on the server. For a transfer, review a private local file in
Settings → Backup & export → Android · Health Connect. Use HTTPS. Never put
the export file in the server directory or the repository. Re-read the selected
day if the phone changes time zones or Health Connect permissions change
between preview and export. Use the original Bridge file. Repeated fields,
empty transfers and fractional or exponent notation for steps or sleep
minutes are rejected before review. Export a fresh file rather than editing
an ambiguous one. Bridge 0.5 explains invalid latest weights and out-of-range
step totals in the preview and leaves them out of the transfer. Review the
remaining measurements before saving. Check missing values in Health Connect.
If Bridge reports an unconfirmed save, do not import the file. Check for
and delete the attempted export, which may contain plaintext measurements,
before trying again. Even a failed close can leave a complete file.
From web shell v80 compare the displayed diary time zone with the phone
preview. The file contains a calendar date, not the phone's time zone.
Fuel cannot verify that the two zones match or shift measurements to a
different date. If the diary zone changes during review, the server refuses
the import. Reload Fuel and review the file again. Older browsers omit
this check; older servers reject the new field. Do not remove the field
to bypass a failed import.
From shell v90 preserve `X-Fuel-Generation` on authenticated diary loads
and allow `POST /api/diary/sync` even if offline logging is not used.
Before importing or removing steps, Fuel sends only `{"start":true}` to
verify the reviewed diary. A changed or missing generation blocks the
measurement request. The backend checks the generation again under the
write lock. This prevents a write after a restore between checks, not
transmission in that interval or confusion with a clone retaining the
same generation. Reload and verify the intended diary before reviewing
again. Do not retry without the guard.

From v122, compare each file value with the diary loaded in this tab.
Existing fields stay disabled even when they differ or cannot be compared.
Weights are compared without rounding, recorded zero steps count, and
sleep compares minutes only. Bridge supplies no sleep quality. An equal
value does not identify its source or confirm a previous import. Reload
before checking again if the diary may have changed elsewhere.

From shell v230, check the calorie and macro targets shown beside an
available weight. With a profile, importing weight can replace even manual
targets. Fuel calculates from the **latest date with a weight**, which can
be later than the date in the file. To keep the current targets, select
only steps or sleep. If the targets are unavailable, weight cannot be
selected.

Only a selection including weight sends the four reviewed goals to Fuel
as `expectedTargets:{kcal,protein,carbs,fat}`. They are not added to the
Android file. The tab compares them before and after the generation check.
The server checks again under the diary lock. A 409 `targets changed`
refuses the whole selection. Reload, check the goals and reopen the file.
Water, micronutrient and weight goals are not replaced or compared here.
This compares values, not a revision number, profile or weight history.
Older requests omit this protection. Older servers reject the new field;
update both ends rather than retrying without it.

From web shell v169, **No measurements sent this time** means the
browser stopped the whole import. After earlier writes and again after
the generation check, Fuel checks the loaded diary for an occupied
selected field, disabled tracking for selected sleep, or a changed
time zone. Unselected fields do not block import. The generation check
alone does not refresh the diary. If only the server knows of a change,
it can still receive and refuse the selection. Reload and review the
date, zone and file before trying again.

From web shell v132, **Nothing imported this time** means the server
refused the entire selection because a selected measurement was already
present or sleep logging was disabled. This says nothing about earlier
attempts. Reload, check the displayed date and reopen the same file to
review missing measurements. **Import not confirmed** is different:
the server may already have saved the selection. Check before retrying.

From v188, before showing **Imported** or replacing the loaded diary,
Fuel requires a non-redirected HTTP 200 response with the reviewed
diary zone and every selected value on the reviewed date. This includes
zero steps, unrounded weight and sleep minutes with null quality.
After removing steps, the returned day must exist without a steps field.
An unexpected success reply leaves the prior view in place. Reload
before relying on it. This check is not a receipt or a guarantee against
later changes.
Fuel does not automatically retry either outcome.

Selecting another file cancels the previous review, not an already submitted
import. If a local file cannot be read, select it again. If an import is
unconfirmed, reload and check the date before retrying.

From shell v97, **Analysis → Steps** shows how many of the 30 calendar
days through the selected date have a count. The average divides by
that number, not by 30. Open **Recorded days → View day** to select a
date without importing again. This also changes the date in Diary.
**Delete** appears only for a recorded day. Confirm the date and count;
this removes only that day's steps from Fuel, not from Health Connect.
If the panel is missing, check the selected period and Tracking modules.

## Camera scan deadline

From shell v65 the scanner counts 30 seconds from **Scan with camera**,
including the permission prompt and video startup. It checks both device
and browser elapsed time before sampling and before accepting a barcode.
If the deadline passes or a clock moves backwards, start another scan.
Fuel cannot dismiss a browser permission dialog or release a camera while
scripts are suspended. It stops late streams when control returns. Use
the browser or device camera controls to revoke permission independently.

## First run

```bash
git clone https://github.com/MarioL-Tech/fuel.git
cd fuel
python3 server.py --set-password
python3 server.py
```

Enter and confirm a password of at least 6 characters and at most 1024 UTF-8 bytes interactively; stdin and stderr must be terminals. A six-digit PIN is substantially weaker than a longer passphrase; restrict access upstream. No password is generated automatically. Open <http://127.0.0.1:8123> on the same machine, log in, and complete onboarding. The first server start creates `~/fuel-data/fuel.db` by default. Without initialized authentication, API requests return 503; static assets remain public.

**Security:** Login and throttling do not guarantee full security. Restrict access upstream, review the complete deployment, and keep authentication state private. No HTTPS proxy is included.

**Deployment warning:** The current LAN-direct deployment must be redesigned before deploying this implementation: the backend refuses non-loopback binds. Remote access requires a separately configured HTTPS reverse proxy and exact origin/Host forwarding, with additional access restrictions as appropriate. No proxy or deployment is assumed. Never deploy without explicit authorization; verify the host, paths, routing, and backups first.

## Configuration

| Environment variable | Default | Description |
| --- | --- | --- |
| `FUEL_DATA_DIR` | `~/fuel-data` | Base for default data and authentication paths. |
| `FUEL_DB_FILE` | `$FUEL_DATA_DIR/fuel.db` | SQLite database path. |
| `FUEL_BACKUP_KEEP` | `7` | Daily nutrition snapshots to retain (0 disables scheduling, maximum 365). Override with `--backup-keep`. |
| `FUEL_CATALOG_DIR` | unset | Optional dedicated directory for the refreshed public Austrian catalog. Keep separate from all private state. |
| `FUEL_DATA_FILE` | `$FUEL_DATA_DIR/food-log.json` | Legacy JSON input for `migrate.py`, not read by the server. |
| `FUEL_HOST` | `127.0.0.1` | Backend bind host; only loopback addresses or `localhost` are accepted. |
| `FUEL_PORT` | `8123` | Backend TCP port. |

CLI flags `--host`, `--port`, and `--db` override their corresponding environment defaults. `--auth-dir PATH` selects the authentication directory (default `$FUEL_DATA_DIR/auth`); `--origin ORIGIN` sets the exact public HTTPS origin behind a proxy; `--set-password` sets or resets the password interactively and exits. Use the same auth directory for setup and the running service. `FUEL_DATA_DIR` only establishes defaults; `--db` and `FUEL_DB_FILE` can select another database.

Without `--origin`, the expected origin is `http://HOST:PORT` using the configured host and actual port. Use that exact hostname and port in the browser: `localhost` and `127.0.0.1` are not interchangeable for Host/Origin checks. Non-loopback binds, including `0.0.0.0`, are rejected.

## Login and sessions

For IPv6 loopback, use `python3 server.py --host ::1` and open `http://[::1]:8123`. This requires local IPv6 support. The NixOS module's public origin option still accepts only DNS names or IPv4.

The shared password protects the API, not individual user accounts. Password setup creates `auth.sqlite3` under the auth directory and stores an scrypt verifier. The auth directory must be owned by the service user and have mode `0700`; the file must be a singly linked regular file owned by that user with mode `0600`. Path traversal does not follow symlinks. Existing paths with incorrect ownership or permissions are rejected rather than repaired. The server does not initialize authentication implicitly. Resetting the password revokes all sessions and clears the login limit.

The persistent, global login throttle locks login for 60 seconds after five failed attempts; attempts during the lock receive HTTP 429. A successful login clears failures. This global limit can be abused to deny service to all users, so restrict access upstream rather than relying on throttling alone.

Login issues a revocable cookie and session-specific CSRF token. Normal sessions expire after 12 hours and use a browser-session cookie; remember me issues a persistent cookie and a 30-day session. Logout revokes the current session. Cookies are HttpOnly and SameSite=Strict, with Secure set for HTTPS. Session tokens are stored hashed. API requests require an exact Host; requests with an Origin must match it, and mutations require the exact Origin and `X-CSRF-Token`. Login requires the exact Origin but not an existing session or CSRF token. See the [API documentation](README.md#api).

## TLS / reverse proxy

Follow the [release gates](RELEASE.md) before deploying. Fuel sends a dashboard
Content Security Policy allowing same-origin scripts and hashed built-in inline
scripts, same-origin connections and no framing or native form submission.
Inline styling is still required. Do not modify the HTML at the proxy. The
dashboard allows same-origin camera use subject to browser consent, and
disables geolocation and microphone access. Settings → Backup & export →
Device check runs local capability checks without a permission prompt.
It tries a separate temporary Web Lock, never the diary lock, and builds
the Core and Austrian indexes from the active cache without a network
request. A readable index does not establish completeness or freshness.

From v182, **Cached app and scripts** checks the dashboard, manifest,
stylesheet and loaded external scripts against the active worker's
response rules: HTTP 200, no redirect, matching release marker and a
nonempty Content-Security-Policy header for the dashboard. **Cached
installation icons** checks the three manifest icons and Apple touch
icon separately. Neither check downloads files, validates their contents
or proves installation works. Resolve pending work before closing tabs.
If icons remain unavailable, check the installed release and proxy with
the operator. Do not clear site data.

From v152, **Local JPEG barcode test** draws a synthetic EAN-8 on a
temporary canvas, runs the same JPEG encoder as photo analysis and checks
the exact digits using the local barcode photo reader. It uses no photo
picker, camera, lookup or model. A failed operation or a five-second
timeout can show Unavailable even when the decoding API exists. Try
again or type the barcode. A pass covers only this small generated image,
not orientation, large photos, a real scan, OCR or server analysis.

Remote access requires a separately designed HTTPS reverse proxy terminating TLS and forwarding to the loopback backend. Start Fuel with, for example, `--origin https://fuel.example.com` (illustrative only; not an existing deployment). Use a canonical lowercase hostname (or canonical IP literal); include a non-default public port when it appears in the browser's origin, for example `https://fuel.example.com:8443`. Omit port 443, paths, trailing slash, query, and fragment. The proxy must forward exactly one `Host` header equal to the origin's authority, including any port, and preserve the browser's `Origin` header. Do not use a proxy setting that strips a non-default port. Forward cookies and `X-CSRF-Token` unchanged. The backend does not infer its origin from forwarded headers.

Forward JSON uploads with one decimal `Content-Length` matching the
complete body (1–1,000,000 bytes) and no `Transfer-Encoding` on the
backend connection. If needed, have the trusted proxy buffer and
dechunk uploads privately; never forward a partial upload as complete.
Verify proxy limits and timeouts with a large synthetic photo request.
Fuel checks the byte count before decoding JSON. A lost response still
does not establish whether a complete submission was saved.

On x86_64 Linux with KVM, the optional
[HTTPS VM check](RELEASE.md#check-https-in-a-test-vm) exercises a
test-only nginx proxy and the packaged service in one disposable guest.
Its temporary certificate, loopback client rules and proxy settings are
not a deployment template. Test your own proxy separately on an approved
staging site, including the actual client networks and upload limits.
In particular, a successful fixed-length POST does not prove that a
chunked client upload will work. Verify that your proxy actually
enforces its request size limit on forwarded uploads. Review where it
buffers sensitive bodies, including temporary files, and who can read
them. Keep payloads and authentication headers out of logs.

For the buffering check, disconnect while the JSON is readable but
the upload is incomplete. In the HTTPS guest, the proxy must stop
both a short fixed-length upload and a chunked upload missing its
terminator before selecting a backend. The test checks the diary and
receipts independently. It uses a private, temporary sync log containing
only the proxy status, upstream address (if selected) and byte count.
This is not a recommendation to enable request logging in production.

After forwarding, a disconnect does not cancel an edit. In the disposable
guest, nginx records 499 when the client closes while Fuel waits for a
SQLite writer. If the wait times out, the operation leaves no receipt.
If the writer releases in time, the edit can commit after the disconnect.
Fuel closes a broken response connection without trying to send another
error. Neither the proxy status nor the absence of a traceback tells you
which edit was saved. Do not reproduce the guest's lock test on live data.

The HTTPS guest also alternates two sessions on one client connection.
On approved staging, check that each session sees its own CSRF token,
that signing out revokes only that session, and that authenticated
responses never reach a signed-out client. A sync receipt belongs to
the diary, not the login session. After an uncertain delivery, verify
the intended diary and retry only the original pending operation. A
new operation ID can log the entry twice.

Fuel does not issue certificates or configure a proxy. Arrange certificate validation and renewal, review proxy and network access controls, and test the complete configuration before any authorized deployment. TLS protects transport; it is not itself access control. Loopback port 8123 needs no firewall opening; expose only an appropriately restricted proxy port, not the backend. No existing HTTPS proxy is asserted here.

The PWA shell requires a secure context: HTTPS or localhost. Phone access and installation require a separately configured HTTPS proxy; direct plain-HTTP LAN access is not supported by this backend. The service worker never caches API responses or writes.

### Shell updates

Serve one immutable package at a time. Restart the backend for each package;
never edit the files of a running installation in place. Preserve the
`X-Fuel-Shell` response header on the dashboard and assets. The service worker
fetches the public shell without cookies or redirects and rejects an install
if any version marker is missing or different. A proxy sign-in redirect or
cookie requirement on shell assets can prevent offline availability. Keep
network access restricted; do not make the API public to solve this.

Preserve `X-Fuel-Backup-Checked` on authenticated `GET /api/backups/status`
responses when present. Do not generate it at the proxy or cache the
status. It reports when the scheduled check finished on the server.

From shell v58, also preserve `X-Fuel-Generation` on authenticated
`GET /api/data` responses. Do not log, cache or synthesize this header.
It identifies the local database generation, not a credential or a version
of individual records. A missing or mismatched header blocks enabling tab
logging, saving an encrypted copy and sending offline entries. Check the
proxy and backend version, then reload the original diary. Keep pending
edits intact. Unlocking an existing encrypted copy offline needs no header.

From v115 the header is also required for direct meal logging, including
manual foods, search results, Favorites and recurring meal confirmations.
Fuel checks the destination before sending the meal and again on the
server before saving. If the diary changed, reload and check the date
and portions before logging. This cannot prevent transmission during a
mid-request restore or detect copies with the same generation. Upgrade
the server with the shell; older servers ignore the new meal field.

From v116 the same destination check applies to signed-in sleep,
energy and PEM check-ins, migraine attacks, doses, medication schedules
and recurring meal schedules, including edits and removals. A diary
warning is different from a conflict with one changed record. Check
the intended diary before reloading; unsaved form input stays on
screen but will be lost on reload. Do not retry without the header
or remove the generation field.

From v117 direct changes to notes, pain and symptom flags, logged
weight, water, Favorites and nutrition targets also check the diary,
as do meal and weight deletions. If this check blocks a note or pain
save, the draft stays in the open tab for review. A lost response
does not prove a save was blocked. Check for unsaved work before
reloading.

From v144 the target form sends only changed positive values via
`POST /api/data` with `{generation,targetEdit:{expected,values}}`.
Both maps have the same keys; an absent weight goal compares as null.
Blank optional inputs do not delete targets. Reset sends null for
`values` and compares all defaulted goals, even unchanged ones. It
does not touch the weight goal. A mismatch under the diary lock returns
409 `targets changed` without applying any part of the edit. Review
your inputs before reloading. A successful save refreshes the form
from the returned targets. Older servers reject this operation;
legacy `targets` updates remain unchecked. Profile and weight changes
still recalculate calories and macros.

From v143 Settings and first-time setup include
`expected:{profile,latestWeight}` on `POST /api/profile`. This includes
the original profile (including its sensitive condition note) and the
latest positive diary weight in kg, or null if absent. Fuel compares
both under the diary lock before changing the profile or targets. A
409 `profile or weight changed` leaves pending health reviews alone.
Review edits before reloading; confirm the current tracking choice
and weight before saving again. The comparison checks the weight
value, not its date or source.

From v222, both forms also show and send the four targets that saving
will replace, as `expected.targets:{kcal,protein,carbs,fat}`. All four
values must still match under the same lock. A 409 `targets changed`
leaves the profile, targets and pending health reviews untouched. Copy
your edits, reload and check the new goals before recalculating. Changes
to water, micronutrients or the weight goal alone do not block the save.
This check does not change automatic recalculation after logging weight.
Older servers reject the extra field; update both ends together. Do not
retry without it. Older requests without `expected.targets` still work
but do not check for competing target edits.

From v142 the Analysis weight form keeps the selected date and original
reading with your input through background tab sync. Direct saves use
`POST /api/data` with `{generation,weightEdit:{date,expected,value}}`.
The original is null if absent. Fuel compares without rounding under
the diary lock before changing the weight or recalculating targets.
On 409 `weight changed`, note your intended reading before reloading
and check that date. Tab logging uses its existing conflict review.
Use the deletion control for removals. Older servers reject this form;
legacy day/set writes still lack the comparison. No earlier entries
are repaired.

From v235 **Analysis → Log weight** also shows and checks the four
goals that saving with a profile recalculates. Even an older reading
can replace manual goals: the calculation uses the latest dated weight.
The date, original weight and displayed goals stay with an unfinished
draft through background sync. If the goals changed, note the reading,
reload and check them before logging it again. The comparison covers
calories, protein, carbs and fat, not the profile or other weight dates.

The direct request includes `expectedTargets` inside `weightEdit`.
New **tab** weight edits store it with the queued operation, unencrypted.
On 409 `targets changed`, **Review targets** shows the server values.
Confirm only to replace those goals and continue the queue. Cancel
leaves the edit pending. **Keep server** discards all queued weights
for that date; other edits stay pending. A reading conflict is separate:
**Use mine** can still lead to a goal conflict. Another goal change,
even from an earlier queued weight, can require another review.
After a lost reply retry the same operation. Update the app and server
together; do not strip the comparison for an older server. Earlier queued
entries lack this goal check. The private encrypted editor checks
goals separately at first send from v236.

From v179 the Diary and encrypted daily note editors check the server's
20,000 code point limit before saving. The encrypted editor no longer
cuts pasted text at 20,000 UTF-16 units. Previously lost text cannot
be recovered automatically. This does not rewrite pending operations.
From v180 an oversized note at the head of the tab queue is held locally
without sending that edit. This does not establish whether an earlier
attempt reached the server. Check the original diary. Copy needed text
from the read-only fields to a private location before discarding.
**Discard these note edits** requires confirmation and a successful
diary refresh, then drops all queued notes for that date, even later
shorter edits and clears. Other entries wait for review. A second
oversized note at the front requires its own review. Other queue issues
can still offer **Discard queue**, removing unrelated entries too.

From v141 direct daily note saves use `POST /api/data` with
`{generation,noteEdit:{date,expected,value}}`. The server compares the
exact original string (null if absent) under the diary lock before
replacing or clearing it (null value). A mismatch returns 409
`note changed`. The open tab keeps the draft; copy your edits before
reloading. Tab logging uses its existing note conflict review. This
does not repair prior overwrites. Upgrade both ends together: older
servers reject this form and legacy day/set writes remain unchecked.

From v140 the daily symptom card compares against the answers originally
displayed, even if a background save refreshed the loaded diary. Direct
`POST /api/data` uses `{generation,symptomEdit:{date,expected,value}}`.
The original is null if absent. The new value is a nonempty check-in;
zero pain, No and an unanswered flag are distinct. Under the diary lock,
changed answers return 409 `symptoms changed` and a disabled chronic
profile returns 403. Review the draft before reloading. Older servers
reject the checked form. Do not retry as a legacy `day`/`set` update:
that form remains compatible but does not check the original answers.

From v149, overlapping symptom edits share the last confirmed or locally
queued answers, even across a redraw. If a save fails, a later tap
compares against the earlier baseline, not the failed attempt. A lost
reply can still mean the first edit was saved. If the next edit conflicts,
review your unsaved answers before reloading and check the recorded date.

From v137 a meal or weight delete button keeps the original value
from when it was displayed. If a background save refreshed the diary
and that value is different or missing, Fuel stops before sending the
deletion. Check unsaved work before reloading. The server still checks
the expected value when applying the request. This compares a weight
on its date or a meal at its original position, not a permanent ID.
An identical replacement cannot be distinguished.

From v232, deleting a weight in Analysis asks you to check the date,
reading and current calorie, protein, carb and fat goals. Cancel to
keep them. With a profile, deletion recalculates those goals using the
latest remaining weight, even if you delete an older reading. With
no remaining reading, the goals stay as they are.

The button keeps the four goals from when it was displayed. Fuel
compares the reading and goals locally and under the diary lock.
A mismatch returns 409 `entry changed`. Copy unsaved edits before
reloading. These are value checks, not a check of the profile or the
entire weight history. Water, micronutrients and weight goals are
independent. Logging a weight has its own check from v235. Private
offline removals check goals at first send from v236. Upgrade
both ends together: older servers reject `expectedTargets`. Do not
retry without it.

From shell v217, deleting a meal also checks the count of identical
meals displayed for that date. If another tab removes one, the same
position can still show an identical meal. The server now refuses the
stale request even then. The check compares the whole meal, not just
its name. It cannot detect a removal followed by an identical addition
that restores the count. Older servers reject the new `copies` field;
update the server and shell together. Do not retry without the count.

From shell v138, **Favorites** → **Log** uses the displayed meal, not
whatever now occupies that position. If the loaded row changed, reload
and check the list. Logging copies portions; it does not fetch the latest
Favorite from another device. A queued meal stays independent of the list.

From shell v229, expand a Favorite to check saved foods, quantities,
brands and barcodes where available. This summary omits notes and some
food details. **Log** still copies the meal, including its notes, in
one tap. A second Log is another meal.

The list and the star in a meal's details ask before removing a Favorite.
The number is its current list position, not a permanent ID. After
removal the next Favorite can move into the same spot. Cancel if unsure.
Removing a star has no Undo and does not change diary entries or schedules.
After a star change, Fuel checks for the expected list in order in the
server reply. If the save is not confirmed it may still have happened.
Copy any unsaved edits, reload and check Favorites before trying again.

Adding or removing a star sends one checked change to `POST /api/data`:
`{generation,favorite:{expected:[...],add:meal}}` or
`{generation,favorite:{expected:[...],remove:index}}`. The zero-based
index refers to the complete reviewed list. Under the diary lock, a
different list returns 409 `favorites changed` without applying the
change. Reload and review; do not retry as an unchecked replacement.
Older clients can still replace the entire list via `{favorites:[...]}`.
Upgrade both components together; older servers reject the new operation.

From v118 profile changes, settings and My foods also check the
destination. If Fuel cannot verify the diary, the language chosen
at sign-in can still be used locally, with a warning that it was
not saved. A blocked change in Settings returns the language or
theme selector to its previous value. Check the proxy and reload the
intended diary before trying again. An interrupted request may have
been applied. Still close all tabs before a restore.

From shell v54, if a public shell file is evicted, the worker tries to
cache it again on its next online request. It checks the release marker
and requires a Content-Security-Policy header for HTML. An online load
can succeed even when a cache write fails. After saving pending work,
reopen online and search for a food without a store filter to request
both catalogs. Rerun Device check and test an offline restart. If a
different release is serving files, follow the update steps below instead.
This does not restore lost encrypted entries.

From shell v104, if the active worker cannot open or read its cache, it
can still fetch public files online. App files must match the worker's
release. Austrian search can use a fresh catalog even if saving it fails,
so offline results may be older or unavailable. Installation still
requires the complete shell. An online load does not prove offline
readiness. Do not clear site data to troubleshoot storage failures.

Starting with v30, controlled tabs load the dashboard and scripts from their
active cache. The Austrian catalog still revalidates independently. A new
worker waits until all previous Fuel tabs and app windows close. Resolve
unsent tab edits first. Settings → Backup & export → Device check reports a
waiting update. From v207, **Worker for this window** shows the shell
marker reported by the controlling service worker. **Waiting worker**
appears separately if an installed worker is waiting. A lower number
triggers a rollback warning. Check the planned release before closing
Fuel. The check neither requests an update nor activates a worker. It
tests only the controlling worker’s cache. **Unavailable** means the
marker could not be read, not that storage is empty. If a worker changes
during the check, run it again. The markers do not identify the server
build or verify the loaded page bytes.

Reopen online and rerun the check. Keep old clients compatible
with the API during the transition. Older workers have different update
behavior; rehearse the exact upgrade and rollback pair before deployment.
Maintainers: use a new numbered `CACHE_NAME` in `static/sw.js` for every
change to the worker or bundled shell. The marker is not a content signature.

**Midnight compatibility:** For migraine starts and ends, use 00:00 on
the new date, not 24:00 on the previous date. Earlier Python 3.14 builds
could accept the latter through the API. Affected records can block
snapshot validation, restore, import and checked edits. Before upgrading,
verify a fresh backup with the candidate version. If validation fails,
stop, preserve the original files and arrange a separately reviewed
correction. Fuel never silently moves an attack to a different day.

## Optional NixOS flake

The module validates the backend host at evaluation: use canonical IPv4
loopback (127.x.x.x), `::1` or `localhost`, and a port from 1 to 65535.
This is independent of the public HTTPS origin.

The module also checks `services.fuel.visionModel` during evaluation.
Use `null` (the default) to disable it, not an empty string. The name
starts with an ASCII letter or digit and is at most 81 characters. A
single optional colon introduces a tag of 1–60 characters. Both parts
allow ASCII letters, digits, dots, underscores and hyphens. Neither may
contain `cloud` in any letter case. For example, `"fixture:1"` is valid
syntax, not a model recommendation. Evaluation cannot verify installation,
local execution or accuracy.

Add `github:MarioL-Tech/fuel` as a flake input, import `inputs.fuel.nixosModules.default`, and set `services.fuel.enable = true;` in the consuming configuration. For example, the module list may include:

```nix
inputs.fuel.nixosModules.default
{
  services.fuel.enable = true;
  # For a separately configured proxy, also set services.fuel.origin.
}
```

Pin and review the revision in `flake.lock`. The module is disabled by default; it supplies its own package and Python, runs as `fuel`, uses private persistent state in `/var/lib/fuel`, and defaults to `127.0.0.1:8123`. It opens no firewall port and sets up no proxy. Non-loopback hosts are rejected by the backend.

Set `services.fuel.origin = "https://fuel.example.com";` to pass the exact public HTTPS origin to Fuel; omit port 443 and include any non-default public port. This does not configure a proxy or open firewall ports. The module does not expose an auth-directory option or initialize a password. Do not put credentials or runtime state in Nix configuration or the world-readable Nix store. Do not apply a configuration or migrate existing data without authorization and verified paths.

To rehearse the default unit without configuring the host, see the
[opt-in VM test](RELEASE.md#boot-the-default-service-in-a-test-vm). It uses
only a temporary guest, not your password, database or production paths.
It intentionally terminates the guest service after a confirmed edit to
check automatic restart and WAL recovery. It also replaces the guest
diary and rolls back that restore. The last checks use a fresh, size-limited
in-memory filesystem to test a failed diary write and manual backup when
space runs out, then a failed rotation with a damaged test snapshot.
The guest checks that the service can still save an edit while the
scheduled check reports failure. A working diary is not proof of working
backups. Never run the guest script, mount over a live data directory,
fill a host filesystem or repeat the forced termination on your host.

If the server runs out of space, preserve the database, its SQLite sidecars,
authentication files and backups. Free space elsewhere on the affected
filesystem. A failed response does not tell you whether an edit was saved.
Keep pending edits, check the diary and retry a queued edit only as the
same operation. Do not enter a second copy or clear site data. Verify a
fresh backup after recovery.

### Interactive NixOS password provisioning

After an authorized setup has created the `fuel` user and state directory, verify the host and paths and identify the store path of the **same Fuel package configured for the service**. At a local interactive terminal, substitute that verified executable below; this is a procedure, not an instruction to modify a current deployment:

```bash
sudo -u fuel env FUEL_DATA_DIR=/var/lib/fuel /nix/store/REPLACE-WITH-FUEL-PACKAGE/bin/fuel --set-password
```

Enter and confirm the password at the prompts, not in the command line. The default auth directory is `/var/lib/fuel/auth`; it must meet the ownership and mode requirements above. Re-running the command resets the password and revokes all sessions. The service must use the same state directory. Review the proxy configuration separately before starting or exposing a service.

## Service operation

Run one Fuel server process per diary, even when using different ports.
Fuel reads and rewrites a whole diary document. SQLite transactions
alone do not prevent two servers from overwriting one another's changes.
The server CLI takes an exclusive advisory writer lock before startup.
It checks the loopback host, port range, proxy origin and optional vision
model name before creating this lock or initializing a diary. This does
not check port availability, network routing or model service readiness.
Manual backups use a separate shared database lock and remain available.

**Before upgrading**, check the diary filename configured by `--db`,
`FUEL_DB_FILE` or the default data directory. The server now refuses
a symbolic link as the final filename, even with scheduled backups off.
Earlier versions could serve such a path but could not snapshot it, or
could create a new diary through a dangling link. Stop Fuel, preserve
the link, database and companions, and verify the intended regular file
exists before configuring its actual path. If missing, investigate rather
than starting with an empty diary. Verify a manual backup using that
path. Check the adjacent backup directory and optional product index:
changing paths does not move them. This is not a check of every parent
directory; use stable, trusted directories.

An existing nonempty SQLite file must have Fuel's diary layout. The
server checks it before listening, even with backups disabled, and
checks again when opening diary connections. New paths and zero-byte
files still initialize a diary. A wrong path can therefore still give
you an empty diary or open a different valid diary.

- Required tables and columns, in order: `meta(key, value_json)`,
  `profile(id, value_json)`, `days(date, value_json)`. An empty profile
  table is fine. The local `sync_log(id, digest)` table is optional.
  Snapshots require `fuel_snapshot(version, checksum)` instead of
  `sync_log`.
- If present, the receipt table must use Fuel's `id TEXT PRIMARY KEY`
  with binary comparison and `digest TEXT NOT NULL`, without additional
  unique indexes. All stored IDs must be text. SQLite can treat text and
  the same bytes stored as a BLOB as different keys, so a retry could
  otherwise add an entry again. An empty table can initialize normally.
  A populated table needs its original `generation` row with a 32-character
  lowercase hexadecimal value. Fuel will not generate a replacement
  alongside existing receipts.
- Use the exact names above. Extra objects such as custom indexes,
  views or triggers, missing tables, extra columns and generated
  columns block opening or copying. SQLite internal objects such as
  automatic indexes and statistics are allowed. JSON extension fields
  inside the supported layout are not extra columns.
- Older versions could recreate a missing table or omit extra columns
  from backups and lose their contents on an unrelated edit. A verified
  copy from that version cannot rule out earlier loss. The layout check
  does not verify every type, constraint, receipt or stored value. It
  cannot detect a missing receipt table or prove that a particular edit
  is still in the diary.
- A customized table can pass the layout and integrity checks but have
  a uniqueness rule that silently ignores or replaces a row. For example,
  two different dates may have identical contents. Fuel now overrides
  SQLite's `IGNORE` and `REPLACE` conflict policies on required diary
  and receipt inserts. A conflict rolls back the transaction, including
  any new receipt or reset of the receipt log. This is a write-time check,
  not a guarantee that every custom schema is safe. A failed in-place
  restore or import may already have created a separate safety snapshot.

On refusal, stop all writers and preserve the original directory,
including SQLite sidecars. Do not drop objects, recreate tables, edit
the database or start an older version to bypass the check. Verify
the configured path and test a trusted independent snapshot by restoring
to a **fresh** private path. Review any unsupported data separately.

For `fuel.db`, reserve `fuel.db.server.lock` beside the resolved database
on a local filesystem supporting `flock`. The file must be empty, regular,
owned by the service user, mode 0600 and neither a symbolic nor a hard link.
Fuel creates it if missing. It stays after exit; the OS releases the lock
when the process exits. **Never unlink, replace or rename it to force a
restart.** Check running services and ownership instead. Do not hard-link
the database or mount it separately from its directory. Keep paths stable.
This only coordinates cooperating server launches sharing the same lock
file. Stop older versions and unrelated writers first; it is not a
distributed lock or a substitute for backups.

Names ending in `.server.lock` are reserved. Do not select one as a
server, restore or migration destination, even when it is empty.
If you previously used such a name for a real diary, stop all writers,
preserve the directory and use a verified snapshot to restore to a fresh
ordinary filename. Never remove a lock to work around this check.

The server checks the resolved diary path before opening SQLite. Do not
use a database name ending in `-wal`, `-shm` or `-journal`. If the main
file is missing or empty, any of these companion files blocks startup,
including a dangling link. An existing nonempty database can still use
regular, singly linked sidecars. This check does not verify their contents.
If startup fails, stop all writers and preserve the entire directory.
Check the configured path and mount. Never delete the companion files to
force startup: the WAL may contain committed entries. Restore a verified
backup into a fresh private path if recovery is needed. A completely empty
location still permits first-time setup.

For a conventional service, run the server as a dedicated unprivileged user with a private writable data directory and loopback bind. Initialize the password interactively as that same service user, with the same `FUEL_DATA_DIR` or `--auth-dir` and a real terminal; do not put a password in a unit file, environment variable, or command argument. If using a proxy, pass the reviewed `--origin` to the server. Verify ownership and paths before enabling or restarting a service. See the NixOS module above for its specific defaults.

## Provider tokens and integration preferences

After logging in, use **Settings → API tokens** to save, replace, or remove tokens separately for OpenAI, Anthropic, Google, and other. The UI displays only stored/not-stored status; neither it nor the authenticated API returns a stored token. Tokens must be 1–4096 printable ASCII characters without spaces. Use HTTPS except for local development; never transmit tokens over plain HTTP to another machine. The backend remains loopback-only, and no HTTPS proxy is included.

Tokens are stored as **plaintext, not encrypted**, under `$FUEL_DATA_DIR/auth/providers` by default, or `providers` under the selected `--auth-dir`. The providers directory is private (`0700`) and each provider file is private (`0600`); the store checks ownership and rejects symlinks and unsafe files. Files are accessible to processes running as the same service user and privileged users. Protect the host and all backups accordingly. Do not put tokens in Nix configuration, the Nix store, logs, or command-line arguments.

Settings also offer separate AI provider choices (none, OpenAI, Anthropic, Google, or other) and MCP access choices (disabled, read-only, or read-write). These preferences are inert and do not enforce access control or read-only behavior. Saving a token makes no AI requests and enables no provider connection, ChatGPT sign-in, or operational MCP connection or server. Before any future integration becomes operational, review authentication, authorization, data exposure, and safe read/write boundaries. See the [API documentation](README.md#api) for the authenticated status and write endpoints.

## Onboarding

After login, onboarding collects profile and activity details, goal, weekly weight-change rate, optional chronic-illness context, and protein preference. Settings can later update profile, targets, language, timezone, and the persisted dark or light theme. Fuel uses `weight_change_per_week × 7700 / 7` kcal/day as a deficit for loss or surplus for gain, with a 1200 kcal/day floor; the API accepts 0–3 kg/week.

## Data, backups, and migration

The browser's JSON export is an unencrypted diary download, not a complete
backup. It includes saved health notes even if hidden, but not the full
profile, settings or personal food library. Use a private download location.
From shell v77, this tab revokes all its outstanding export links on sign-out
or when it detects session expiry. Each link also has a one-minute cleanup
timer, which browsers may delay. Another tab may not notice sign-out until
its next request. Already started downloads and saved files cannot be recalled.

From shell v78 a successful sign-out or a 401 on logout sends a fixed
notice via BroadcastChannel. Other listening Fuel tabs in the same browser
storage partition clear the signed-in view, including temporary export links.
Finish edits in **all** tabs first: unsaved form input may be lost. Other
tabs keep their unencrypted pending queues for review after login. The notice
contains no session ID and can also clear a newly signed-in view during a
concurrent login. It does not revoke another server session or erase a private
offline copy. Older, suspended or isolated tabs may miss it; check each tab.
If sign-out fails, reconnect and verify the session before leaving the device.

The default runtime directory contains `fuel.db` (plus possible SQLite WAL and SHM files), `auth/auth.sqlite3` (password verifier and sessions), and, when created, `auth/providers/` (plaintext provider tokens). Protect all backups as sensitive secrets. For a file-level backup, stop Fuel so SQLite can checkpoint, then copy the database and, if preserving credentials and sessions, the auth database and provider files. A live backup requires a SQLite-aware tool or consistent filesystem snapshot. Restore only to verified paths with restrictive ownership and permissions. Restoring an auth backup can restore previously valid sessions; reset the password afterward if they must be revoked.

### Food databases

In Core, the Austrian catalog and My foods, the search words `raw`,
`cooked`, `fried`, `roh`, `gekocht` and `gebraten` must match whole
words. This also applies to photo suggestions, encrypted food search
and local MCP search. For compounds or inflected names, try the actual
word (e.g. `Rohschinken` or `gebratene`). Other partial terms still work.
Saved corrections still replace matching catalog IDs, even when renamed.
This is a text filter, not a guarantee of how a food was prepared. Check
the result, especially with external searches or an optional product index.

From shell v245, photo suggestions name any unavailable local food
lists. **Retry food lists** requests only the missing public catalogs,
not another analysis. It sends neither the image nor your search terms.
If a list loads, opened suggestions without a selection show matches
from the first page for their current search. A selected match stays
selected. Edit that search to see new matches and choose again.
Your grams and portions on the plate stay in place. If a list remains
unavailable, try **My foods** or enter the portion totals manually.
An empty catalog now counts as unavailable in ordinary search too.

From shell v131, use **Previous** and **Next** in a photo suggestion
to browse up to 32 local matches, six at a time. Changing pages keeps
your edited grams but clears the food selection. Choose the correct
food and preparation again before staging. Refine the search if needed.
Paging does not send the image or query anywhere.

From shell v111, the photo review can offer **Search instead** for
inflected German preparation words, e.g. `gekochter Reis` → `gekocht Reis`.
It removes the endings `-e`, `-em`, `-en`, `-er` or `-es` from standalone
forms of `roh`, `gekocht` and `gebraten` only when the alternative finds
local results. Choosing it clears any selected match in that row but keeps
your grams. Check the new results before adding a portion. It does not
send another image, change the original suggestion or log food.

**Core** is bundled, requires no API key or build step, and is searchable in the signed-in tab once the PWA shell is installed. Only the public food reference and source notice enter the shell cache. The browser searches both languages and displays the selected one. Names and preparation variants come from [BLS 4.0](https://doi.org/10.25826/Data20251217-134202-0) via a third-party conversion; 50 records missing protein or fat are excluded. Values are estimates per 100 g of edible portion. Sodium is estimated from salt, not a second measured value. The older USDA-based staples retain their original portions and may differ from BLS values. Missing nutrient values are not proof of zero.

Maintainers can reproduce `static/foods.json` with `python3 -B build_foods.py /path/to/inputs` using `waistline_bls_de.json` and `waistline_bls_en.json` from [the pinned conversion](https://github.com/mafeu/waistline-bls/tree/ca25a3056e4cb74db21e4da9e34e83171d024c50). This checks both hashes and matches IDs, portions and nutrients across languages. Review units, IDs, attribution and test results before changing versions. Rebuild the shell cache version when updating the file. See [attribution and transformations](static/food-sources.txt).

From v74, a plate or recurring meal with unknown calories shows
**Calories incomplete**. The diary hides the calorie balance for that
day and shows a dash for each incomplete macro. Enter zero only when
it is a known value.

From v76, expand **Protein & micronutrients** to distinguish complete
amounts from partial sums. Check each partial label for the number of
portions reporting that nutrient. A meal without item details makes
the count unknown, so only the partial label appears. Partial amounts
have no target comparison. This does not change saved values or infer
whether all meals were logged.

From v75, Analysis omits a day's calories or individual macro from its
chart, averages and goal rates if any portion lacks that value. A day
with known protein but missing calories can contribute protein only
to the seven-day chart. Select the day on the chart to see its values.
The weekly summary takes up to seven logged food days ending on or before
the selected date, then excludes missing amounts per nutrient, without
backfilling older days. Rolling averages show each count over 7 or 30
calendar days. Water averages still use only positive amounts.

From v73, live Open Food Facts results show a dash for missing calories
or protein. Check the package. You can log a partial portion, but fill
in all four main fields before saving a personal food or recipe ingredient.
Diary patterns skip days with missing values for the selected nutrient.
Live readings outside the catalog's individual nutrient limits are omitted.
This does not revise old entries, existing corrections or bundled catalogs.

Live Open Food Facts search and barcode responses must be complete UTF-8
JSON objects up to 4 MiB, without duplicate keys. If search is unavailable,
including an upstream 404, generic matches remain available. A missing
barcode still returns 404; an unreadable live response returns 502 after
the retry. This limit does not apply to the separate catalog updater.

**Austrian products** are bundled separately in [static/austria.json](static/austria.json). This derived database by Fuel is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and contains data from Open Food Facts contributors. The public file is cached with the shell, not personal data. Catalog → Austria and the store filters search only this snapshot, with your personal corrections by barcode. The all-foods search also includes Core, personal foods and optional indexed products. Names follow the source language. When disconnected, barcode lookup uses loaded personal foods and the cached Austrian snapshot. Reconnect for the operator index or live fallback. A connection is still required to open the diary from scratch.

The 2026-12-25 export had 24,349 Austrian records. 7,270 distinct barcodes passed the import checks; 700 have at least one of the four selected retailer groups. SPAR (283) includes EUROSPAR, INTERSPAR and SPAR Gourmet, BILLA (182) includes BILLA Plus, Hofer (212) includes Hofer KG and Hofer Vertriebs KG, and Lidl has 35. Products can have multiple tags. These are contributor-reported associations on products tagged for Austria, not a guarantee of local availability, origin or current formulation. Store-specific codes may be reused. Verify names, quantities and nutrition against the label.

Maintainers can reproduce the snapshot using `python3 -B build_austria.py /path/to/en.openfoodfacts.org.products.csv.gz /tmp/new-austria.json` with a **new output path**. The [upstream export](https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz) changes over time. The input SHA-256 for this version was `cc5571f910cd2c8d71cdb1c8a39a3cb9a4282d13a4ac29a75ccc8dc200ba1b16`. The builder requires Austria tags, a valid GTIN checksum, a mass label, complete macros and plausible nutrition. It skips flagged data errors, beverage and supplement categories, conflicting volume labels and a disputed cocoa entry. Only calories, macros and available fiber, sodium, sugars and saturated fat are imported. These checks do not certify label accuracy. No photos, contributor details or ingredient text are included. Review changes, update counts, attribution and tests, then bump the shell cache version for each new snapshot.

**Additional products** are optional. Normal search uses your own server only. Pressing **Open Food Facts** sends the query via Fuel to that service. Unknown barcodes also fall back to it. To avoid depending on live results, build an independent index from a trusted tab-separated [Open Food Facts export](https://world.openfoodfacts.org/data) with Python's SQLite FTS5 support. The worldwide export can require substantial time and disk space. Test on a subset first. For an isolated test diary at `/tmp/fuel-test/fuel.db`:

```bash
python3 products.py /path/to/products.tsv.gz /tmp/fuel-test/fuel.db.products.sqlite3 --country en:austria
```

Omit the country tag for all countries. The importer streams plain TSV or gzip, requires a name, numeric barcode, energy in kcal and all three macros, and keeps the first valid product per barcode. The source supplies product names, not bilingual translations. It never writes the diary. Use the service account and a private directory. The output must not already exist. For updates, build and verify a new file, then atomically replace **only** the separate `<database>.products.sqlite3` on the same filesystem; do not modify an open index in place. The index is not in diary snapshots. Updates are operator-run, not scheduled downloads. Preserve OFF attribution and ODbL obligations if redistributing products.

**My foods** are stored in the authenticated diary and take priority over matching core IDs and barcodes. Replacing the product index or updating the app does not replace these records. Saving a food or recipe requires the server. No external Fuel account or community service is needed.

From shell v196, recipe names accept up to 300 Unicode code points
after trimming. Shorten an overlong name before saving. Changing
ingredients while a save is pending does not enable another save of
that draft. A changed draft is not part of the submitted recipe.
This does not prevent duplicates across tabs or after a lost response.
Keep a separate copy of unsaved changes and reload My foods to check
an uncertain result before creating another recipe.

From v197, My foods expects a direct HTTP 200 with a list of distinct
food IDs, no error field and the exact submitted record (or its absence
for removal). An inconsistent success reply does not replace the list
or clear a submitted recipe. The check covers the returned change, not
every other food or later writes. It is not a replay receipt.

### Optional catalog updates

Updates are **off by default**. They affect only the separate Austrian Open Food Facts catalog, not the pinned BLS reference, optional SQLite index, personal foods, recipes or diary. The updater makes a conditional HTTPS request to the Open Food Facts S3 export. When the source changes, the worldwide download can exceed **1.5 GB**. Budget at least 3 GB of free space plus working space. No user queries, cookies or diary records are needed.

On NixOS set `services.fuel.catalogUpdates = true;` to configure the persistent monthly `fuel-catalog.timer` with up to six hours of randomized delay. The oneshot runs as `fuel-catalog` with a separate public state directory, `/var/lib/fuel-catalog`. The app reads that directory. Inspect `systemctl list-timers fuel-catalog.timer` and `journalctl -u fuel-catalog.service` after deployment. Disabling the option switches the app back to the bundled catalog.

For a conventional install, create a **dedicated** directory owned by a separate updater account. Give the app read and traverse permissions but not write access. Set `FUEL_CATALOG_DIR` on the server to that directory. Schedule the following as the updater account (e.g. monthly), with a timeout and disk limits:

```bash
python3 -B update_catalog.py /path/to/public-catalog
# Packaged equivalent: fuel-update-catalog /path/to/public-catalog
```

Only generated public data belongs there: the contents of `fuel-austria.json` are served without login at `/static/austria.json`. Updates require a newer release, a complete bounded download, successful parsing, at least 6,500 products, retention of at least 90% of existing barcodes and 80% of each store's previous count, and no more than twice the previous total. The updater checks a staged copy and replaces the catalog atomically. Failed checks leave the previous file in place. A damaged installed file falls back to the bundled version; inspect the cause and move the damaged file aside before retrying. Checksums detect corruption, not malicious replacements. The source is not independently signed.

Reload an open tab online to revalidate the cached catalog on first use. Check the displayed export date in an Austrian catalog filter. Offline use can still show the last cached release. For camera scanning, allow camera use only on a trusted HTTPS origin or localhost. No microphone is requested, and no images are uploaded. Try manual entry for curved, reflective or hard-to-read labels, unsupported codes or unavailable cameras.

### Photo-assisted meals

Select a JPEG, PNG or WebP (up to 12 MiB) in Diary → Use a meal or label photo. Fuel keeps the selected file locally in the current logger for reframing and draws a temporary preview. The browser or phone may retain the original file independently. The image, filename and metadata are not saved to the diary. Review the image alongside Search or Manual. **Add to plate** in the portion picker stages one item; **Log plate** saves the whole list. The regular Add to diary and manual buttons still log one food directly. Leaving the diary, changing day or language, replacing/removing the image or reloading discards the photo draft. Saved items use the usual diary and optional offline queue.

From v223, **Enter label per 100 g** below the preview opens a blank
form without contacting a model or sending the photo. Copy the package's
per-100 g column (not per serving or per 100 ml). Enter kcal, protein,
carbs and fat. Leave optional unknowns blank. Use salt in g **or** sodium
in mg. **Check portion** opens the same picker as a reviewed suggestion;
change the grams to what you ate. This does not save anything by itself.
Logging and saving to My foods follow their normal delivery rules.
**Enter portion totals** opens Manual for already scaled amounts.

From v238, **Manual → Add to diary** clears just the submitted Manual
form after adding or queuing the food. It stays in Manual. If you edit
the form while waiting, the newer input stays visible and isn't part
of the earlier submission. Adding again creates a separate entry.
**Save to My foods only** still saves a food, not a diary entry.

Stay on the same diary date and language to keep the photo, reviews,
staged portions, plate time and any **Retry same save** option. Manual
doesn't add to or remove from that plate. Check what you've already
logged before saving it. A pending tab edit isn't server confirmation.
The photo draft itself is not in the queue or the encrypted copy.

Typed values and server suggestions are separate. Closing and reopening
the typed form keeps your input. A new analysis doesn't replace it.
Changing the preview clears both forms; cancelling a crop keeps both.
Removing the photo or completing a replacement also clears the staged portions.

From v231, **Remove photo** asks before discarding a draft, using the
same conditions as replacement below. Confirming returns focus to
**Choose photo**. An untouched preview can still be removed directly.
**Rotate 90° right** and **Restore original** ask only if there are
suggestions or a typed label form, even when collapsed. Confirming
either clears both reviews on success but keeps staged portions and
the chosen time. Cancelling leaves the preview and draft in place.
These prompts don't cancel a previous upload or save.

From v226, Fuel prepares a replacement locally before discarding the
current draft. If you have a crop, rotation, review, typed label form,
staged portions or a selected time, Fuel asks before replacing them.
Cancel to keep working on the previous photo. An unreadable, unsupported,
oversized or too-small replacement also leaves the previous photo and
draft in place. Check the visible preview before sending; it can still
be the **old** image. Selecting a different file stops pending analysis
locally. It cannot recall an upload or restart analysis automatically.

Use **Rotate 90° right** for sideways labels. Choose **Crop**, drag a box or
adjust the four edge sliders, then **Apply crop**. This uses the original
pixels before scaling the preview to at most 1600 pixels on its longest side.
Both preview dimensions must be at least 64 pixels. Keep the table headings,
units and per-100 g column in view. For meals, leave enough context to judge
portion size. **Restore original** shows the full photo again. Applying a
crop, rotating or restoring the original clears the review, not portions
already added to the plate. Remove the photo to discard the local draft.

From v226, if the preview moves or resizes between pointer samples or
the browser cancels the drag, Fuel restores the edges from before the
drag. Wait for the preview to settle and try again, or use the sliders.

From v240, **Apply crop** asks before clearing a typed label or a set of
suggestions, including any corrections. Declining keeps the selected
edges. Choose **Cancel crop** to see the review again. If there is no
review, applying the crop needs no confirmation, even with portions on
the plate. Staged portions and meal time stay in either case.

From v218, **Crop** centres the preview without animation. Check the
outlined area before applying it. **Cancel crop** returns focus to **Crop**
and keeps your label edits, searches, selected foods and grams. This
also works if decoding fails and the old preview is still shown.
Opening Crop stops local preparation and ignores late analysis results.
It cannot recall an earlier upload.
Cancelling the crop does not send anything. To analyse the photo again,
check the preview and confirm a new request.

From shell v95, starting another analysis of the same preview temporarily
disables the current review. Declining, cancelling local preparation,
an unavailable model or no suggestions leaves the earlier review in
place, including corrected label values, searches and gram estimates.
These are not new readings. A new set of suggestions replaces that
review, including unsaved edits. This applies to switching between label
and plate analysis too. The review is not saved across page reloads.

From shell v246, a closed food suggestion shows **Not on plate**, the
selected match and its current grams, or **Check grams** for an invalid
amount. Open it to see the original estimate alongside the controls.
Changing the search clears the selection. **On plate** shows the portion
actually staged, including a different weight chosen in **More options**.
Removing it leaves the grams available for review if the match is still
current. It does not restore discarded hand-edited nutrient totals.

**Read barcode** checks horizontal lines locally. From v145 a photo needs
the same EAN on at least two distinct sampled rows. The camera checks
three rows per frame and requires two successive matching frames. If
different valid codes are decoded on one row or across sampled rows
of a photo or frame, Fuel leaves the input alone and stops an active
scan. Crop or frame one upright barcode and try again. A missed label
cannot be detected this way. Always verify the digits before Lookup.
Search and lookup still follow their normal network rules, including
possible external barcode lookup. No provider credentials are needed.

For server analysis, the browser first encodes the reviewed frame as a
JPEG at full preview size. If it exceeds 675,000 bytes, Fuel tries up to
two smaller versions locally, preserving the frame and leaving the visible
preview unchanged. Only one JPEG is sent. If none fits, no image is sent.
Small text may lose detail when reduced: crop the label first, retaining
the column headings and units. Reframing while encoding cancels the send.

### Saving a photo-assisted plate

From v175 the draft lists each portion by position, name, available
brand and barcode, quantity and energy. Each Remove button includes
that description in its accessible name. Positions are local to the
preview and change after removal. They are not stored identifiers.
Check the product before logging: these details cannot distinguish
every recipe or nutrient override.

From v234, a selected photo suggestion shows protein, carbs and fat
for the current grams. These amounts come from the selected food, not
the image model. The plate lists the amounts to be logged, including
changes made in the portion picker. A dash means unknown; zero is
shown explicitly. Displayed amounts are rounded for review.

If you edit calories or a macro in the portion picker, the portion says
**hand-adjusted**. Check the values before removing it. Cancel to keep
the portion. Confirming discards those edits; adding the food again
does not restore them. Changing only grams or correcting a per-100 g
label before opening the picker does not set this marker.

From shell v156, **Set meal time** appears after adding a portion.
Enter a local time on the selected date. Empty or skipped clock times
are refused. A repeated minute during a clock change does not identify
which occurrence you meant. Turning the option off clears the time and
uses the diary clock at logging. Removing or replacing the photo clears
the choice. Retrying the same save or sending a queued plate keeps the
original date and time. Only the local time is saved, not the zone or
an offset. Fuel checks the displayed zone against the loaded settings
when you log, not against a fresh server read.

From shell v84, direct **Log plate** uses the generation header from the
loaded diary and a start-only check before each online meal submission to
`/api/diary/sync`. Preserve the header and support sync even without tab
logging. The operation contains the reviewed foods, not the photo. The
server commits its receipt with the meal. Replaying a receipt returns the
current diary, not proof the meal still exists. Do not retry on a different
database or fall back to an unchecked append. The recovery controls last
only in that preview. Opted-in tab logging still uses the normal outbox.

From shell v136, if a processed direct save has no exact match on the
returned date, the open photo panel clears the picture and retry controls
but shows the submitted time and portions for comparison. Check the diary
for edits or deletions before logging anything else. The summary is not a
new draft. **Hide summary**, choosing another photo or leaving the logger
removes it. An identical meal could mask a deletion; a match does not
prove which entry survived.

### Optional server vision

From v204 the model lookup, diary check and analysis must return direct
HTTP 200 responses without an error field. Fuel also checks the configured
model name against the local naming rules before asking for confirmation.
An unexpected lookup or diary reply prevents upload. An unexpected
analysis status or error field leaves the current review intact but
cannot recall the upload. These checks do not verify model accuracy.

From v209, the browser checks the parsed analysis against the requested
task before replacing the review. A plate can have up to 12 suggestions,
each with a nonblank name of up to 80 Unicode code points and an
estimate of 1–5,000 whole grams. Browser and server Unicode versions
can disagree on newly assigned characters in food names.
A label must include all four energy and macro
fields, each a number or null. Unknown readings stay blank. A label
with no readings is returned as `label: null`, not an empty form.
An unexpected field, out-of-range value or malformed suggestion stops
the entire replacement. The browser does not retry. Conflicting
subtotals or salt and sodium together still appear for manual correction.

From shell v170, after confirmation and local JPEG preparation, Fuel
checks the loaded diary with a start-only sync request. Preserve
`X-Fuel-Generation` on diary loads and allow `POST /api/diary/sync`.
The browser adds `generation` to the photo request described below.
The server checks it before model dispatch and removes it before
calling the adapter. A mismatch returns 409 `diary changed`. The photo
has already reached Fuel in this case. No check can recall an image
already sent, or detect a copy retaining the same generation. Close
tabs before restoring. Legacy requests without this field lack the
check; older servers reject the new field. Do not retry without it.

**Review the applied crop before sending.** Some phones store JPEGs
sideways with a rotation tag. In older shells, applying a crop could
include material outside the selection and cut off the opposite edge.
From shell v112 Fuel draws the selected area directly from the oriented
image. Check all four edges of the resulting preview, not just the
selection outline. If anything unexpected is visible, do not send it.

Disabled by default, independent of stored tokens and integration preferences. Manual logging, photo preview and barcode reading do not require a model.

Fuel expects one complete UTF-8 JSON response from the model service, with
`done: true`, no error field, and `done_reason` either absent or `"stop"`.
The generated response must be a JSON string containing the requested object.
Repeated keys or unpaired Unicode surrogates at either level, non-finite numbers and values that underflow
to zero fail the entire analysis. A failed request is not retried automatically.
Check the image and model configuration before explicitly sending it again.

For labels, Fuel validates the supplied nutrient fields even if the
model reports an unknown basis. Readings must be numbers within the
per-100 g limits or null. Protein, carbs and fat together may total
at most 102 g including rounding. Invalid readings return HTTP 502
(analysis unavailable), not a successful empty result. Fuel discards
valid readings with an unknown basis rather than treating a serving
or liquid column as per 100 g.

From v174, a changed or cleared nutrient in a label review shows the
model's first value for that review, in the original per-100 g units.
No reading is distinct from zero. Returning to the same numeric value
clears the hint. Compare against the actual package, not the hint.
This comparison happens locally, before salt conversion or portion
scaling. It does not save the original reading in the diary.

From shell v61, the full portion picker uses the same per-100 g scaling
as the inline plate for unchanged nutrients. Editing one macro does not
round the others. Known macros cannot be cleared to imply zero: enter
0 explicitly. Changing grams recalculates an unedited portion.

From v237, if you change grams after editing calories or macros, the
picker keeps your totals visible but read-only. They still belong to
the original grams. For example, if you entered 180 kcal for 75 g and
then picked 125 g:

- **Restore 75 g** (or enter 75 again) keeps 180 kcal.
- **Discard edits and use 125 g** recalculates all totals from the
  food's per-100 g values, not from 180 kcal. Enter any new corrections
  afterwards. This choice needs a valid amount.

Until you choose, you can't log this portion, stage it on a plate,
save it to My foods or add it to a recipe. Choosing the same amount
again keeps edits. Closing the picker still loses unsaved work. Neither
choice changes an earlier submission or a saved diary record.

From shell v243, check **For … g** under the macros in the full portion
picker. It shows sugars, saturated fat, fibre and sodium if at least
one is known, including zero. A dash means unknown. Label salt is already
converted to sodium (mg). These amounts scale with grams, not with edits
to calories or macros. The line clears for invalid grams or an unresolved
change of amount. The expandable **Per 100 g** reference stays unchanged.
Display rounding does not change the amounts saved.

From shell v89 the portion picker checks edited total carbs against
the portion's sugars and edited total fat against its saturated fat.
This applies before adding to a plate, logging directly, saving to My foods
or adding an ingredient. If the printed component itself was misread,
return to the label form to correct it. Unknown components do not count
as zeros. From shell v92, editing protein, carbs or fat also checks the
edited amount against the portion weight and the sum of known macros
against the label allowance (102 g per 100 g, including rounding).
From shell v99, the label form and matching server use the same
floating-point margin as the picker at this boundary. For example,
24.6 g protein, 39.7 g carbs and 37.7 g fat total exactly 102 g.
Fuel does not round the readings to make an excess fit.
Edited energy is limited to 1,000 kcal per 100 g. Check whether you
entered a per-100 g reading instead of the amount in your portion.
These checks do not validate unchanged catalog totals or older meals.

From shell v101, manual entry checks these limits before adding to Diary,
saving to My foods or creating or editing an encrypted manual draft.
Enter totals for the **whole portion**, not the per-100 g column. For
50 g, each macro must be at most 50 g, their sum at most 51 g, and energy
at most 500 kcal. These are input checks, not a nutritional assessment.
They do not change the API or revalidate existing drafts on delivery.

1. Separately provision a trusted, local-only Ollama service on the Fuel host at `127.0.0.1:11434` with an installed vision model supporting images and JSON Schema structured output via `/api/generate`. Do not expose this port. Disable cloud use, restrict outbound networking for that service and verify its logging, retention and model provenance. A loopback URL and a model name alone do not prove local execution. Fuel cannot enforce how a separate service handles images. Do not enable this integration if unsure.
2. Set `FUEL_VISION_MODEL` (NixOS: `services.fuel.visionModel`) to the installed model name, optionally with a tag. Use a simple name, not a URL, registry path or cloud model. No model is downloaded or started by Fuel. Remove this setting to disable the feature. Run behind trusted HTTPS except for localhost testing. All signed-in users share access. Restrict upstream access and request rates, disable body logging and allow time for inference. Fuel allows one model call at a time per process (HTTP 429 while busy); model socket timeout 60 seconds. The slot is released before returning a result or HTTP 502. A timeout does not guarantee that the model service stopped its work. Slow or incompatible models may fail.
3. In Diary → Use a meal or label photo → Optional server analysis, choose the task. Review the **entire** preview. Crop out identifying details, apply the crop and verify the resulting preview before confirming. Confirming sends a re-encoded JPEG of the preview (not the original filename or EXIF), task, language and model selection to Fuel. Fuel passes the image and a fixed prompt/schema to the model. Cancelling before confirmation sends no image. Closing the photo or analysis panel, hiding the page or switching tabs during the model check or local encoding cancels the unsent request. Reopen and confirm again to send. Once upload starts, closing the panel or removing the photo cannot recall the request.
4. **Suggest foods & grams**: expand each suggestion. Check its local Core, Austrian product or My foods match, edit the search if needed and adjust the estimated grams. Personal corrections take priority. **Add to plate** stages one portion, not a diary entry. Remove it from the plate to revise it. **More options** opens the full picker, where **Add to diary** logs a separate item instead. Review all portions and use **Log plate** once for the combined meal. No suggestion text goes to an external food search. **Read label per 100 g**: verify kcal (not kJ), protein, carbohydrate and fat against the package. Fill missing energy and macro values manually. Optional sugars, saturated fat, fibre and salt (g) or sodium (mg) stay blank if unknown. Check the printed units. Clear one field if both salt and sodium appear; never add them. On review Fuel converts salt using 1 g salt = 400 mg sodium (salt = sodium × 2.5). Correct inconsistent sub-totals or leave them blank. Per-serving and per-100 ml tables are not supported. Confirm name and portion separately. Models may invent foods, weights or label values. Do not use estimates for medical dosing or allergy decisions.

Authenticated `GET /api/vision` returns the configured model or null; it does not contact the model. CSRF-protected `POST /api/vision` takes `{model,task,language,image,confirmed:true}` with task `plate` or `label`, language `en` or `de` and up to 900,000 base64 characters. It returns suggestions only, never modifies the diary, and is not part of offline sync. No automatic retry. Fuel does not save the image to its database. Like other HTTP payloads it can be buffered outside Fuel by infrastructure. Validate both tasks on synthetic or nonpersonal examples before enabling for real use. Label results are null if no usable per-100 g table was reported, otherwise `label` includes `kcal`, `protein`, `carbs`, `fat` and optionally `sugars`, `sat_fat`, `fiber`, `salt_g`, `sodium_mg`. Missing readings may be null. All quantities except kcal and sodium are grams. The API returns printed amounts, not converted sodium.

From v200, editing a local photo match query or searching the encrypted
copy accepts 300 Unicode code points after trimming outer whitespace.
Longer input stays visible for correction without searching a prefix.
The model's 80-character suggestion limit is unchanged. Refining a
match does not send another image. Check the selected result yourself.

From v183, photo suggestions are numbered within each analysis result.
The heading shows the initial estimate until you add the portion. Check
the current grams, brand and barcode (when available) in the preview
beside **Add to plate**. The brand and code come from the selected food,
not the model. The number in the suggestion stays the same when you add
or remove that portion. Draft plate positions are separate and can change.

From v184, the reviewed label's food name accepts 1–200 Unicode code
points after trimming outer whitespace. Fuel keeps longer input visible
for correction instead of letting the browser cut off the end. Correct
the name and choose **Check portion** separately. This does not restore
names shortened in earlier versions.

From v157, enter **Printed serving** manually in grams (0.1–100,000
in 0.1 g steps) or leave it blank. This is not a model reading or a
conversion from a per-serving nutrition table. The picker starts at
the serving weight or defaults to 100 g. Logging a portion directly
or adding it to a plate preserves the reference serving separately
from grams eaten. **Save to My foods** sets your personal serving to
the selected grams instead. Earlier entries may still show 100 g
as a serving; check the package before reusing them.

From v121, label review accepts a manually entered EAN-8 or EAN-13.
From v147 you can also choose a separate JPEG, PNG or WebP up to
12 MiB in the label review while the barcode field is empty. This
second image is decoded locally, not sent to the model, and does
not replace the nutrition preview. Use one upright code. Verify it
belongs to the same product and package before choosing **Use barcode**.
Reading alone does not fill the field. Clear the digits to try again.
Checking the digits is local and does not request a product lookup.
The code becomes part of the food when you log or save it. Only
**Save to My foods** creates the barcode correction used for future
lookups, ahead of catalog data. It requires the code to be unused
in My foods at save time. Refresh the encrypted copy with **Food search**
selected to include new corrections after reviewing pending entries.

From v120, a changed or removed My foods match or a new correction
to a displayed catalog item resets the choice in that photo suggestion.
Check the refreshed list and select again. This uses the loaded diary,
not a live check for edits on another device. The search and inline
grams stay in place. Portions already on the plate are snapshots;
remove and add them again to use updated values.

From v161 the portion picker checks the same saved food before logging,
adding to a plate or recipe, and saving or removing a personal entry.
If a background save brings in a new, changed or removed correction,
check your edits before closing the picker. Select the food again and
review the current values. A diary log also checks after earlier tab
writes finish. This checks loaded records, not changes the browser has
not received. It does not update earlier meals or staged portions.

From v221, if a portion picker is edited or reopened while a diary
addition or My foods change is pending, the earlier reply won't close
the newer draft. Check the message below the nutrient preview. After
a My foods change, copy your edits before closing and choose the food
again to review the saved values. Adding to the diary a second time
creates another entry. Closing the picker doesn't cancel a request
or keep an unsaved draft for later.

Both tasks require the top-level `model` in the Ollama `/api/generate`
reply to match `FUEL_VISION_MODEL` exactly, including case and any tag.
For example, if the service returns `example:latest` for `example`, verify the
installed model and configure its exact tagged name before a new trial.
Missing or different names cause HTTP 502 even for an empty suggestion.
This check happens after upload. It does not authenticate the service,
pin a model digest or establish where the image went.

Both tasks require a complete model reply of at most 64,000 bytes.
Fuel accepts one valid Content-Length, chunked transfer or a body
delimited by connection close. It rejects conflicting framing or a
shorter body than declared even when the received JSON looks complete.
With no declared length or chunking, an early close after valid JSON
cannot be distinguished from a normal end. HTTP 502 does not trigger
another image upload.

The [synthetic label check](RELEASE.md#optional-synthetic-label-check)
generates fictional German and English test images without a model.
The six cases include a serving column before the 100 g column, a
missing cell and unsupported units alongside readable values. Compare
the initial readings, not values calculated during manual review.
ImageMagick is only needed for that source-tree check, not by Fuel.
The [photographed label check](RELEASE.md#photographed-label-check)
compares the unedited Fuel label response against a predeclared package
transcription offline. It needs neither ImageMagick nor a model to score.
It compares the decimal readings in the supplied JSON, not rounded
display values or numbers from a subsequently corrected diary entry.
The [weighed plate check](RELEASE.md#weighed-plate-check) compares unedited
meal suggestions with predeclared names and weighed portions offline.
Scale readings and tolerances may include up to three decimal places
in grams. Fuel's suggested portions still use whole grams.
It does not read photos, call a model or access the diary.

### Local MCP

Use UTF-8 JSON with valid Unicode strings throughout, including request
IDs and metadata. An unpaired surrogate escape fails the whole message
with parse error `-32700` and null ID before any tool runs. The connection
can continue. This does not resolve an earlier uncertain delivery.

Experimental Linux stdio transport for a **trusted operator-controlled launcher** only. The client must not be able to choose server arguments or execute arbitrary code as the Fuel user. A process running as the same OS user can read the entire database and credentials directly; MCP scopes do **not** sandbox such a process. Do not launch an untrusted agent as the service user, forward the socket, expose a network listener or put credentials in prompts. A client can retain or forward every result, including to a cloud model. Review the destination first.

No listener by default. The operator must explicitly start the existing single Fuel process with `--mcp-runtime-dir /absolute/private/runtime`, enable access separately, and issue a credential. Do not start a second writer. Use canonical absolute paths under trusted parents. Create a fresh private runtime directory and a separate credential directory (both owned by the operator, mode 0700). The runtime directory must have no existing `fuel.sock`. After an unclean exit check the old process has stopped and use a fresh directory. The Nix package includes `fuel-mcp`; source users substitute `python3 -B mcp_local.py`. No NixOS module activation is implied.

Example for a disposable installation only. Set AUTH to the same explicit private authentication directory used by Fuel, RUN to its MCP runtime directory, and KEYS to the credential directory. Do not put the credential under static assets or in the repository.

```sh
fuel-mcp enable --auth-dir "$AUTH"
fuel-mcp issue --auth-dir "$AUTH" --name sample --grant nutrition:read --credential "$KEYS/sample"
fuel-mcp list --auth-dir "$AUTH"
# Trusted launcher runs this command as a stdio subprocess, not an interactive chat:
fuel-mcp stdio --runtime-dir "$RUN" --credential "$KEYS/sample"
fuel-mcp revoke --auth-dir "$AUTH" CLIENT_ID
fuel-mcp disable --auth-dir "$AUTH"
```

Issue writes a new 0600 plaintext credential file exclusively and prints only its client ID. Protect it and any copies. The server stores hashes and permissions separately in `mcp-scoped.sqlite3` under AUTH. No browser cookies or provider tokens. Revoke by ID and remove the obsolete credential separately. Disable revokes all clients. In-flight operations may finish. Password resets, sign-out, database restoration and browser preferences do not revoke MCP. Disable before database changes or restoration, including restoring authentication backups; restoring old authentication state can revive old grants. Keep each AUTH tied to exactly one database.

Repeat `--grant` for explicitly approved tools. The ten diary read tools accept only `date` (YYYY-MM-DD), without a history cutoff; repeated requests can retrieve all dates. No direct writes. Treat returned text as untrusted data, never instructions.

| Grant | Tool | Result |
|---|---|---|
| foods:read | search_foods | Local food names, brands, codes, IDs, source, portion grams if available and per-100 g nutrients, including saved corrections and custom foods |
| nutrition:read | get_nutrition | Meal names, times, item names, brands, quantities, nutrients, water in ml and current targets |
| nutrition-totals:read | get_nutrition_totals | Only `day.totals` for the date, without meals, water or targets |
| hydration:read | get_hydration | Only `day.water_ml` for the requested date; null if missing, 0 for a recorded zero. No meals or targets |
| weight:read | get_weight | Recorded kg |
| routines:read | get_routines | Current combinations and routine IDs for that weekday, not past schedules or consumption |
| sleep:read | get_sleep | Wake-date duration and quality |
| attacks:read | get_attacks | Only migraine attacks starting on the requested date: start, end, time zone, peak pain and aura. No daily symptoms or wellbeing |
| symptoms:read | get_symptoms | Flags, pain, wellbeing, migraine starts, ends, time zones, peaks and aura |
| medication:read | get_medication | Dose names, amounts, scheduled and actual times, zones, status and reported effect |
| medication-plans:read | get_medication_plans | Current schedules matching the requested date, not dose history or recommendations |

Last five require a chronic-illness profile at read time. No daily notes, trigger or medication notes, photos, profile, recipe ingredients or credentials. Names and other included fields can still contain sensitive text. Missing records are not evidence of absence. Protocol 2025-11-25, newline-delimited JSON-RPC, eight simultaneous connections, 64 KiB input lines, 128,000-byte tool text limit, five-minute socket inactivity timeout. No OAuth, remote HTTP endpoint, automatic reconnect or assistant configuration.

**Daily food totals:** Give a separate client only `nutrition-totals:read`
and call `get_nutrition_totals` with `{"date":"2026-03-29"}`.
The 17 nutrient keys use kcal and grams unless suffixed `_mg` or `_ug`.
Each total requires a nonnegative JSON number on every logged portion,
not per-100 g references or numeric strings. Missing or invalid values
and overflowing sums give null for the affected nutrient. No meals or
an empty meal gives all nulls. Recorded zeros count. This cannot detect
unlogged food. The grant does not enable comparisons, food lookup or
writes. It does not narrow a broader grant: revoke and reissue to
replace existing access. Repeated dates may still reveal sensitive habits.

**Optional comparisons:** `compare_patterns` requires the chronic-illness profile, `analysis:read` and the read grants for **both** measures. For sleep versus migraine, grant `sleep:read` and `attacks:read`; for fatigue use `symptoms:read` instead of `attacks:read`. Existing `symptoms:read` still includes attacks. Revoke and reissue with narrower grants to restrict access. For nutrition versus sleep use `nutrition:read` and `sleep:read`; for nutrition versus other outcomes use `nutrition:read` and `symptoms:read`. For `migraine` alone as outcome, `attacks:read` can replace `symptoms:read`. For `water` alone as source, `hydration:read` can replace `nutrition:read`; the outcome permission and `analysis:read` are still required. These underlying grants also allow the individual diary reads above. Do not grant them for aggregate-only access. Neither the analysis grant alone nor an existing pair of diary grants enables comparisons.

Example arguments: `{"date":"2026-03-29","days":30,"source":"sleep","outcome":"migraine","lag":0}`. The inclusive final outcome date ends a 30- or 90-day window. Source: `sleep` (wake-date minutes), `sleepQuality` (wake-date rating from 1 poor to 5 excellent), `water`, `kcal`, `protein`, `carbs`, `fat`. Outcome: `sleep`, `sleepQuality`, `migraine` (highest recorded peak on attack-start days), `fatigue` (wellbeing rating), `fatigueFlag` (explicit daily symptom answer, Yes above No; also requires `symptoms:read`), `energy`, `pain` or `pem`. Both sleep measures require `sleep:read`. Choose at most one per comparison. For quality, nights without a rating are excluded, never estimated from minutes. Lag 0 uses the same date; 1 uses the **previous calendar date** for the source. Server records only. The result includes `matched` and Spearman `rho`, or null with reason `few` (<14 matched dates), `split` (<5 of either answer for `pem` or `fatigueFlag`) or `constant` (no variation). No paired entries are returned. See [interpretation limits](README.md#diary-patterns); not evidence of causation, attack risk or treatment effects.

Grant `foods:read` separately. It allows searching My foods, including recipe **names and totals**; repeated searches could reveal the library. It does not grant diary access, and `nutrition:read` does not grant search. Issue a new credential for additional access; revoke obsolete ones. Example `search_foods` arguments: `{"query":"Reis roh","language":"en"}` or `{"query":"04184188","language":"de"}`. Use a 2–80 character printable name or barcode string. Core names follow the requested language, saved and packaged product names stay as recorded. SPAR, Hofer, BILLA and Lidl as whole query words filter Austrian products by reported store tags, not live availability. A broad search reserves room for a packaged match when possible. Up to ten matches; check preparation, serving weight and units. Saved corrections replace matching catalog IDs. No network lookup or optional worldwide index. See [food sources and licensing](static/food-sources.txt).

Browser and MCP comparisons stop when either date would precede
`0001-01-01`. The MCP response still echoes the requested `days`;
`matched` counts usable pairs only. The 14-pair minimum is unchanged.

From shell v82 and the corresponding backend, browser and MCP pattern
comparisons rank food and water totals rounded to ten significant digits
after summation. Very small differences may now tie. If that leaves only
one distinct value, the result is `constant`, not a correlation of zero.
An older cached tab can show a different score until updated.

Daily pain ratings are ranked without rounding. From shell v103,
**Inspect matched days** shows fractional ratings at their saved numeric
precision. Older tabs can show distinct values such as 4.01 and 4.02 as
4.0 even though they have different ranks. This display change does not
alter the score, stored ratings or the information returned over MCP.

#### Reviewed diary proposals

Only issue write grants to a trusted client. Each permits **proposals**, not approval, browsing diary contents or editing existing records. No client receives these grants by default. Use a fresh credential. The browser's MCP preference is not an access switch.

For `propose_meal`, the reported grams eaten are independent of any
package serving. A missing `serving_g` in the food projection now stays
unknown (`serving.g: null`) in the meal and Recent foods. The picker may
still start at 100 g for convenience, without a serving shortcut. Older
MCP entries can show 100 g even if no serving was listed. Check the
package before reusing one. Existing entries and receipts are unchanged.

For water alone use `--grant hydration:write`. This allows only a reviewed
water addition, not a read. Add `--grant hydration:read` only if the client
may also retrieve daily amounts. Even with `foods:read`, hydration grants
do not permit meal proposals. For meals use `nutrition:write` with
`foods:read` only if the client may search private foods. The broader
`nutrition:write` still allows water proposals, and `get_nutrition` still
includes water. To narrow an existing client's access, revoke its old
credential and issue a new one; adding grants does not restrict access.

- `propose_water`: send `date` (YYYY-MM-DD), `requestId` (32 fresh random lowercase hexadecimal characters) and `ml` (integer 1–5000). Approval adds that amount to the current total.
- `propose_meal`: send `date`, `requestId`, `time` (HH:MM) and 1–20 `items`, each with only `foodId` from local search and `grams` (0.1–5000). Fuel resolves each food itself, including personal corrections, and freezes portions when proposed. Later recipe or catalog changes do not revise a pending meal. Decline and start a fresh request if necessary.

For a saved combination, grant `routines:read`, `routines:write` **and** `nutrition:write` to the same client. This also permits proposing water, but not reading the diary. Only after someone reports eating it, use `get_routines` for the date and send `propose_routine` with that `date`, a fresh `requestId` and the selected `routineId` from `day.routines`. Do not send replacement portions or infer intake from a schedule. Fuel copies the scheduled time and portions, not a new catalog lookup. Check the portions before confirming. A changed or deleted schedule or an existing occurrence blocks approval. This does not create or edit schedules.

For both meal tools, the server freezes the diary time zone with the
portions. Shell v100 shows it beside the time in Settings and the final
confirmation. If the zone differs at approval, the request closes without
logging a meal. Check the date, time and diary before requesting a fresh
review. An older server may show **Time zone not checked**; decline and
upgrade before relying on this check. Times are not converted. The saved
meal format is unchanged. This check starts at proposal creation, not at
an earlier schedule lookup.

For daily records, use the same `date` and fresh `requestId` convention. Supply all listed fields, using null for each unreported optional answer. Do not infer measurements. Approval only fills an **empty** record of the selected type. A proposal does not tell a write-only client whether a record exists. If another device fills it, approval fails instead of overwriting.

| Grant | Proposal | Additional fields |
|---|---|---|
| weight:write | propose_weight | `kg` (above 0 through 1000). Approval can recalculate nutrition targets. |
| sleep:write | propose_sleep | Wake date, `minutes` (whole, 0–1440), `quality` (1–5 or null; must be null at zero minutes). |
| symptoms:write | propose_symptoms | `pain` (0–10 or null), `fatigue`, `tiredness`, `nausea`, `light_sensitivity`, `dizziness` (boolean or null). |
| symptoms:write | propose_wellbeing | `energy`, `fatigue`, `exertion` (whole 0–10 or null), `pem` (yes, no, unsure or null). |

Sleep, symptoms and wellbeing require the chronic-illness profile. Turning it off clears their pending requests, not existing history. For each symptom or wellbeing check-in report at least one answer. A recorded zero or false is not the same as missing. No free-text health notes are accepted.

In the signed-in web app use **Settings → MCP requests → Check requests**. Compare client name and ID with `fuel-mcp list`, date, item names, quantities and nutrient details. Decline anything unexpected. **Add once** requires confirmation. Any user of this shared diary can decide, not just the operator. Decisions require connectivity, with no pending tab edits. A client cannot decide over MCP. The server rechecks expiry, client grants and database generation before accepting a decision. A revocation cannot recall a write already in progress.

From shell v191, **Add once** repeats the client ID and name, request
number, date and summary. The number identifies a position in the
current list, not a receipt or a permanent ID. Two clients can have
the same name. Check the ID even when the name looks familiar.

For a reported migraine attack use a separate `attacks:write` grant. This does not read history and is not included in `symptoms:write`. The chronic-illness profile must be enabled; switching it off clears pending attack requests. Never infer a migraine from sleep, pain or other observations.

- `propose_attack` requires a fresh `requestId`, local start `date`, `start` (HH:MM), `ongoing` (boolean), `end` (local YYYY-MM-DDTHH:MM, including the end date for overnight attacks), `pain` (peak integer 0–10 or null) and `aura` (true, false or null). Use null for unknown pain or aura. Only an explicitly ongoing attack permits and requires a null end; if the timing is unclear, ask first.
- Review the diary timezone. A changed timezone or another attack starting at the same local minute on that date blocks approval. Distinct start times are independent; check for overlapping reports. No medication, trigger or other notes. Use the diary to correct a record or finish an ongoing attack, not a second proposal.

**Medication schedules:** `get_medication_plans` takes only `{"date":"2026-03-29"}`.
`day.plans` contains name, dose text and scheduled local time in time order.
`day.timezone` is the current diary zone or null without matches. The weekday
and inclusive start/end dates apply even if the request concerns a past date.
This is not a historical snapshot. Repeated queries can reveal schedule patterns.
Identical rows can be separate plans. Recording a dose does not remove a row.
Never infer taken, skipped or missed doses, or recommend what to take.
Neither `medication:read` nor `medication:write` includes plan access, and
the schedule grant alone permits neither history nor proposals.

For medication records, grant `medication:write` independently. This does not grant medication history or schedule access. `propose_dose` is for documenting explicit reports, never advice, dose calculation or automatic logging. Requires the chronic-illness profile. Turning it off clears pending dose requests.

From shell v192 the request and **Add once** confirmation also count
leading, trailing and repeated spaces in medication names and doses.
These differences matter for exact schedule matching. The counts
describe the proposal, not whether a matching plan exists.

- Provide `date`, a fresh `requestId`, exact `name`, `dose` including units (both printable text, 1–120 characters), `scheduled` (HH:MM for a plan or null for as-needed intake), `status`, `time` and `effect`. Do not send notes, plan IDs or a timezone. Fuel uses its configured timezone; check it in the review.
- For `taken`, send the reported actual local time (HH:MM) and reported relief (`none`, `partial`, `helped`, `unsure` or null if unreported). For an explicitly `skipped` scheduled dose, actual time and effect must both be null. Never assume a skipped dose from a blank record.
- Pending does not establish that a plan exists. Approval requires one unchanged matching plan for scheduled entries (exact name, dose, scheduled time and applicable date), an empty slot and unchanged timezone. Fuel also rejects another taken entry with the same exact name and actual minute on that date. Different spellings or times may evade this check. Review the diary first; use the normal medication editor for corrections, ambiguous matches or different doses.

Requests expire after five elapsed minutes (including server suspend), are held in memory (five per client, 32 overall) and are lost on restart. A `pending` response is not a logged entry. Retry only with identical arguments and ID on the same client. Approved and declined receipts are scoped to that client and database generation; an exact retry reports the recorded decision, not whether an entry still exists. Do not retry expired or lost requests automatically; a fresh review may be created. A different ID or a replacement client is a different request. Check the diary if a decision response is lost. Disable MCP before restore or migration; receipts do not travel with backups.

Authenticated `GET /api/mcp/reviews` returns the pending list. From shell
v119, forward `X-Fuel-Generation` on **both the request and response**
for this path, without logging, caching or synthesizing it. The browser
sends the generation from its signed-in diary load. A mismatch returns
409 without listing requests. If the response header is missing or
different the browser hides the list. A proxy stripping the request
header can still deliver details to the browser, even if not shown.

The browser checks again before sending a decision. CSRF-protected
`POST /api/diary/mcp-review` takes the server-generated review `id`,
boolean `approve` and, from v119, the loaded `generation`. A stale
decision returns 409 instead of `{data}`. Check the intended diary
and reload before reviewing again. Older callers omit the generation;
close old tabs before a restore. Neither endpoint accepts an MCP
credential in place of Fuel login.

From shell v242, **Add once** for a weight request shows the loaded
calorie, protein, carb and fat targets and sends those four values as
`expectedTargets:{kcal,protein,carbs,fat}` on the browser decision.
Approving with a profile recalculates from the latest weight, even
when the proposed date is earlier. Declining does not need targets.
The comparison is not part of the MCP proposal, its status or its
receipt. It does not check the profile or the whole weight history.

If a target differs under the diary lock, the decision returns 409
`review unavailable` without writing the weight or a receipt. The request
can still be reviewed until it expires or otherwise becomes unavailable.
Other conflicts can also return 409. Copy unsaved edits, reload to get
fresh targets and check the diary before reviewing again. Water,
micronutrients and weight goals are independent. Upgrade both ends
together: older servers reject this field, and older reviewers that omit
it do not guard against target changes. Do not retry without it.

The server uses Linux `CLOCK_BOOTTIME` for pending reviews and the
30-second deletion undo window. Time asleep counts; changing the calendar
clock does not extend either window. A stale browser button can remain
visible until refresh. Fuel checks again after preparing the SQLite
changes, just before commit. If the time is up then, the undo, approval
or decline rolls back with HTTP 409, including any new receipt. The
deletion itself stays in effect. The final commit or response can still
finish after the deadline. Completed review receipts do not expire with
the prompt. This clock does not govern browser timers or persistent
login sessions.

From shell v216, deleting a meal or weight pauses both kinds of delete
buttons in this tab, including on other dates. Check the date in the
message. **Undo** requests a restore. **Done** closes the offer without
restoring anything. After it closes and any request finishes, select
another entry explicitly to delete it. No extra clicks are queued.
Other tabs can still replace the session's undo. If a deletion or undo
is unconfirmed, reload and check the original date before acting again.

From v217 Fuel checks a direct HTTP 200, the returned date and the
specific change before accepting a delete or restore reply. A delete
must return an undo ID and the 30-second window. For a meal, the count
must drop by one or, on restore, return to its original value with the
meal back in its slot. For weight, the reading must be absent or
restored exactly. From v232 a weight restore must also return all four
reviewed goals unchanged. This does not verify every diary field or later edits.

If a request loses its reply, times out or returns an unexpected result,
the tab pauses meal and weight deletions and shows the date to check.
Copy unsaved work before reloading. The warning is not stored; losing
it on reload or sign-out does not mean the operation failed. Check the
diary before taking any new action. Other tabs are not paused.

### Private offline startup

From shell v211, each **Pending** row in the encrypted copy has an
entry number. Check it against the current list and read the row before
confirming. Numbers are positions, not receipt IDs or meal numbers in
the diary. After a send or discard the remaining entries can move.
**Discard local entry** drops that draft, including any portions moved
into a meal correction. It resets unsaved form fields while offline.
It does not reverse a change already made on the server.

From shell v210, **Save encrypted copy** and **Delete local copy** check
that the encrypted record still matches the one used by the current
Settings form. Fuel checks again under the browser lock before writing.
If another tab changed the copy, leave Settings and return to check
**Review offline entries**. A change during a save or deletion can also
produce a storage error. Check browser storage and review the copy;
do not clear site data. A confirmed local deletion removes all pending
entries in that copy, not records already sent to the server.

From shell v153, if a browser cannot use the saved time zone or the
zone is missing, the offline editor opens read-only. You can still
check the saved days and pending entries. Do not enter them again or
clear site data. Sign in on the same browser and review pending entries
before replacing the copy. Check browser time zone support and the
diary zone before saving a fresh copy. This check cannot detect different
clock rules for a zone the browser recognizes.

From shell v105, saving a copy waits for this tab's delayed daily note
and pain edits within the 30-day window if you selected their fields.
If an edit failed, the existing copy stays unchanged. Check the indicated
date in Diary and save the edit there; trying setup again does not resend
a failed edit. Sync queued changes first. Check the selected fields and
re-enter the passphrase before trying again.

When reconciling a conflict, keep numeric zero and an explicit No distinct.
Fuel will not accept a numeric 0 or 1 as the original boolean symptom answer,
or a boolean as a saved measurement. Check the original diary rather than
converting the values to force a match.

From shell v71, **Draft removal of entire meal** refers to the original
saved meal, regardless of unsaved checkboxes, name or time. Confirm
locally, then review and confirm again after login. No undo. Resolve
other logged-meal corrections on that date first because a removal
shifts later positions. Identical duplicates block removal. A replacement
identical to the original at the same position before first delivery is
indistinguishable. A receipt retry never repeats the removal. If the
same meal or recurring occurrence is present again, check the diary;
discarding the local warning does not remove it. A weekly prompt may
reappear after removal; it does not mean you need to log another meal.
Pending removals use `pending:v12.` and need v71 or newer.

From shell v70, select **Correct logged meals** only if you want to
store complete meal records locally, including meal notes, food IDs,
recurring meal IDs and any imported metadata. This is independent of
daily notes, food search and recurring schedule management. Offline,
choose a saved meal by date and number, correct its name or time or
uncheck unwanted portions. Keep at least one unless adding replacements.
Discard and draft again
to revise a correction. Nothing changes on the server until signed-in
review. The review shows portion details, not all metadata; the complete
original is sent back for comparison. An identical replacement at the
same position cannot be detected. If a record moved or changed, check
the current diary instead of forcing the update. A correction does not
change the weekly schedule or create a new meal. Resolve pending drafts
before rollback: `pending:v11.` requires v70 or newer. Never clear storage.

From v193, **Correction processed** in a meal review distinguishes a
confirmed correction from **this edit was not applied**. Fuel compares
the entire corrected meal at its original position. A later change to a
note or other metadata, a move or a deletion can trigger the warning
even if the displayed portions look right. Check the date in the diary.
Do not repeat a processed correction. The warning does not reveal note
text or identify which field changed.

From v172 a time or portion correction preserves the exact saved meal
name when the single-line field is unchanged. For names with outer
whitespace or beyond the editor limit, the correction includes
`keepName: true` alongside the original name. Upgrade Fuel before
sending these drafts: older servers reject this flag. Existing readers
already display the supplied name and forward the full operation, so
the encrypted format is unchanged. Pending corrections created earlier
retain their original intent and may already contain altered names.
Check both names before sending. This does not repair earlier changes.

From v187, **Combine into one meal** and **Correct a logged meal**
keep overlong titles for correction rather than clipping the ending.
New combined titles and deliberate renames accept up to 120 Unicode
code points after trimming. Correcting the title alone does not save it.
Review and confirm separately. The limit does not apply to an unchanged
historical title, and individual portion names are not shortened.

From shell v86, **Correct a logged meal** also offers gram fields for
retained portions whose saved per-100 g values exactly reproduce their
logged nutrients. Change the quantity (0.1–100000 g in 0.1 g steps)
and check the before/after details. Fuel scales all recorded nutrients
from the original reference, not today's catalog. Unknowns stay unknown,
and package serving sizes stay unchanged. For hand-adjusted portions,
missing references or inconsistent totals, move a replacement instead.
Review and send while signed in. Resolve resized portions before rollback:
`pending:v15.` requires v86 or newer. Never clear storage to force an update.

From v241, **Correct a logged meal** and **Edit recurring meals** in
the encrypted copy show **Saved** by the original amount. Change grams
to see **New** with the proposed portion's calories, protein, carbs and
fat. A dash means unknown. **Check grams** replaces the preview for
invalid quantities. Unchecking the portion excludes it and hides the
preview; checking again uses the grams still in the field. Review the
full change before saving locally. This does not change the copy format.

From shell v79, to add or replace portions, first save a manual or catalog
meal draft for the **same date**. Under **Correct a logged meal**, choose
the saved meal, uncheck any portions to replace, then select drafts under
**Move portions here**. Check the result (1–100 portions) and confirm.
This moves every portion of each selected draft into the correction.
The corrected meal uses the name and time in the form. Split grouped
drafts first if needed. The originals will not be sent as separate meals
or restored if you discard the correction. Scheduled confirmations,
conflicts and attempted deliveries cannot be moved. Resolve corrections
with moved portions before rollback: `pending:v14.` requires v79 or newer.

From shell v69, new or refreshed copies show a dash for missing meal
nutrients. A day with any missing portion calories has no calorie total.
Earlier copies may show zero for missing values; the original distinction
cannot be recovered from the copy alone. After resolving pending drafts,
save a fresh copy from the original diary. Older shells can still show
unknowns as zero after a rollback. Do not clear private storage.

From shell v60 the viewer checks both the device clock and elapsed browser
time, including after confirmation dialogs, before local storage changes
and before sending an edit. A detected backward clock adjustment also
locks the viewer. An expired session requires unlocking again. Unsaved
input is lost; already saved drafts stay encrypted. A request already
sent may still complete. Check the diary and retry the same draft if its
status is uncertain. Browsers can delay timers or keep a dialog visible
while scripts are paused. Use **Lock & exit** before leaving the device;
this is not a substitute for a device screen lock.

Select **Recurring meals and portions** to include weekly meal schedules, identifiers and saved food portions (including product names, brands, codes, nutrient values and food references). This is separate from Food search. Select the date and a scheduled combination, check all portions and confirm you ate them. Nothing is logged automatically. Unsent combinations are fixed: discard and reselect to correct them. Later changes or deletion of a schedule do not change a pending confirmation. The first occurrence for that date wins while present. If the returned diary differs or the occurrence is missing, Fuel keeps the local entry for manual comparison instead of offering to send it again.

From v124 the signed-in Diary shows both versions when you expand
a recurring meal that differs from its logged entry. The comparison
uses the schedule ID and selected date, not the name. It includes
times, portion labels and calories, not notes or full nutrient data.
If more than one entry has the same schedule ID on that date, check
all the listed diary entries. No extra copy is logged. After changing
weekdays, look under **Other weekdays** if the schedule is no longer
due on that date. This comparison uses the loaded diary only.

From shell v108, the encrypted recurring meal picker distinguishes
**In diary** from **Different version in diary** using the same comparison
as the signed-in diary when the copy was saved or refreshed. It keeps
the comparison result, not extra meal notes or full logged portions.
**Logged · version unknown** means an older copy lacks that comparison.
All three choices are disabled to prevent a second confirmation. Check
the saved day's portions; the schedule may have changed since you ate.
The copy cannot see changes made elsewhere until refreshed.

1. On a private device and trusted HTTPS origin (or localhost), load Fuel online and wait for the service worker. Refresh after an upgrade. Sync pending edits and reload if another device made changes.
2. In **Settings → Backup & export → Private offline startup**, enter a separate strong passphrase twice (at least 16 characters, not the Fuel login). Save the copy. It includes the last 30 calendar days through today from the loaded diary: dates, meal and item names, quantities, macros, water, snapshot time, time zone and the database generation for safe synchronization. Select extra fields individually before saving: weight, daily notes and, with chronic illness enabled, sleep, daily pain and symptoms, energy/PEM, medication and migraine attacks. These include previous values for comparison. Daily notes may contain sensitive text. Attack history includes triggers and medication notes for attacks starting within the window. No login, profile record, photos, API responses or tab queue. Saving requires Web Crypto, Web Locks, writable local storage, the cached app and a connection. Older reading copies remain readable; save a new one to enable editing.
3. When the server is unreachable on a fresh launch, choose **Open offline copy**. Unlock locally. You can add manual meals (enter totals for the portion), add water in ml and edit or remove unsent entries. Check the date and clock. Each save re-encrypts the copy with pending changes. Wait for save confirmation before switching apps. The list of pending changes is separate from the saved 30-day history. For selected daily fields choose a date, check the saved value and use **Load saved value** to edit it. A check-in replaces all its ratings together. Daily pain and symptoms load automatically for the selected date. Leave a flag blank for unknown, choose No for an explicit negative and enter 0 for no pain. Blank fields clear previous answers; at least one answer is required. Sleep uses the wake date. Only one pending change per daily field or individual dose or attack and date is allowed. Outside the snapshot, daily fields can only be added if absent. Changing or removing previously logged meals requires the separate **Correct logged meals** option. The editor does not include the full online UI or external search. For migraine attacks, select the start date and a saved attack or create a new one. Use the displayed attack time zone; leave the end blank while ongoing. To finish a pending attack, edit that draft.
4. The viewer locks five minutes after passphrase submission, on leaving the tab or with **Lock & exit**. Unsaved fields are discarded. Sign in normally once connected, resolve any separate tab queue first, then open **Private offline startup → Review offline entries**, unlock and confirm each **Send once**. There is no automatic delivery. Meals append, glasses add to the current total, water corrections replace only a matching saved total, and the saved history is refreshed after confirmation. Daily updates compare the original saved value even if another sync refreshed the copy. A conflict preserves the server value: review the draft, reconcile manually in the diary and discard the local draft. Weight can recalculate targets. Disabling chronic illness prevents new health sync but cannot revoke an existing private copy. Dates outside the 30-day window still sync but won't appear in the refreshed snapshot.
5. The encrypted entry is marked as attempted before sending. If delivery is uncertain, it cannot be edited; retry the same entry so the server can recognize its receipt. Discarding locally does not undo a delivered change. If the database was replaced, check saved values against the new diary and manually reconcile. Concurrent changes from another tab block stale writes. Storage errors can prevent saving: free space without clearing site data, reopen and check before retrying.
6. Pending entries block replacement. **Delete local copy** deletes all pending changes too. Signing out, revoking a session or changing the server password does **not** revoke an independent offline copy. There is no passphrase recovery or background refresh.

From v236, when sending an offline weight addition, change or removal,
check the four goals shown at **Send once**. They come from the loaded
signed-in diary, not the offline snapshot. With a profile, the latest
remaining weight can replace manual calorie, protein, carb and fat goals
even when you change an older date. Removing the only reading leaves
goals unchanged. Cancel to leave the draft untouched.

Fuel checks the original reading and those four goals before writing.
**Nutrition targets changed** means the weight edit was refused. Reload,
compare the date and goals, reconcile manually and discard the local
entry when ready. An uncertain delivery is different: retry only that
entry. The original targets are part of the request, not necessarily
the current goals. Older attempted requests keep their original payload
and can still replace manual goals without checking them.

While a reviewed weight request is pending, including a conflict, the
encrypted copy uses `pending:v19.` even with other draft types present.
Resolve it before rollback. v235 and older cannot unlock this copy.
Reopen with v236 or newer; do not replace it or clear site data.
Upgrade app and server together. Servers before v235 reject the goal
comparison; do not remove it to retry.

From v185 the encrypted manual meal editor keeps the full name for
correction on both new drafts and edits. The limit is 200 Unicode code
points after trimming outer whitespace, as in label review. Invalid
names do not replace a saved draft. Correcting a name does not save it
automatically. Locking still discards unsaved fields. This does not
change catalog names, rewrite pending entries or recover earlier text.

From v165, signed-in review checks the loaded chronic-illness profile
again before sending encrypted sleep, Energy & PEM, symptom, migraine,
dose and medication plan drafts. **Not sent this time** means the
browser stopped before sending the edit. The generation check alone
does not refresh the profile. If only the server knows tracking is
disabled, it can receive the edit and refuse it. That refusal pauses
health sends for this review; unrelated drafts remain available.

Reload and check the profile and diary. If tracking is deliberately
enabled again, reopen the copy and review the same drafts. Do not
re-enter them. The attempted marker is written before transmission
and can remain even if the browser stopped during preparation. It
does not prove delivery. A refusal does not undo an earlier save.

From shell v125 the encrypted offline editor keeps the entry type fixed
while editing a pending draft. For example, a sleep edit cannot become
a water entry. Choose **Cancel edit** to keep the saved sleep draft and
start a new entry. Check the date before updating: changing an editable
date moves the draft, not a saved diary record. Dose and attack edits
keep their original dates. This does not recover drafts already replaced
in older versions.

From v154, an editable copy may contain an attack from a different
time zone that this browser cannot use. As in signed-in editing, you
can correct pain, aura and notes without changing the saved times.
**Set end to now** is unavailable. The server still checks the exact
original and validates the times on delivery. This does not resolve
conflicting clock rules or enable editing a read-only copy.

From shell v127, changing the date while editing a symptom draft or a
water total correction keeps the values you typed. Check **Would replace**
for the selected date. **Load saved value** explicitly replaces your
inputs with those saved values. A water correction still requires a saved
total for that date. Check any drafts moved in older shells before
sending: those editors could substitute the other day's symptoms.

From shell v93 the encrypted editor checks the returned diary after
processing a weight, note, daily symptom group, sleep record, wellbeing
check-in, dose or migraine attack. A retry can confirm the original write
even after a later edit or deletion. If the record now differs or is
missing, the processed draft stays encrypted for comparison with no send
button. Check the date and record in the diary, including dates outside
the 30-day copy, then discard the local draft. Do not log a second dose
based on this message. This check compares current values, not the
history of identical replacements. Relative water additions have no
fixed total to compare.

From shell v135, after an ordinary meal append (including combined
portions), both the encrypted editor and tab queue look for the full
submitted meal anywhere on the returned diary date. If there is no
exact match, check the diary before discarding the local meal. It may
have been edited or removed since the original save. This is not a
failed write: do not log it again based on the warning. No retry is
offered for that processed entry. In the tab, discard only that local
meal, then review remaining edits before **Send all**. An identical
meal can mask a deletion: ordinary meals have no stable identity, so
a match cannot prove which entry survived or verify the number eaten.
Recurring meals still use their schedule ID and portion comparison.

**Correct water total** (shell v63): choose a date with a saved water
amount, check the old value and enter the new **daily total** in whole ml.
Zero records 0 ml, not a missing reading. To log another glass instead,
choose **Add water**. Resolve any pending additions for that date before
drafting a correction, and vice versa. A new total requires signed-in
confirmation. If the total changed, compare manually. Value comparison
cannot detect a change that returned to the original amount. If a retry
after a lost response shows a later change, it is not applied again.
Pending corrections require v63 or newer (`pending:v10.`), even in a mixed
queue. After rollback, reopen with v63 or newer; do not clear site data.

The browser stores one AES-256-GCM encrypted record in localStorage (`fuel.private.v1`), using Web Crypto with PBKDF2-SHA-256 (600,000 iterations), fresh random salt and IV per save. Fuel does not persist the passphrase or key. A password manager may offer to remember the passphrase. Record existence, size, pending status and format version are visible. This does not protect against malicious same-origin scripts, extensions, a compromised device or someone viewing an unlocked screen. Storage limits or browser eviction can prevent offline access; this is not a backup.


**Package labels (v224):** choose **Label per 100 g** in the encrypted
entry form. Food search is not required. Type kcal and the three macros per
100 g (not per serving or 100 ml), optional nutrients and the grams actually
eaten. Enter salt in g or sodium in mg, not both. Leave unknowns blank;
enter zero only if the label says zero. Check the scaled totals, then save the draft.
Choose **Meal** instead if you already have totals for the portion eaten.
This does not read or upload a photo, add a My foods record, or send an edit.
You can change the printed values or grams in the saved draft, including
after a restart. If combined, split before editing a portion. A sent meal
contains the normalized nutrition and portion, not the original salt input.

A pending label, including one in a combined meal, uses `pending:v17.`.
Resolve it before rollback. v223 and older cannot unlock this copy; do
not delete it, replace it, or clear site data. Reopen with v224 or newer
and review it there. Once the last label draft is resolved, the remaining
drafts determine the format. Attempted sends stay frozen and are only
retryable as the same operation.

**Multi-food meals:** offline, save each manual, label or catalog portion separately
for the same day. Under **Pending** select **Combine** on 2–20 portions,
enter a meal name and check the time (initially the first selection). Review
and confirm **Combine into one meal**. This replaces those local drafts with
one encrypted draft. To revise portions before sending, **Split to edit portions**
restores individual drafts with original times and nutrient references.
Edit, discard or add portions, then combine again. Grouping and splitting
reset unsaved form fields. Recurring meals and attempted sends are excluded.
After login, review all portions and send the meal as one entry.

While a combined draft is pending, the encrypted copy uses a `pending:v2.`
prefix. Shell v44 cannot open it safely. If you roll back, **do not delete
or replace the copy**. Reopen with v45 or newer to review it. Once no
combined drafts remain, Fuel writes the previous format again.

**New weekly meal schedules:** with **Recurring meals and portions** enabled,
open **Make a weekly schedule instead** on an unsent manual, catalog or
combined meal. Review the name, time, weekdays and portions. Confirmation
**replaces the draft** with a schedule; it does not log that meal. The new
plan is available offline on matching weekdays before you attempt delivery.
Confirm any actual intake separately. Schedule and meal are independent:
discarding the schedule does not remove a confirmed meal. After an uncertain
send, check the server and retry only the same request. If the returned
schedule is changed or missing, compare manually rather than recreating it.
From shell v72 new schedule drafts show the offline copy's diary time
zone. A different zone at first delivery blocks creation. After a lost
reply, a receipt in a different zone means the request was processed:
check the schedule, don't submit it again. These drafts require v72+
(`pending:v13.`). Older drafts lack this check; verify the zone yourself.

**Sending a new meal or medication schedule (v225):** Saving an offline
draft doesn't check for duplicates. At **Send once**, Fuel compares it
with the signed-in diary loaded in this tab, not the offline snapshot
or other pending drafts. If it matches, cancel unless you want another
schedule with a separate prompt. Sending a schedule never records a
meal or dose. Different portion details, including extra stored fields
not in the offline copy, can prevent a match.

If the count changed before the server applied the request, the draft
stays marked **Not added**. Reload and compare schedules before discarding
it. **Schedule processed** means the request was accepted but something
changed afterward. Do not send it again. If delivery is uncertain, check
the diary and use **Retry** only on the same entry. Requests frozen in
older versions keep their original payload without a count check.

While a reviewed count is pending, including zero and conflicts, the
encrypted copy uses `pending:v18.` (requires v225 or newer). A reviewed
weight takes precedence and requires v236 or newer for the whole copy.
Resolve these entries before rolling back. If an older version cannot
unlock the copy, reopen with a compatible version. Do not replace the
copy or clear site data.

**Existing weekly meals:** under **Edit recurring meals**, select the saved
schedule, change the name, time or weekdays and select 1–100 portions total.
From shell v88, adjust grams in 0.1 g steps for retained portions with
matching saved per-100 g values and no manual override. Check the original
and revised quantities. The change applies to the schedule only, not to
meals already logged or confirmed offline. For items without a gram field,
copy a replacement instead. Pending weekly portion resizes require v88+
(`pending:v16.`). Resolve them before rollback; never clear private storage.

To add or replace portions, first save a manual or catalog meal draft.
Under **Copy portions**, tick individual items from unsent meal drafts,
including combined meals. Routine confirmations, conflicts and attempted
deliveries aren't eligible. Copied items follow the retained portions.

Review the before/after details. **Draft changes** freezes the copies,
without logging intake. The source meal stays pending independently.
If you prepared it only for the schedule, discard the **meal** draft
after checking the copy. Later edits to the source won't update the plan.
To remove the entire schedule, choose **Draft removal**. Review each
change after login. Copies with pending portion additions require shell
v52 or newer (`pending:v8.`), or v57 if combined with v9 removals. On rollback,
do not clear storage; reopen with a compatible shell.

While a change is pending the affected plan isn't offered for new
offline confirmations. Existing logs and pending confirmations stay intact.
Sync compares the timezone, schedule details and the saved portion fields
(including nutrition, order and quantities). Extra item metadata outside
the private copy isn't compared; retained items keep it. A conflict requires
manual reconciliation. Discard and recreate unsent drafts to correct them.

From shell v87, a successful encrypted sync refreshes the copy's diary
time zone along with its records. New offline drafts use that refreshed
zone. Already pending schedules keep their original comparison zone.
If a meal or medication schedule edit or removal was processed but its
reply was lost, retrying in a different zone keeps the draft for review.
Check the server schedule before discarding the local copy of the edit;
do not submit it again. A changed zone **before** first delivery instead
blocks the change. Older copies can have an outdated zone: after resolving
pending entries, replace the copy while signed in.

**Remove a saved dose record or migraine attack.** In the unlocked copy,
choose the date (start date for attacks), field and exact saved record.
Check the saved details including notes, then use **Draft removal**.
Unsaved edits are discarded. New entries and unrecorded schedule slots
cannot be removed. Other records and schedules stay intact. Removing a
scheduled record can make its logging prompt reappear. This does not mean
a dose was missed or should be repeated. Check your actual records.

**Remove a weight, daily note, daily pain and symptoms, sleep or energy/PEM record.** In an unlocked offline
copy with that field selected, choose the date and field. Use **Draft
removal** beside the saved value, not zero hours or zero fatigue. This marks
the entire selected record for removal, not the day. Discard an outstanding
draft for that field and date first, checking the live diary before discarding
any uncertain delivery. To cancel before sending, discard the removal locally.

Removing daily pain and symptoms clears that day's entire answer group,
including explicit No and zero pain, not migraine attacks or energy ratings.
It requires chronic tracking at sync. Removing weight can recalculate targets
from the newest remaining weight; with none left, targets stay unchanged.
Pending weight, note or daily symptom removals require shell v57 or newer
(`pending:v9.`), including when mixed with older draft types.

For all these removals, after login check the date and old values and confirm in **Review
offline entries**. No undo is provided. A changed value blocks removal; the
comparison cannot distinguish an identical replacement before first delivery.
After a lost response, retry only the same draft. If the receipt returns a
record that exists again, check the diary manually. The retry does not remove
that record. Pending dose or attack removals require shell v51 or newer
(`pending:v7.`). Otherwise pending sleep or wellbeing removals require
v50 or newer (`pending:v6.`), even with schedule drafts. On rollback keep
the copy intact and reopen with the required version or newer.

When saving a copy with any schedule draft, shell v48 uses `pending:v5.`
and requires v48 or newer to reopen it. Existing v46 and v47 drafts still
open in v48. Do not clear storage or replace the copy on rollback.

From v173 both medication schedule editors require real calendar dates
with four-digit years (0001–9999). Some browsers previously accepted
longer years, leaving encrypted drafts the server cannot apply. Check
the schedule and existing entries before discarding an invalid draft
or creating a replacement. Fuel does not guess the intended year or
rewrite pending requests.

**Medication** is a separate opt-in for chronic-illness profiles. It includes
all medication plans and the last 30 days of dose records with notes. The
offline copy is not live. Do not rely on it for dosing instructions or to
decide whether a dose has already been taken. Check the date, plan and
records independently. Select the saved entry, schedule or a new as-needed
record. Choose taken or skipped explicitly for each new record. Only taken
entries have an actual time and optional reported effect. An as-needed entry
is independent; it does not mark a schedule as recorded.

From v233, use the number below **Record or schedule** to distinguish
similar choices in the encrypted copy. Numbers appear for lists with
more than one item:

- **Record** refers to the saved entries under that date, including
  skipped records. The list shows later times first, using the planned
  time when no actual time was recorded.
- **Schedule** refers to the full **Medication schedules** list, earlier
  times first. Plans for other dates, already recorded slots and plans
  with pending changes keep their places even when not offered.

Check the date, details and any notes. Numbers can change when a copy
is refreshed and may differ from the live diary. They are not dosing
instructions, permanent IDs or the separate **Pending** entry numbers.
Editing a pending draft does not assign it a saved list position.
No copy replacement is needed.

Open **Medication schedules** in the offline editor to draft a new plan,
change a saved plan or mark one for removal. Use one time per plan, include
the dose unit, choose weekdays, and check the inclusive start and optional
end dates. These are tracking settings, not medication instructions.
Nothing is applied until you review the before/after details and send the
change after login. No dose is added, removed or revised. Discard and
recreate an unsent draft to correct it.

A plan with an outstanding schedule change is withheld from new scheduled
dose choices. Resolve any pending dose linked to the saved plan before
changing it. Sync checks the current profile, diary time zone and entire
original plan. On conflict check the live schedule, reconcile manually,
then refresh the encrypted copy once pending entries are resolved.

On review, a new scheduled draft sends the original plan for comparison
alongside the entry. A changed or removed schedule blocks that draft. Updates
to existing records compare the original dose instead, even if its plan was
deleted. Reconcile conflicts manually. No automatic reminders, missed-dose
assumptions or treatment advice. Deactivating the profile setting does not
revoke an existing offline copy. Resolve pending drafts before downgrading;
older shells may not understand new entries.

**Food search** is a separate opt-in when creating the copy. It adds My foods
names, brands, IDs, barcodes, servings and per-100 g nutrients to encrypted
storage, including recipe totals but not ingredient lists. Existing copies
do not gain this automatically. After unlocking choose **Find food offline**,
enter a name or barcode and select a result. Search reads the active app
cache directly, never the network; missing catalogs limit results. My foods
is searched first and saved corrections replace matching catalog IDs. Check
the default 100 g portion, time and date. The draft keeps the selected food
and known nutrients for later portion edits; search text is not synced.
From v199, another search retries missing catalogs in the active cache.
It does not download replacements. If a catalog was evicted, use manual
entry or reload online and search in the signed-in diary to refill it.
Confirmed sync refreshes the opted-in food list without rewriting pending
portions. If search is unavailable, manual entry still works.

From v146 **Find food offline** also offers **Read a barcode photo
locally**. Choose a JPEG, PNG or WebP up to 12 MiB with one upright
EAN-8 or EAN-13. Fuel decodes the photo locally without saving it in
the copy or sending it to a model. Check the digits, then choose
**Search offline** with the displayed code to replace the current
selection. Verify the product and portion before saving. Only the
normal food draft is saved; the original photo stays on your device.
Save any unfinished edits first: if the file chooser hides Fuel, the
copy locks and unsaved input is lost. Type the digits instead on
devices where this happens. No change to the five-minute limit.

From shell v139, a Recent foods button opens the displayed food even
if a background save moved it down the list. If the full record no
longer matches, the buttons refresh without opening a different food.
Choose again or search. Saved My foods corrections still take priority
in the picker. Check the serving and nutrients before logging.

From shell v102, new offline food selections and inline photo suggestions
keep the reference serving separate from the grams eaten. For example,
logging 75 g from a product with a 150 g serving scales nutrients to
75 g, but Recent foods can still offer 150 g. No serving is inferred
from the amount eaten. Older drafts and diary entries may already have
the portion stored as the serving. Check the original label before reuse.

### Offline logging

From shell v215, **Browser reports offline** does not necessarily mean
your local Fuel server is unreachable. **Send all**, **Retry** and
**Use mine** can still try to send the tab queue in order. **Use mine**
also chooses your edit over the displayed conflicting value. Check the
diary and the pending count first. A failed connection does not tell
you whether an earlier write succeeded.

While the browser reports offline, Fuel does not start automatic tab
deliveries. A request already in progress may still finish. An explicit
attempt covers only the edits already queued when you started it.
Later edits can sync normally when the browser reports online again.
This does not enable automatic sending from an encrypted copy.

From shell v62, online hydration buttons adjust the latest saved total
instead of replacing it from the tab's last view. Subtraction is limited
to the amount shown in the tab and cannot take the stored total below zero.
After a lost response, reload and check the diary before tapping again:
each direct request counts separately. Tab and encrypted drafts still use
sync receipts. Older tabs and explicit `/api/data` replacements can still
overwrite a newer total. Close old tabs after resolving pending edits.

Before sending a batch of tab edits, including on reconnect or manual
retry, Fuel sends only `{"start":true}` as the request body and compares
the current database generation with the loaded diary and queued entries.
From v205 all start-only checks, including offline setup, direct writes
and photo plate saves, require a non-redirected HTTP 200 without an error
field. A matching generation in a 202 does not release an edit. A failed
check before an encrypted send does not freeze a new draft or unfreeze
a previous attempt. It says nothing about an earlier delivery.
The encrypted editor checks before each send. This helps avoid disclosing
queued values to a replacement diary. It cannot detect a raw database
clone retaining its generation or prevent transmission if the database
changes after the check. The server still checks every operation. This is
not protection against an untrusted server or proxy. Stop all writers and
resolve pending edits before replacing a database.

Offline schedule changes are available in the encrypted editor, not the tab queue. In an open tab with offline logging enabled, confirming a scheduled meal queues its exact portions and time. The first confirmation received for that routine and date wins while present, even if a different device used an older version. Removing a schedule does not remove a pending meal. Check the diary after sync. If the receipt shows a different or missing meal, the queue pauses. Compare the local and recorded portions. **Discard local meal** removes this queued confirmation only, not the diary entry. Review remaining edits before sending. A lost response can also mean the meal was saved and later deleted. Do not log twice.

Sleep records, daily check-ins, migraine attacks, medication schedules, doses and notes are sensitive. Disabling chronic illness hides the controls and prevents new sleep, attack, check-in and medication writes; it does not erase records or restrict access to the shared diary. Stored records remain in authenticated diary responses, JSON exports and nutrition snapshots. If you enable offline logging, pending health edits and prior values are also in unencrypted tab storage. Schedule changes require a connection. Confirm each dose explicitly. The printed health report omits dose history unless selected, and excludes dose notes even then. Resolve pending edits before disabling the profile option.

From v203, direct meal and medication schedule changes require a
non-redirected HTTP 200 without an error field, the reviewed diary zone
and the exact schedule under its ID (or that ID absent for removal).
From v219 a checked creation also requires exactly one more matching
schedule in the reply. This doesn't verify every other schedule or
later changes. If unconfirmed, copy edits and reload to check before
creating another schedule. A lost reply does not mean the save failed.
No automatic retry or new receipt.

From v202, direct sleep, check-in, attack and dose changes require a
non-redirected HTTP 200 without an error field, the updated date and
the exact returned record (or its absence for removal). This checks
the selected record, not siblings or later edits. If unconfirmed, copy
unsaved edits, reload and inspect the date first: a change may already
have committed. This adds no retry or receipt. Tab logging and encrypted
review have separate delivery checks.

From v150, a background refresh cannot turn a displayed **Record** prompt
into an edit or a history row into a new entry. If the loaded dose
changed, or a prompt or schedule now has a different plan or diary zone,
reload and check the date before selecting it again. History keeps the
recorded zone and remains editable after schedule changes. Opening a row
does not fetch updates from other devices; save checks still apply.

New dose records from a schedule prompt compare both the original plan
and the captured diary time zone, including for skipped doses. A change
of zone counts as a schedule change even if the local time is unchanged.
Reload and check the date, zone and recorded history before logging again.
Existing records keep their own zone when edited. The original plan
is also stored in unencrypted tab storage when
tab logging is enabled. If the schedule changed, was removed or the slot
is already occupied, the queued creation cannot overwrite it. Check the
displayed pending details privately before choosing **Discard these dose
edits**. This drops all pending edits for that schedule ID on that date,
including any follow-up edits or deletion, not other days or medications.
The diary reloads server values; review remaining pending edits separately
before sending. Check actual records before logging again. An unrecorded
prompt does not imply a missed dose. Older drafts without the original
plan cannot perform this comparison.

The report preview uses this tab’s loaded diary, not a fresh download. Wait for saves and sync, then reload if another device made edits. With Sleep visible, you can separately include sleep duration and quality for this preview. This includes imported sleep and days with only sleep data. Zero minutes is a record; a dash means unknown. Check the preview and printer destination before sharing. Browser headers may include your server address; turn them off in print settings. Keep PDF files private.

This is **off by default**. On a private device, sign in while online and select **Settings → Backup & export → Offline logging → Enable for tab**. Use Manual, the cached Core reference, already loaded personal foods or favorites to add meals. You can also adjust hydration and log weight, notes, symptoms, daily check-ins, sleep, medication entries and migraine attacks where enabled. External search, server-side product lookup, meal and weight deletion, undo, profile and settings changes still need the server. Wait for sync before other diary changes. Targets and recent foods refresh from the server after sync.

- Keep the tab open. Fuel stores pending operations, including previous field values for conflict detection, **unencrypted** in this tab's `sessionStorage`, not a copy of the diary or login credentials. Other scripts from the same origin can read it. Do not use shared browsers. Closing the tab can lose unsent edits, and browsers may copy or restore tab storage. The queue is not a backup.
- From v214, if the browser refuses to discard pending edits on sign-out,
  Fuel still requests sign-out. The sign-in screen warns that unencrypted
  edits may remain. This is separate from any warning about an unconfirmed
  server sign-out. Keep the device private. Sign back in to the same tab,
  check the diary and review any remaining queue before sending or
  discarding it. A reload can remove the warning without removing the
  edits. Do not clear site data: that could erase unsent entries in your
  separate encrypted offline copy.
- The pending count is not server confirmation. Fuel retries when connectivity returns and every 15 seconds while pending and unblocked; you can also retry manually. There is no background delivery after closing the app. A reload needs an online login/session check. After a reload or expired session, review remaining edits before selecting **Send all** or **Discard queue**. Re-enable offline logging for new entries. Explicit sign-out asks before discarding pending changes; already sent requests may still complete.
- Meals append; water adjustments apply to the server's current total. If the note, weight, daily check-in, sleep, individual attack, dose entry or symptom group changed on the server, sync pauses. From shell v67 **Keep server** shows how many queued edits you will discard for this record and date. Check the list, including any later deletion (null). For attacks and doses only the same record ID is affected. After confirmation Fuel reloads the diary, removes those local edits and leaves unrelated edits for review before **Send all**. **Use mine** checks the displayed server value again before replacing it, then continues the queue in order. Later edits can conflict independently. Confirmed edits are removed in order. This does not add conflict checks to legacy API clients.
- From shell v162, new tab symptom edits use the same `dailySymptoms`
  operation as encrypted drafts. The server checks the chronic-illness
  profile on first delivery. If disabled, the queue pauses. **Discard
  these local edits** removes only the listed symptom edits for that
  date after confirmation. Review other entries before **Send all**.
  If tracking is intentionally enabled again, **Retry** continues the
  whole queue in order. A processed request still returns its receipt;
  disabling tracking does not undo a save. Previously queued `symptoms`
  requests keep their original payload and do not have this profile
  check. Review pending entries before disabling tracking or upgrading.
- From v163, the same targeted discard is available when the server
  refuses a sleep, Energy & PEM, medication dose or migraine attack
  change because tracking is disabled. Compare the listed edits first.
  Discarding drops all queued changes to that record on that date,
  including a later deletion. Other dates, other dose or attack IDs
  and unrelated edits stay pending for **Send all**. **Retry** instead
  resumes the whole queue if tracking is enabled again.
- From v198 an HTTP 400 response to a queued operation offers **Discard
  these local edits**. Check the diary first. Fuel groups edits by date
  and record, including later clears. Water adjustments for one date stay
  together; each meal append is separate. Check the count and confirm.
  Discard requires a direct HTTP 200 diary refresh with a days object
  and no error field. Unrelated edits then wait for **Send all**.
  **Retry** instead resumes the queue from the blocked edit. Discarding
  cannot undo server changes. A reload before resolving the issue, or
  other failures, can still offer **Discard queue** for the whole queue.
- From v206, **Save not confirmed** in the tab queue means a parsed
  2xx reply did not confirm the operation. Fuel expects a direct HTTP
  200 without an error field, the submitted ID and a diary with a days
  object. The addressed day, if present, must also be an object. Check
  the diary first. Automatic delivery pauses. **Retry** sends the same
  operation and resumes the queue in order. **Discard queue** removes
  all pending edits and cannot undo a save. Lost or unreadable replies
  still follow the existing connection retry policy. Encrypted review
  and open plates use the same receipt checks but never auto-retry.
- From shell v94, **First edit processed** means a receipt was confirmed
  but the returned record differs from what that edit would have saved.
  This includes a record present again after deletion. For sleep, daily
  check-ins, symptoms, weight, notes, doses and attacks, the queue stops
  before later edits. Compare the listed changes with **Server** (null
  means absent). There is no **Use mine** for an already processed edit.
  **Discard these local edits** asks before dropping the listed changes
  for that record and date, including any later deletion. It cannot undo
  delivery. Other entries wait for **Send all**. This compares values;
  it cannot detect an identical replacement. Reloading loses this notice,
  not the queued operation ID: **Send all** checks the receipt again.
- Resolve queues before a restore or migration. A replacement database invalidates old queues; review and manually record missing entries instead of retrying against the wrong database. If sync is blocked, copy any needed values privately before discarding the queue. Check server entries first in case only the response was lost.

### Nutrition snapshots

From shell v212, **Settings → Backup & export** separates the UTC
snapshot date from **Last check**, the server time when the scheduled
check finished. A check can finish after midnight. Later checks of the
same file do not add more recent edits to it. Use a checked manual
snapshot when you need a fresh copy.

**Refresh** reads the latest completed result, even if another check
is running. Before the first check finishes, expect **Checking…**.
Disabled backups and the initial check have no completion time.
**Check time unavailable** can mean an older server or a missing header.
**Status unavailable** means the read failed or the response was
inconsistent. Check the server and proxy; neither message proves the
file is missing or that your edits are backed up.

Fuel checks JSON in SQLite metadata, profile and day rows as it reads them.
Duplicate fields, nonfinite values, nonzero numbers underflowing to zero
and unpaired Unicode escapes block loading, including snapshot creation
and restore checks. Day and metadata keys must each be unique text
within their table. Even a SQLite text primary key can contain multiple
NULLs. Metadata keys cannot be `days`, `profile` (stored separately)
or `recalculated` (a response flag). The profile table must be empty
or contain one row with integer ID 1. A missing SQL value is not JSON.
Fuel checks the rows as it reads them, not every table constraint at
startup. A passing SQLite integrity check alone does not rule out
ambiguous rows.
Profile, settings and targets may be absent from older diaries, but
when present must be JSON objects. An older version could silently
drop conflicting rows even when making a snapshot. A successful check
of that snapshot cannot establish that the original contained no other
records. A failed safety copy blocks in-place restoration.
Stop writers, preserve the original database and sidecars together, and
check an independent trusted snapshot by restoring to a **new** private
path. Compare the recovered dates and measurements before deciding how
to proceed. Do not edit rows in place. These checks cannot recover values
already discarded by earlier versions.

While Fuel is running, a background worker checks at startup and hourly. The first check with data creates one snapshot per **UTC date**. There is no catch-up for days the server was stopped. A new, empty store waits for data. A store with only personal foods, recurring meals or medication schedules qualifies even without logged days. Empty collections and the update date alone do not count. Later checks verify the existing file rather than replacing it. **Settings → Backup & export → Refresh** reads the latest scheduled check, not a fresh disk scan. A failed check also logs a warning and is retried at the next interval. On NixOS configure `services.fuel.backupKeep` (default 7).

Snapshots live beside the configured database: for `fuel.db`, the directory is `fuel.db.backups/`. It must belong to the service user with mode `0700`. Keep that directory dedicated to Fuel. Each `0600` file contains a consistent SQLite copy of the application records, including profile, settings, days, favorites, recent foods, My foods and meal and medication schedules. It **does not** back up the separate authentication database or provider files. This is different from the partial diary JSON export.

- Scheduled files are named `daily-YYYY-MM-DD.sqlite3`. Only real calendar dates before today count toward rotation of older files. Setting retention to zero does not delete existing copies.
- Before deleting any daily copies, Fuel verifies today's snapshot and **all** older daily snapshots, including those it would keep. If validation fails, no daily copies are removed in that attempt. Today's verified file may already have been created. Checks without rotation do not revalidate the whole archive. Allow time and disk space for verification, especially with long retention.
- On a failed check, preserve the files, check disk space, ownership and permissions, and use `--check-backup` on individual snapshots. Do not remove sidecars or discard the only recoverable history. Resolve damage with a trusted independent copy before retrying. Repeated failures can leave more than the configured number of files. Rotation is not transactional: an I/O failure during deletion may leave a partially pruned set.
- Manual copies (`manual-…`) and safety copies (`before-restore-…`, `before-migration-…`) are never automatically removed. Monitor disk space and manage these separately.
- Snapshots are sensitive and **not encrypted**. Use trusted storage and maintain separate protected off-device copies. A local copy cannot protect against disk loss. SQLite integrity, format, document validation and a checksum detect errors, not malicious replacements. Only restore trusted Fuel snapshots. Keep the owner and permissions intact; do not use symlinks or hard links.

On Linux with `renameat2(RENAME_NOREPLACE)` support in the runtime and
filesystem, Fuel publishes a verified snapshot or fresh restore in one
rename without overwriting an existing name. This avoids a second hard
link if the process stops immediately after publication. This is not a
power-loss guarantee. On systems without support, Fuel still uses a
non-overwriting hard link followed by unlinking the temporary name.
An interruption there can leave two links to one file. Older versions
also used this sequence. Fuel refuses multiply linked files.

After an interruption, preserve the whole directory, including any
private `.fuel-*` staging directories. They may contain sensitive data
and are not verified recovery sources. Check the published snapshot
before relying on it. If refused, use a separate trusted copy and a
fresh destination; do not remove links or sidecars to bypass checks.

Run commands locally as the service user, using the same installed version of Fuel. Substitute the packaged `fuel` executable for `python3 server.py` on NixOS. The example uses explicit **test paths**, not a production destination. Start with an isolated, populated test database and an existing private parent directory.

```bash
python3 server.py --db /tmp/fuel-test/fuel.db --backup-now
# Use the actual path printed by the command:
snapshot=/tmp/fuel-test/fuel.db.backups/manual-REPLACE.sqlite3
python3 server.py --check-backup "$snapshot"
python3 server.py --db /tmp/fuel-test/recovered.db --restore-backup "$snapshot" --confirm-restore
```

Do not use a snapshot as the live diary, including for a temporary
preview. The server checks for the `fuel_snapshot` schema marker before
listening. Diary connections reject it before switching to WAL, creating
tables or recording sync state. A refused start can still leave the
normal adjacent writer lock. This check is not snapshot validation and
cannot identify a file whose marker was removed. Use `--check-backup`
on a trusted standalone snapshot and restore to a fresh path. If an
older version opened the snapshot as a diary, preserve the whole
directory and check an independent copy. Never remove the marker or
companion files to bypass a refusal.

An existing zero-byte diary file without companion files is initialized
before the server listens or starts scheduled backups. Verify the path
and mount first: an empty file is not evidence of a successful restore.

Manual backups can run while serving requests. **Before a planned restore**,
resolve pending edits on each device, including encrypted offline entries.
Keep tabs open until you have accounted for their unsent edits. If sync
is blocked, copy needed values privately. Then close all Fuel tabs and
app windows. **Stop Fuel and all other writers before restoring.** First
restore to a fresh test path and verify the data. A restore always requires
both an explicit `--db` and `--confirm-restore`. A running server of this
version holds an advisory lock that blocks replacement; older versions
and unrelated tools may not respect that lock.

For an existing target, Fuel must validate and save a separate safety
snapshot before replacing the application rows in a transaction. Record
the **Pre-restore snapshot** path printed by that restore. If the target
is damaged or the safety copy fails, use a fresh path instead; never remove
existing SQLite files to bypass a check. A new target has no prior records
to save. To undo a restore, repeat the same offline procedure with the
recorded safety snapshot, not whichever file is newest. Verify it at a
fresh path first. Any edits since the restore will not be merged.

Restoring a nutrition snapshot leaves authentication unchanged: a signed-in
session can still work. Each restore starts a **new diary generation**, even
when rolling back to identical records. Old sync receipts do not return.
After restart, reload and verify the diary before allowing edits. Reconcile
any remaining drafts against the actual records; do not resend old operations,
change their generation or clear site data. Production recovery requires
separate authorization, verified paths and independent backups.

Restore refuses source and destination names ending in `-wal`, `-shm` or
`-journal`. SQLite may rewrite or remove these files when opening a
database, including during the pre-restore check. Use a standalone
snapshot and a separate, ordinary database path. A fresh destination
must have no sidecars, even dangling links. Existing databases can have
their normal SQLite sidecars, but backups and restores reject linked or
non-regular sidecars. Keep directories private and stable throughout;
these checks do not protect against concurrent filesystem changes.
Never delete or rename SQLite sidecars to make a check pass.

### Migrate from JSON

Repeated keys (including duplicate dates and escaped spellings of the same
key), unpaired Unicode surrogates, non-finite numbers and numeric underflow to zero cause an invalid JSON
error before backup or replacement. Review the original text privately.
Do not pass it through a formatter that silently keeps only the last value.

Use distinct source, backup, and database paths. Before refreshing the backup or replacing data, Fuel checks date keys, day and meal structures, item objects, and finite numbers, and computes import counts. Correct malformed input in an isolated copy before retrying. This is not a repair tool for existing databases.

For a non-production test copy of an older `food-log.json`, `migrate.py --data PATH --db PATH` validates the JSON, refreshes `food-log.json.bak`, and imports data without deleting the source. It skips a populated database unless `--force` is supplied; `--force` can replace data. Do not migrate production without explicit authorization, verified paths, and backups. Verify reported paths and counts before starting against the intended database. For example, after putting a test copy in a dedicated temporary directory, pass explicit paths:

```bash
python3 migrate.py --data /tmp/fuel-test/food-log.json --db /tmp/fuel-test/fuel.db
```

Stop Fuel and all writers first, even for an import you expect to skip.
Migration takes the same exclusive advisory lock as restore. This does
not coordinate unrelated SQLite tools. Use a trusted private directory.
Choose a regular, unlinked destination or a fresh path with no SQLite
sidecars. Never name it with a `-wal`, `-shm` or `-journal` suffix.
Keep the JSON
and its backup separate from SQLite's `-wal`, `-shm` and `-journal` files.
The backup must be absent or a regular file without links. Fuel stages
the exact validated input bytes in a private file, then atomically replaces
the backup (mode 0600). It does not change the original file's permissions.
This plaintext backup is of the JSON input, **not** of the previous SQLite
database. Publication precedes opening SQLite, so even a skipped import or
a later failure can leave a refreshed backup. Keep independent copies.

For a separately authorized replacement, spell out `--force` and provide
both `--data` and `--db` explicitly. Environment defaults are not accepted
for replacement. Forced imports check the incoming diary against snapshot
rules (including profile, settings and daily symptoms). For an existing
nonempty database file, Fuel must also successfully create a verified
`before-migration-…sqlite3` snapshot of the **previous** diary in its
backup directory before writing. Protect this plaintext snapshot even
if a later step fails. It excludes login state and sync receipts.
Use the snapshot check and fresh-path restore procedure above to verify
recovery. If a legacy profile or old database cannot pass snapshot checks,
preserve both originals and investigate separate copies. Do not remove
the current database to work around a refusal.

The example assumes `/tmp/fuel-test` is an isolated directory prepared for testing; do not substitute production paths without the authorization and safeguards above.

## Troubleshooting and verification

- If the port is occupied, choose a loopback port with `--port` or `FUEL_PORT`, and use the exact resulting origin.
- If login or API access fails, check that authentication was initialized in the service's configured auth directory, and check exact Host and Origin forwarding. Do not expose the backend to troubleshoot.
- If the data store is unavailable, check `--db`/`FUEL_DB_FILE` and service-user permissions on the database and parent directory; SQLite needs to create WAL/SHM files.
- Open Food Facts outages leave local foods, indexed barcodes and manual entry available. Unindexed barcodes require the upstream service. Timezones must be valid IANA names backed by the host timezone database.

Run the checkout tests, including MCP and vision checks:

```bash
python3 -B -m unittest discover -v -p 'test_*.py'
```

For the isolated environment and the separate installed-package regression
check, follow [Review and build](RELEASE.md#1-review-and-build).
