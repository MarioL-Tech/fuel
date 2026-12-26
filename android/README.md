# Fuel Bridge · experimental, one-way transfer

Optional Android 14+ app for the system Health Connect service. Independent of Fuel's
web build. No account, network permission, background job, embedded browser or
Health Connect write access. **Not verified on a phone.** An unsigned APK is not
installable. Do not treat compilation as device acceptance.

## Build and verify

Use JDK 17, Android SDK platform 35 and Build Tools 35.0.0. Set `ANDROID_HOME`
to the SDK root (optionally set `BUILD_TOOLS` to another compatible tools directory).
Run `bash android/build.sh` from the repository. This runs the synthetic Day test,
compiles and aligns an unsigned APK in a new private temporary directory and prints
its path. Inspect the package: exactly READ_WEIGHT, READ_STEPS and READ_SLEEP.
For owner testing sign a copy locally using Android SDK apksigner and a private
test key outside the repository. Verify the signed copy with
`apksigner verify --verbose /path/to/signed.apk`. Never commit signing material,
health files or APKs. No signing or installation occurs in the script.

## Use and privacy

1. On a private phone open Fuel Bridge. Choose a completed day (previous 28 days)
   and select only the desired fields. Read selection requests the corresponding
   permissions. If denied, uncheck that field and try again. Review the date,
   device zone and available measurements. Missing measurements are not zero.
2. Save local JSON. Pick private **local** storage. The picker requests local-only
   destinations, but the selected provider controls storage. The file is plaintext;
   avoid cloud folders, shared devices and automatic backup. Cancel instead if unsure.
3. In the signed-in Fuel web app, use **Settings → Backup & export → Android ·
   Health Connect** and select that file. Check the date against the Fuel time zone.
   Only tick measurements you want to send to this Fuel instance. The file is not
   authenticated. Never trust values merely because the file was accepted.
4. Import selected with a connection and no pending edits. Verify the date in
   Analysis. Delete the file and any copies. Revoke permissions in Health Connect
   when no longer needed. Revocation does not delete exports or imported entries.

## Semantics

- The device zone defines midnight boundaries. Latest weight in kg; conflicting
  same-instant latest weights are omitted. Android aggregates steps; Fuel does not
  add provider counts or infer exercise calories. Step deletion is in Analysis.
- Sleep reads an extra 24 hours to find overnight sessions and uses session end
  as wake date. Only explicitly sleeping, light, deep and REM stages count; awake,
  unknown and unclassified time do not. Incomplete staging can undercount sleep.
  Keep the longest staged duration in whole minutes, never sum overlapping
  providers or naps. Unstaged sessions are skipped. No inferred quality.
- No raw samples, origins, notes, identifiers or time zone in the file. One JSON
  object up to 1024 bytes with format `fuel.day.1`, ISO date and any available
  weight (kg), steps (count), minutes (sleep). A paginated result aborts rather
  than exporting a partial page. No check for edits made between category reads.
- Import fills empty fields only, never mirrors deletions. Re-import after
  deliberate deletion can recreate a value. Sleep requires the chronic-illness
  profile. Correct existing entries in Fuel. This is manual synchronization,
  not ongoing or bidirectional sync.

## Device acceptance still required

On a disposable Android profile with synthetic data verify permission rationale,
partial denial, revocation, rotation, no-data days, provider overlap, unstaged and
overnight sleep, DST, picker cancellation and local file removal. Compare the
preview and imported records with known inputs. Check both languages, narrow
screens and repeat imports against a disposable authenticated HTTPS Fuel instance.
