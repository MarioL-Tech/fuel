# Fuel Bridge · experimental, one-way transfer

Optional Android 14+ app for the system Health Connect service. Independent of Fuel's
web build. No account, network permission, background job, embedded browser or
Health Connect write access. **Not verified on a phone.** An unsigned APK is not
installable. Do not treat compilation as device acceptance.

## Build and verify

Use JDK 17, Android SDK platform 35 and Build Tools 35.0.0. Set `ANDROID_HOME`
to the SDK root (optionally set `BUILD_TOOLS` to another compatible tools directory).
Run `bash android/build.sh` from the repository. This runs the synthetic Day test
(including all eight field selections, bilingual preview text, the same
sleep-stage calculation used by Bridge and permission loss before and
during a simulated provider open),
compiles and aligns an unsigned APK in a new private temporary directory and prints
its path only after checking the compiled manifest. The build also needs
`diff` and `sed`. Run `bash android/test/check-apk.sh` to exercise the check
with a control and seven deliberately changed, manifest-only test packages.

`android/check-apk.sh` checks AAPT2's permission summary (exactly READ_WEIGHT,
READ_STEPS and READ_SLEEP) and compares the entire compiled manifest dump to
`android/test/manifest.aapt2`, ignoring source line numbers alone. This includes
the SDK levels, backup and cleartext flags, launcher and permission-protected
privacy alias. Changes to tool output or app version can also fail the check.
Review differences against the intended manifest and SDK before updating the
fixture; do not auto-refresh it. This checks neither app code nor signatures.
For owner testing sign a copy locally using Android SDK apksigner and a private
test key outside the repository. Verify the signed copy with
`apksigner verify --verbose /path/to/signed.apk` and rerun
`bash android/check-apk.sh /path/to/signed.apk`. Never commit signing material,
health files or APKs. No signing or installation occurs in the script.

## Use and privacy

1. On a private phone open Fuel Bridge. Choose a completed day (previous 28 days)
   and select only the desired fields. Read selection requests the corresponding
   permissions. If denied, uncheck that field and try again. Review the date,
   device zone and each selected measurement. Bridge 0.5 distinguishes
   invalid or conflicting latest weights, invalid step counts, unavailable readings and no usable whole
   minutes of staged sleep. These fields are omitted from the file. Zero
   steps is a recorded value. Without any usable values Save stays disabled.
   No sleep value does not mean a sleepless night.
   In Bridge 0.10, **Latest weight record** shows the last weight timestamp
   in the phone's selected day, in the preview's zone with its UTC offset.
   On a clock change, 02:15+01:00 can be later than 02:45+02:00.
   The time also identifies which invalid or conflicting readings to
   check in Health Connect. It does not mean that weight will be exported.
   No timestamp appears if weight is unchecked or no reading was returned
   for that day. It stays out of the file and save result.
   With sleep selected, Bridge 0.8 counts returned records ending on
   that date. **Usable sleep records** have at least one whole minute
   of staged sleep. Only the longest such duration is exported, even
   for ties. Two records may describe the same night. The preview
   separately counts records with less than a minute of recognized
   sleep (including no stages) and those rejected for invalid times
   or more than 24 hours of staged sleep. Check unexpected counts
   before saving. These counts stay on the preview, not in the file.
   In Bridge 0.11, **Session end** is the recorded end for the longest
   whole-minute total, not necessarily when you woke up. It uses the
   preview's time zone and the UTC offset at that instant. If two records
   tie for the longest total but end at different times, the preview
   flags the difference instead of picking one. Check Health Connect
   before saving. The file still contains the minutes just once, without
   an end time. No usable sleep means no end time in the preview.
   Bridge 0.7 shows the phone's day boundaries. For example, Vienna's
   2026-03-29 starts at 00:00+01:00 and ends at 00:00+02:00 the next
   morning (23 elapsed hours). The end is excluded. The suffix is the
   UTC offset; Z means UTC. A session can start before this window:
   its wake time determines the day. Check the boundaries before saving,
   especially after travel or a change to local clock rules. Matching
   zone names alone do not guarantee matching offsets on different devices.
   The file contains neither boundary. If the day looks wrong, stop
   and check time zone updates before exporting.
   The preview is tied to the selected fields, date and time zone. If the
   phone changes zones, the day falls outside the previous 28 completed days
   or a selected permission is lost, read again before saving.
2. Save local JSON. Pick private **local** storage. The picker requests local-only
   destinations, but the selected provider controls storage. The file is plaintext;
   avoid cloud folders, shared devices and automatic backup. Cancel instead if unsure.
   Bridge 0.6 reports **Save unconfirmed** if the provider fails, even while
   closing a completed write. An empty, partial or complete plaintext file
   may remain. Do not import it, even if it looks valid. Find and delete
   that export before reading again. **No measurements written** means
   the access check blocked the write; the picker may still have created
   an empty document. Bridge does not retry or remove provider files.
   After **Saved**, Bridge 0.9 repeats the exported date, phone zone
   and day boundaries without the measurements. Compare them before
   changing the selection or reading again. This is temporary: leaving
   the screen or restarting the app can lose it. It does not identify
   a file in the picker or confirm that Fuel imported it.
3. In the signed-in Fuel web app, use **Settings → Backup & export → Android ·
   Health Connect** and select that file. Check the date against the Fuel time zone.
   Shell v80 displays the diary zone and checks it again at import. Compare
   it with the phone preview or Saved message yourself: the file carries no time zone. If the
   day boundaries differ, do not assume the measurements cover the same day.
   In web shell v178, **Check server day** sends the date without the
   measurements. Compare both server times and UTC offsets with Bridge.
   The browser cannot read the phone's offsets from the file. If the
   clocks disagree, check time zone updates before importing.
   Only tick measurements you want to send to this Fuel instance. The file is not
   authenticated. Never trust values merely because the file was accepted.
   In web shell v230, check the calorie and macro goals shown with weight.
   With a profile, even importing an older weight recalculates those goals
   using the most recent day's weight. To keep manual goals, leave weight
   unchecked. If goals change during review, reload and review again.
   These goals come from Fuel, not Health Connect or the file.
4. Import selected with a connection and no pending edits. From web shell
   v90, if the diary changed or cannot be verified, reload Fuel and check
   that it is the intended diary before selecting the file again. This
   check does not change the file or pair the phone. From web shell v132,
   **Nothing imported this time** means the entire selection was refused.
   **Import not confirmed** means the measurements may already be saved.
   Reload and check the date before selecting anything again. This is
   separate from Bridge's **Save unconfirmed** warning about the file.
   Verify the date in
   Analysis. Delete the file and any copies. Revoke permissions in Health Connect
   when no longer needed. Revocation does not delete exports or imported entries.

The bridge checks current access on returning to the app, before opening the
chosen destination and immediately before writing. It cannot detect a change
that was reversed between checks or recall bytes already released. A cancelled
or interrupted save can leave an empty or partial document. Remove it locally.

## Semantics

- The device zone defines midnight boundaries. Bridge chooses the latest
  weight timestamp in the day first. If any reading at that instant is
  invalid (not finite, ≤0 or >1000 kg) or the readings disagree, weight is
  omitted. It never substitutes an older sample. Android aggregates steps;
  a total outside 0–1,000,000 is omitted, not clamped. Other valid fields
  remain available for review. Fuel does not
  add provider counts or infer exercise calories. In Fuel, open **Analysis →
  Steps → Recorded days** to review imports over the 30 days ending on
  the selected date. Only recorded days count toward the average, including
  zero. Choose **View day** to review or delete a count in Fuel only.
- Sleep reads an extra 24 hours to find overnight sessions and uses session end
  as wake date. Only explicitly sleeping, light, deep and REM stages count; awake,
  unknown and unclassified time do not. Incomplete staging can undercount sleep.
  Keep the longest staged duration in whole minutes, never sum overlapping
  providers or naps. Bridge sorts stages within each session and sums elapsed
  time before rounding down to minutes. It skips unstaged sessions and rejects
  the entire session if any interval overlaps another, falls outside the
  session, or has zero or negative length. A separate valid session can still
  contribute. No inferred quality.
- No raw samples, origins, notes, identifiers or time zone in the file. One JSON
  object up to 1024 bytes with format `fuel.day.1`, ISO date and any available
  weight (kg), steps (count), minutes (sleep). Each field occurs only once.
  Steps and minutes are unsigned decimal integers, without fractions or
  exponents. A paginated result aborts rather
  than exporting a partial page. No check for edits made between category reads.
- Import fills empty fields only, never mirrors deletions. Re-import after
  deliberate deletion can recreate a value. Sleep requires the chronic-illness
  profile. Correct existing entries in Fuel. This is manual synchronization,
  not ongoing or bidirectional sync.

## Device acceptance still required

On a disposable Android profile with synthetic data verify permission rationale,
all seven nonempty selections, partial results (including zero steps with
conflicting latest weights), an invalid latest weight after a valid one,
out-of-range steps alongside usable sleep, no export without a usable result,
partial denial, revocation, rotation, no-data days, provider overlap, unstaged and
overnight sleep, DST, picker cancellation and local file removal. Compare the
preview and imported records with known inputs. Check both languages, narrow
screens and repeat imports against a disposable authenticated HTTPS Fuel instance.
Check the entire day range is readable with large text. Compare offsets
with independent local time rules. Include a short day, a long day and
a non-hour transition. Verify weight and wake times at the lower boundary
count and those at the upper boundary do not. Check that the wake-time
explanation appears only when sleep was selected.
Compare the latest weight time with the original instant converted to
the phone's preview zone, not the source device's wall clock. For a day
with conflicting latest weights and zero steps, check that only steps
transfer even though the preview shows the weight timestamp.
Revoke just one selected permission or change the device time zone after preview
and again while the picker is open. Verify no measurement bytes are released
when the change is present at the next check. Android may terminate the app
on revocation. Verify a fresh read is required after reopening.
