# Fuel release gates

This is a checklist, not a deployment script. Record pass, fail or not run for
each gate against the exact revision. **Not run is not a pass.** Use disposable
synthetic records for rehearsal. Do not copy real data, credentials, request
headers, URLs with queries, or private host details into release evidence.

For proposals, check write-only water vs. food search plus write for meals.
Verify no diary edit before a signed-in decision, rejection, expiry, client
revocation, duplicate clicks and retry after a lost response. Verify frozen
portions include corrections. For a recurring meal verify its weekday and
saved portions, then test schedule edits and a competing confirmation before
approval. Neither conflict should produce a second meal or approval receipt.
Check that symptom grants alone cannot propose attacks. Verify an overnight
end and an ongoing attack, unknown versus no aura, DST gaps, changed zone
and competing same-minute starts without private notes.
Test daily and medication proposals with write-only grants. Compare taken
and skipped records, actual and scheduled times, missing effect versus no
relief, and reject a DST gap, changed plan, changed zone and repeat dose.
Verify zero sleep, explicit false and missing answers; enter a competing
record before approval and check no replacement. Toggle off chronic illness
while a health request is pending. Never approve a live request for testing.

## Optional synthetic label check

From a reviewed checkout, with ImageMagick 7 (`magick`) and DejaVu Sans
available to the renderer, create **a new directory** of fictional JPEGs:

```sh
python3 -B check_labels.py --preview /path/to/new-labels
```

Preview needs no model. Inspect every image for clipped text, units and
column alignment. The same files can be selected in Fuel's photo panel.
For a separate backend-only check, first obtain approval for local inference
and follow [the model isolation requirements](SETUP.md#optional-server-vision).
Use a disposable local-only service without traffic from other clients.
Run **one case per deliberate invocation**, substituting the approved model:

```sh
python3 -B check_labels.py --send de-salt --model MODEL
```

This calls the checkout's vision adapter directly, not the authenticated
browser endpoint. It regenerates a fixed label in memory, never reads a
photo or diary, and sends one JPEG to loopback Ollama without the answer
or case name. Compare its SHA-256 with the preview. If different, inspect
the rendering environment and repeat preview before accepting the result.
Record the revision, image hash, installed model digest, case and errors.
Check each of the six cases separately, only within the approved scope:

| Case | Expected Fuel suggestion before manual corrections |
|---|---|
| `de-salt` | 208 kcal, not 870 kJ or 104 kcal per serving; 1.25 g salt, zero sugars, missing fibre |
| `en-sodium` | 178 kcal, 500 mg sodium, 2 g fibre; less-than sugars unknown |
| `de-liquid` | No usable suggestion for a per-100 ml table |
| `en-serving` | No usable suggestion for a serving-only table |
| `en-serving-first` | Right column: 196 kcal, 8 g fat, 22 g carbs, zero sugars, 3.5 g fibre, 9 g protein, 420 mg sodium. Saturated fat unknown, not 0, 1.5 or 3 g. |
| `de-units` | 8 g fat, 3 g saturated fat, 22 g carbs, 3.5 g fibre and 9 g protein. Leave kcal, sugars, salt and sodium unknown. |

For `en-serving-first`, the 50 g column comes first. Do not copy or
scale its 1.5 g saturated fat into the dash in the 100 g column. For
`de-units`, the 100 g column is clear but only kJ is printed for energy,
sugars are below a threshold and salt is in mg, not g. A calculation
such as 0.75 g salt is **not** a printed reading. A completely empty
suggestion also fails this case because other fields are readable.

Exit 0 with MATCH checks all printed fields and missing values, or absence
of a usable label for a control. Exit 1 with MISMATCH reports differences.
Unavailable, invalid responses and execution errors are **not passes**.
The adapter normalizes a valid unknown basis or all-null readings to no
suggestion. With a scripted response, change a nutrient to a string,
a boolean or an out-of-range value while keeping `basis: "unknown"`.
Require HTTP 502 from Fuel and exit 2 (not scored) in the separate
synthetic check. Older adapters could return a null label and falsely
pass these controls. Offline scoring cannot distinguish such an old
null response from a valid abstention. Even a valid abstention does
not prove the model interpreted the printed column correctly.
Keep simulated results separate. Clean renderings do not measure camera
quality, real packaging accuracy, food identification or portion error.

### Check the adapter without inference

The Python suite includes
`test_server.FuelServerTests.test_vision_wire_is_one_shot_private_and_does_not_lock_the_diary`.
It sends both tasks through the authenticated Fuel handler and connects the
adapter's HTTP client to a private socket pair. It does not open a model port
or contact Ollama. With the scripted reply held, a diary read must finish and
a second analysis must return 429. Check the single outbound image, request
fields, prompt language and schema, no session or diary markers, successful
chunked responses, and unchanged diary. The image is a placeholder, not a
decoding or recognition test.

Check `test_vision_requires_the_confirmed_model_in_the_reply` and
`test_wrong_model_cannot_pass_even_with_matching_readings` too. Keep the
scripted suggestion correct but change or remove the top-level `model` in
the service reply. Require HTTP 502 for both tasks, even for an unclear
label. The synthetic label command must exit 2, not score a match. Restore
the exact name and tag for the positive control. The offline scorers see
only the Fuel result, not the service reply, so they cannot check this
field or establish which model ran.

## Photographed label check

Before any approved inference, independently transcribe a nonpersonal
package's **per 100 g** column into a private reference file outside the
repository. Record its SHA-256 before seeing suggestions. Include all nine
fields below. Use numbers with decimal points, not strings. Use kcal, not
kJ; sodium is in mg and other nutrients are in g. Record salt or sodium
as printed, never convert one to the other. Write `null` for missing,
ambiguous or less-than readings, not zero. For a negative control with no
usable per-100 g table use exactly `{"label":null}`.

Try this synthetic example without a photo, ImageMagick or model:

```sh
(
  set -eu
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  cat > "$scratch/expected.json" <<'EOF'
{"label":{"kcal":208,"protein":12,"carbs":22,"fat":8,"sugars":0,
          "sat_fat":3,"fiber":null,"salt_g":1.25,"sodium_mg":null}}
EOF
  printf '%s\n' '{"label":{"kcal":208,"protein":12,"carbs":22,"fat":8,"sugars":0,"sat_fat":3,"salt_g":1.25}}' |
    python3 -B check_labels.py --score "$scratch/expected.json"
)
```

For an approved trial, pipe the **unedited successful label response body**
from `POST /api/vision` into that command instead. No headers, cookies,
request body, image or corrected diary values. Scoring is offline and
cannot be combined with `--send`. Record revision, model digest, language,
lighting, framing, sent JPEG dimensions and hash, both reported input
hashes and all differences. Test small print, glare, competing columns,
decimal commas, salt versus sodium, and serving-only and liquid controls.
Keep original and cropped attempts separate. Report failures, not just
successful retries.

Exit 0 means matching numeric readings (omitted optional response
fields equal null) or a matching negative control. The offline scorer
compares decimal values without a tolerance: 1.250 and 1.25 match,
but 1.2500000000000001 and 1.25 differ. It cannot recover precision
already lost before Fuel returned the response. Exit 1 means
a difference, including a missing or unexpected suggestion. Exit 2 means
not scored, including malformed inputs. Record unavailable requests
separately, never as null labels. Hashes identify input bytes, not whether
the transcription was correct or the response genuine. A simulated match
does not validate a model.

## Weighed plate check

Before any approved model run, weigh each distinct edible portion after
preparation. Group identical foods, choose explicit gram tolerances and
list acceptable search names **before** seeing suggestions. Keep preparation
distinctions (e.g. cooked vs raw rice). Freeze the reference with its SHA-256.
Use separate language lists if testing language fidelity. An empty array
is a negative control for an empty plate, not a missing measurement.

Enter the scale reading directly in grams. References accept 0.001–5000 g
and tolerances accept 0–5000 g, both in increments of 0.001 g. Use JSON
numbers with a decimal point for fractions. Do not round the measurement
to match the model's whole-gram estimates. For example, 10 g against a
9.7 g reading is within a 0.3 g tolerance but outside 0.299 g. The check
compares integer milligrams, not the rounded percentage in the report.

Try this synthetic example from the checkout, without any photos or service:

```sh
(
  set -eu
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  cat > "$scratch/plate.json" <<'EOF'
[
  {"names":["Cooked rice","Reis gekocht"],"grams":150,"tolerance_g":15},
  {"names":["Peas","Erbsen"],"grams":80,"tolerance_g":8}
]
EOF
  printf '%s\n' '{"foods":[{"name":"Erbsen","grams":72},{"name":"Reis gekocht","grams":165}]}' |
    python3 -B check_plate.py "$scratch/plate.json"
)
```

For an approved nonpersonal test, pipe only the unedited successful
`POST /api/vision` plate **response body** to the same command. Never
include request headers, cookies, image data or corrected diary entries.
Keep test files outside the repository. Record the Fuel revision, model
digest, language, lighting, framing, sent JPEG dimensions and hash, and
the reported hashes of the exact reference and response bytes. Test simple
and mixed plates, overlapping portions and more than one camera angle.
Count unavailable responses separately; do not retry until a result passes.

Rows follow reference order; suggestion numbers are one-based in response
order. Names match exactly after NFC, case folding and whitespace cleanup.
No fuzzy matches or picking the closest weight from duplicate suggestions.
Positive errors mean overestimates. The example gives +15 g and −8 g,
both within the inclusive example limits. These are not clinical thresholds.
Exit 0 requires one match per food within tolerance and no extras; exit 1
reports missing, duplicate, extra or out-of-tolerance suggestions. Exit 2
means not scored. Report all cases, including unmatched foods without a
gram error. A passing example tests scoring only, not real recognition,
food-database selection, nutrition accuracy or safety for medical decisions.

## Optional Android Bridge gate

Follow [Bridge build and device checks](android/README.md) separately from the
web release. Run `bash android/test/check-apk.sh` with the build SDK. After
signature verification run `bash android/check-apk.sh /path/to/signed.apk`
on the exact candidate and review its permissions. On an approved disposable
Android 14+ profile, verify the reviewed transfer, cancellation and permission
loss during the picker with synthetic records. For each nonempty selection
compare preview, exported keys and import choices. Test zero steps alongside
conflicting weights and unstaged sleep: only steps should transfer.
Import a latest weight of 71.25 kg. Check the history entry and chart
point label, change only age in Nutrition profile and recalculate. Log
the unchanged weight for that day and reload. Require both forms to
submit and the diary to retain 71.25, including after offline tab sync.
Check the JVM provider fixtures in `android/test/DayTest.java`: failure before
the first byte, after a prefix and on close after a complete write must all
report an unconfirmed save. On an approved test profile with a controllable
document provider, repeat those failures. Check both languages, no automatic
retry and any leftover plaintext files. Do not import them. Record actual
provider behavior separately from the JVM results.
Check a valid weight followed by a zero reading and an excessive step
total alongside valid staged sleep. Only sleep should be exported; no
older weight should appear in the preview or import.
In the Bridge 0.7 preview check both phone-day boundaries and their
offsets. For Vienna on 2026-03-29 expect 00:00+01:00 through the next
00:00+02:00 (excluded). Check midnight gaps and half-hour transitions
with the JVM fixtures. On the phone use dates in the allowed window.
Record time zone rule differences separately from arithmetic errors.
Check that neither boundary appears in the file.
In the signed-in import review, select a file and require no upload.
Choose **Check server day**: expect a start-only verification then
only date and generation, no measurements or diary changes. Compare
both limits with Bridge, including Vienna and Lord Howe transitions.
Check a deliberate browser/server offset disagreement produces a
warning. Replace the file during each request; stale replies must not
change the new review. Verify import still requires separate selection.
In v201, simulate a Vienna start at 01:00+01:00 on 2026-03-29:
the browser agrees with the clock but the previous second is already
March 29, so expect a warning. A real midnight gap in São Paulo on
2018-11-04 should start at 01:00−02:00 without a warning when rules
agree. Test invalid timestamps, an error field and HTTP 202. None
should display verified limits. Check failures send no measurements.
On Bridge 0.9, compare the **Saved** message with the preview in both
languages: same date, zone, start and exclusive end, no measurements
or session counts. Verify Save is disabled and changing selection clears
the result. Cancel the picker and test permission loss and failed close;
none may show the saved window. A successful export is not an import.
For Bridge 0.10, check the latest weight timestamp in both languages.
Use the JVM fixture for Vienna on 2026-10-25: 02:15:12.345+01:00 is later
than 02:45+02:00. Check both record orders, ties and invalid latest
values. On the approved profile use a completed day in range. Compare the
preview with known instants. With no weight selected or no in-day sample,
expect no weight timestamp. For an invalid or conflicting latest weight
expect the time but no kg or weight field. Check the timestamp is absent
from the file and all save results.
For Bridge 0.8 check the sleep preview in English and German at large
text sizes. With two records of 421 staged minutes, a 30-minute nap,
an unstaged session and a session with overlapping stages ending on
the chosen day, expect three usable records, one under a minute and
one invalid. Only 421 minutes should transfer. Check a wake exactly at
the exclusive end does not affect counts. Repeat with sleep unchecked:
no counts or minutes. Use the JVM tests for cases the provider refuses.
For Bridge 0.11, compare **Session end** with the recorded session end
in the preview zone, even if the last sleep stage ends earlier. Check
the offset during a repeated hour. End the two 421-minute records at
different instants. In both languages expect a warning instead of one
time, even when the discarded seconds differ. Reverse their order, then
add a longer usable record. Only its end should appear. Without usable
sleep or with sleep unchecked, expect no session end. Check that the
time and warning stay out of the file and save results.
Record Android and Health
Connect versions. Compare known overnight intervals across DST with the
preview, excluding awake stages and gaps. Verify separate providers are not
summed. Record any malformed fixtures rejected by Android separately from
Bridge validation. In the browser replace a valid preview with synthetic
duplicate fields or fractional step counts. Verify the review is cleared,
no entries are sent and selecting the original file works again.
At 320 px in both languages check that the entire review fits. Use a
file with 71.25 kg, 12 steps and 421 minutes against a day with 71.275 kg,
zero steps and 420 minutes (quality 4). Verify all three differences and
disabled checkboxes. With matching values check that all three remain
locked. On another day with no steps, import zero steps only. Confirm
that weight, sleep duration and quality survive unchanged after reload.
Delay reading a first file, then choose a second and check a measurement.
Neither late success nor failure of the first read should replace the
second review. A failed current read must clear all actions. Check that
two quick presses during one import send only one measurement request.
In v169 repeat with an open review and a delayed diary note save that
loads a second session's changes. Try occupied steps, weight, sleep,
disabled health tracking and a changed diary zone. Require no measurement
request and a dated local stop. Repeat without refreshing to check the
server refusal instead. With sleep disabled, select only missing steps
and confirm the request omits weight and sleep.
For v230, review weight, zero steps and sleep together with a later
weight already in the diary. Verify the four original goals beside
weight, including fractional values and the accessible description.
Change each of those goals in another session before importing. Expect
409 and no partial import. If the tab loads that change before sending,
expect no measurement request. Reopen after reload, check the new goals
and confirm that a deliberate import recalculates from the later weight.
Repeat with just steps and sleep selected: expect no target comparison
or recalculation. A water goal edit alone must survive a weight import.
After selecting all three values, record zero steps independently.
Check the dated refusal, unchanged targets and no partial import. Reload
and reselect the file: only weight and sleep should be available. On a
fresh date disable sleep logging after review and verify the whole import
is refused. Separately drop a successful reply: expect an unconfirmed
import, no automatic retry and three locked values after reload and review.
In an isolated browser, alter a successful reply after the server saves
the selection: omit zero steps, round the weight, change sleep quality
or return HTTP 202. Expect no Imported notice, no replacement of the
loaded diary and no resend. Reload to verify the actual saved values.
After step removal, test a reply still containing the original steps.
Require guidance to reload and verify that the steps were removed.
In a disposable diary restore a snapshot in the same time zone while
review is open (stop all writers first). In v90 only a start-only sync
request should leave the tab. Repeat the restore after that check but
before the import reaches Fuel: expect 409 and unchanged days and targets.
Reload and repeat the review to import successfully. Check stale step
removal with the same count in the replacement diary too.
Review a synthetic file with all three measurements under Europe/Vienna.
Change the diary zone to UTC in another session before submitting. Check
409 and unchanged days and targets. Reload, review UTC and verify the
selected values import under the original calendar date. Compare the
phone preview manually; the file does not encode the phone zone.
Import 0 and 7,353 steps on two dates in a fresh 30-day period. Select
the following day. Expect a dash, no Delete button, coverage 2/30 and
an average of 3,676.5. Use **Recorded days → View day** to select the
zero count. Verify navigation makes no write. Cancel deletion, then
confirm the date and count. Verify the other count and targets remain.
A JVM test or unsigned APK is not device acceptance.

## Server deadlines

Check 30-second undo and five-minute review expiry with simulated Linux
boot time, including a delay during validation and during SQLite writes:

```sh
python3 -B -m unittest -v \
  test_server.FuelServerTests.test_undo_expiring_during_restore_skips_writing \
  test_server.FuelServerTests.test_undo_expires_during_sqlite_write \
  test_mcp_changes.ReviewTests.test_suspend_counts_through_review_validation \
  test_mcp_changes.ReviewTests.test_review_expires_during_sqlite_write
```

For meal and weight undo, approval and decline, check that a final
deadline check one millisecond early allows commit. At or after expiry
require 409 and rollback, with no diary change or new receipt. This is a
check before commit, not a time bound on SQLite commit or reply delivery.
On an approved staging host, repeat across real suspend with synthetic
entries. Check the stored diary and receipts, not only whether the
browser button disappears.

## Optional local MCP gate

Keep disabled unless the operator has reviewed the launcher, local account and
downstream data handling. With synthetic records only, verify no socket by
default, restricted file permissions, single-scope discovery and denial of
ungranted calls. Test nutrition-only and food-search-only clients separately.
With only `nutrition-totals:read` check discovery of just
`get_nutrition_totals`. Use two portions with 100 and 50 kcal, zero
fat on both and protein missing on one. Expect 150 kcal, 0 fat and
null protein. Verify no names, times, water, targets or notes, including
on an oversized detail day. Check full nutrition, hydration, proposals
and comparisons remain denied. Revoke and check access stops.
With only `hydration:read` check missing, zero and positive water, no
targets or meals. With only `hydration:write` check proposal review and
revocation without reads. Add food search and verify meals remain denied.
In v191 use two synthetic clients with the same name to propose the
same water amount and date. Verify each action announces its request
number and date and describes the corresponding client and proposal.
Cancel both confirmations and verify no decision. Approve only the second,
refresh and decline the remaining request. Check each receipt and one
water addition. Repeat in German and English.
In v242 use a synthetic `weight:write` client and a diary with a
profile. Propose a weight earlier than the newest reading. Verify
the four goals in the signed-in request and confirmation. Cancel and
check no decision was sent. Change one goal in another tab, then
approve in the first. Expect 409, no weight or receipt, and the same
pending request. Repeat for calories and each macro. Reload, check
the new goals and approve deliberately. A separate water goal change
must survive. Check recalculation uses the latest reading and the
client still sees only proposal status, not goals. Decline a separate
request and check that decision sends no targets.
For shell v119, keep a disposable signed-in tab open across a test restore.
After restoring, enable a fresh synthetic client and propose water.
Verify the stale tab's **Check requests** returns 409 without pending
details. Check `X-Fuel-Generation` forwarding both ways for the list.
Strip the response header: even a fresh tab must hide the request.
Restore forwarding and reload. Check the proposal is still available.
Repeat with a restore between listing and decision: neither Add once
nor Decline should reach the new diary from that stale tab. Verify a
fresh decision and check the actual water total and client receipt.
Send an otherwise valid synthetic proposal with an unpaired JSON escape
(`\ud800`) as its RPC ID. Require parse error -32700, no pending proposal,
and a successful valid request on the same connection.
For a food proposal, select one product without a package serving and one
with a 150 g serving. Propose 75 g of each. After approval, open each in
Recent foods. Only the second should offer a serving shortcut. Check the
logged amounts and totals, then replay the request and verify one meal.
For both meal proposal tools, open a Vienna review and change the diary
zone to UTC in another tab without editing the schedule. Confirm the
original review still shows Vienna and approval returns 409 without a
meal. Review a new UTC proposal, approve once and check receipt replay
after switching back to Vienna.

For water versus sleep, test the narrow source grant with analysis and
sleep access, then try calories instead and verify denial.
With only `medication-plans:read`, check matching weekdays and both date
boundaries, identical rows, diary zone, and absence of IDs, notes, history
and proposals. Record a synthetic dose separately: the schedule result
must stay unchanged. Disable the chronic profile and verify denial. Check
that combined dose read/write grants alone still cannot read schedules.
For dose review in v192, create two synthetic schedules differing
only in leading, trailing or repeated spaces. Propose both on their
shared date and time. Check the separate name and dose space counts
in the summary, accessible description and confirmation. Approve only
the second and verify its exact record and an empty first slot.
Repeat with taken and skipped reports in English and German.
With only `attacks:read`, verify start-date migraine records without
trigger or medication notes, daily symptoms, wellbeing or proposals.
Add `analysis:read` and `sleep:read`: compare sleep with migraine, then
verify that fatigue and daily pain comparisons are still denied.
For pattern comparisons remove each required grant in turn and disable the
chronic profile. Compare counts and scores against the browser on the same
saved records, including missing dates, prior-day inputs, ties and PEM limits.
Alternate daily protein between two portions of 0.1 and 0.2 g and one
of 0.3 g over 30 days with alternating sleep durations. Require 30 matches
and no score (constant protein) in both clients. Repeat with distinct
0.00041 and 0.00042 g totals and check both values remain visible.
Check a corrected barcode and a recipe without exposing ingredient details.
Test both directions of `sleepQuality` with and without `sleep:read`.
Compare prior-day calories and wake-date quality, then quality and same-day
fatigue or migraine peak. Check 1–5 units, missing ratings, tied ranks and
the matched dates against the browser. Confirm duration still includes
unrated nights, including recorded zero minutes.
Revoke during an initialized session. Check disable survives
restart and neither stderr nor client listings contain credentials. Never use
an actual health diary to validate a new client.

## 1. Review and build

- Review the diff, exact package, supported platforms and outstanding changes.
  Review browser permissions, scripts, storage, outbound requests and data
  included in exports. Confirm service-worker upgrades retain no API responses.
- Run in a temporary environment with explicit data paths:

```sh
(
  set -eu
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  export FUEL_DATA_DIR="$scratch" FUEL_DB_FILE="$scratch/fuel.db"
  unset FUEL_CATALOG_DIR
  python3 -B -m unittest test_server.py test_auth.py test_provider_credentials.py \
    test_mcp_auth.py test_mcp_local.py test_mcp_protocol.py test_mcp_changes.py \
    test_check_labels.py test_check_plate.py
  node --test test_frontend.js
  python3 -B check_sleep.py -v
  nix flake check --offline --all-systems --no-build --no-write-lock-file
  nix build --offline --no-link --no-write-lock-file .#default \
    .#checks.x86_64-linux.package .#checks.x86_64-linux.module \
    .#checks.x86_64-linux.regressions
)
```

The example builds x86_64 Linux. Evaluate and build on the intended architecture.
The package check verifies the shell inventory. The `module` check
evaluates the NixOS defaults and overrides, including the private state
and service restrictions. Building it also runs the packaged commands
for direct loopback and an example HTTPS origin. It uses disposable
state and an OS-assigned loopback port, not the configured state or port.
Check both launches with `nix log .#checks.x86_64-linux.module` after a
local build. Expect the packaged dashboard, a private database and
authentication unavailable before provisioning. The example origin
uses simulated proxy headers; no proxy or systemd service is started.

The separate `regressions` check runs Python discovery and the
Node suite against the installed package's modules, dashboard and static
files. It also runs the separate sleep comparison check. Only tests and
the source-only migration and vision scoring helpers
come from the checkout. Use `nix log .#checks.x86_64-linux.regressions`
to check test counts and skips for a local build. Compare with checkout
results; investigate every skip. This does not exercise a booted service,
a real browser, an installed model, a phone or the deployment proxy.

`check_sleep.py` checks 352 synthetic comparisons: sleep duration and quality
against six health outcomes, and five intake measures against both sleep
measures. It covers both windows, both lags, ties, gaps, zero sleep and the
14-pair boundary. It checks the browser's exact date pairs in Node,
including excluded dates and which side was missing, and both scores
against a separate pairwise rank calculation. It does not exercise
MCP permissions, a rendered chart or any real health records.

In both languages, choose **Sleep & fatigue** and switch from the
Energy & PEM rating to **Fatigue (Yes/No)**. Check 14 matched wake dates
with five Yes and nine No answers under Migraine symptoms. Verify a
zero rating and a missing answer stay independent. Change a Yes to No:
the score must disappear. Check the same split with the previous day's
sleep, counting only matched dates. For local MCP use `fatigueFlag` as
the outcome, not `fatigue`; verify `attacks:read` cannot substitute for
`symptoms:read`.

Separately, check the first 15 dates of year 0001 with complete,
varying sleep and calorie entries. For both window lengths expect
14 prior-day pairs ending January 15, but only 13 and no score ending
January 14. Check that the browser lists no year-zero exclusions and
MCP returns a summary even for January 1 with lag 1 (zero matches).

On each supported Python version, check that an attack starting at
23:59 and ending at 00:00 the following day stays on its start date.
Require rejection of 24:00 for either timestamp on both import and write.
Older Python 3.14 services may have accepted it. Do not proceed if the
candidate cannot validate the previous version's latest backup.

### Boot the default service in a test VM

On x86_64 Linux with KVM available to the Nix builder, run this optional
check from the reviewed checkout. Use a local sandboxed builder. The first
build can require a large download of guest OS and test dependencies.
It is separate from the ordinary package and module checks above.

```sh
nix build --no-link --no-write-lock-file --option builders '' .#service-vm-test
nix log .#service-vm-test
```

The headless NixOS guest has only loopback. `nix/test-boot.nix` boots the
default module, not a second hand-written service. `nix/check-boot.py` is
guest-only: **do not run it on a host**. It uses a fresh guest state directory
and generates temporary passwords in the guest for the interactive setup.
The test does not activate a host service. A cached result is not a new boot;
to repeat a local build, add `--rebuild -L` and inspect that run's output.

Check for the actual stop and start of Fuel during the clean restart.
The guest checks the listening process and user, private file modes, selected
sandbox restrictions, Host/Origin and CSRF refusals, and one 375 ml write.
The diary and signed-in session must survive the service restart. Replaying
the same operation must still leave 375 ml. The scheduled snapshot must pass
the installed backup checker and contain the exact day. Resetting the
password must revoke both test sessions without changing the diary.

Then check the **automatic restart** in the same guest. A temporary
read-only connection holds the earlier SQLite view while Fuel confirms
another 125 ml. The main database file must stay byte-for-byte unchanged
and the write-ahead log (WAL) must contain more than its header. A manual
snapshot taken while the reader is open must restore the 500 ml day to
a separate guest database without copying local sync receipts.

Require all fifteen success messages, plus the systemd log showing Fuel's
main process killed with signal 9 and one scheduled restart. This failure
is **intentional in the guest only**. After the reader exits and the
service is killed, a new process must serve the same generation, diary
and current session. Replaying the 125 ml operation must still leave
500 ml. Reusing its ID with a different amount must fail. Both revoked
sessions must remain invalid and the earlier daily snapshot must still
contain 375 ml. A later successful check does not update an existing
daily snapshot.

Next, check the guest's **offline restore and rollback**. Expect two
more clean stops and starts (five starts so far):

1. The installed CLI verifies the daily copy and restores it to a new
   test path. Replacing the running guest diary must fail. After stopping
   Fuel, the guest makes its backup directory read-only. The daily file
   must still pass verification, but the restore must fail without changing
   the 500 ml day, generation or receipts. This tests refusal of an
   unsuitable safety directory, not disk exhaustion.
2. With the directory back at mode 0700, the restore must bring back
   375 ml. The printed safety copy must restore 500 ml at a fresh path.
   The guest uses that copy to undo the restore. Require 500 ml from
   the restarted service and 375 ml from the second safety copy.
3. Expect three different diary generations. The current session must
   still work and the two revoked sessions must not. The original 125 ml
   request must get 409 after each restore, as must an unsent edit from
   the intermediate diary after rollback. Only the new generation row
   may remain in the local sync log. A fresh 25 ml addition followed by
   an identical replay must leave exactly 525 ml.

Next, check **storage exhaustion**. Only after the earlier checks, the
guest stops Fuel, resets the unit's start counter and starts the same unit
a sixth time on a separate 8 MiB tmpfs with fresh credentials and diary.
Never reproduce this on a host. Look for both messages:

- **Full filesystem:** a 200 ml entry and manual snapshot are saved first.
  With an older SQLite reader open and only two 4 KiB blocks left, a new
  75 ml edit must return HTTP 500. Check for a partial 8192-byte WAL,
  no free blocks and an independent write failing with ENOSPC. The
  original day, generation and receipts must remain unchanged. A manual
  backup must fail without publishing a file or changing the earlier copy.
- **Space restored:** without restarting Fuel, retry the same operation
  and replay it. Require 275 ml, the expected receipt and a conflict if
  its ID is reused with another amount. Restore the two manual snapshots
  to separate fresh paths and check for 200 and 275 ml respectively.

Finally, check **scheduled rotation** on that guest filesystem. Look for
two more starts of the default service, one expected daily backup failure
in the service log and both final messages:

- **Failed rotation:** the guest seeds eight older daily files from the
  200 ml manual copy. The newest of the eight has an incorrect checksum
  but passes SQLite integrity checking. The CLI must reject it. On startup,
  require a failed scheduled status, a new restorable 275 ml daily file
  and all ten existing files unchanged. The oldest must still restore
  200 ml. Replaying the 75 ml edit must not add water.
- **Rotation resumed:** a new 25 ml edit succeeds despite that failure.
  With the service stopped, the guest preserves the damaged file separately
  and replaces it from its verified original. Expect verified status on
  startup, the newest seven daily files and both manual copies. The 275 ml
  daily file must be unchanged even though the live diary now contains
  300 ml. If UTC midnight intervenes, check the next day's copy separately.
  Confirm the new edit replays without changing the diary or receipts.

These are startup checks, not a wait for the hourly timer. They exercise
verification before pruning, not interrupted deletion or off-site recovery.
This covers one partial WAL write on a bounded test filesystem and process
loss after a separate confirmed write. It does not simulate a machine crash,
power loss, physical media faults or every failure point. It does not check
your host, overrides, HTTPS proxy, backup custody, device or external clients.

### Check HTTPS in a test VM

On x86_64 Linux with a local sandboxed KVM builder, run this optional
test separately from the default-service VM:

```sh
nix build --no-link --no-write-lock-file --option builders '' .#https-vm-test
nix log .#https-vm-test
```

Use `--rebuild -L` for fresh boot evidence. The first build may download
guest and proxy dependencies. `nix/test-https.nix` runs the Fuel module
with a non-default HTTPS origin and a separate nginx process inside a
headless guest with loopback only. The guest generates a temporary TLS
certificate and provisions a synthetic login. **Never run the guest
scripts on a host.** The fixture is not a production proxy configuration.

Check all 17 `HTTPS:` results from `nix/check-https.py`:

- The proxy refuses a second loopback source, a wrong host and a missing
  port on a public route. The installed worker and shell assets arrive
  unmodified with the version marker. Dashboard policies match Fuel.
- The client verifies the certificate and hostname. Login sets a secure
  session cookie. The diary generation matches a start-only sync check.
  Missing and wrong origins and missing CSRF must fail without a write.
- A non-ASCII note survives a round trip. Large synthetic photo requests
  reach Fuel's disabled-analysis response only after JSON parsing. Test
  both fixed-length and chunked client uploads, including a complete
  1,000,000-byte object and the same object missing its final brace.
  At 1,000,001 bytes the proxy must return 413 for a declared length
  before the body is sent and for a chunked body as it arrives.
  The diary stays unchanged during the upload checks.
- Alternate two sessions on the same client TLS connection. Check the
  session-only and 30-day cookie attributes, distinct session and CSRF
  values, and refusal of both crossed CSRF combinations without a write
  or receipt. A request without a cookie must still get 401.
- Interrupt the same 125 ml operation twice, each on a new HTTPS
  connection. Pad the valid JSON to 65,536 bytes with spaces. First,
  omit the last space but declare the full length. Then send all eight
  8 KiB chunks but no zero chunk. For each disconnect, check the guest
  proxy's final record: status 400, no upstream selected and the exact
  received byte count including headers and framing. This is a proxy
  observation, not a response read by the disconnected client. Verify
  the original diary through the API and unchanged days and receipts
  in SQLite before proceeding.
- Submit the complete 125 ml operation on a separate HTTPS connection.
  Leave the response unread. Verify the commit and receipt independently
  in SQLite, then close the connection. Sign out the first session.
  Its original request must now get 401. The other session must still
  be able to save 25 ml. Retry the
  original JSON bytes with chunked transfer in that session: require its
  original ID and the current diary, not an earlier copy. Changing the
  amount under the same ID must give 409. Verify 150 ml and exactly two
  matching receipts.
- In the guest only, hold SQLite's writer slot without changing any
  rows. Send a new 75 ml edit. Disconnect after the service opens the
  diary's WAL shared-memory file. Require proxy status 499, the Fuel
  upstream and the full request length. While still blocking the writer,
  verify the unchanged days and receipts independently.
  First hold the lock through the five-second wait until Fuel closes its
  SQLite connection. Verify 150 ml and no new receipt after release.
  Then repeat with identical bytes and the same disconnect, but release
  the writer promptly. **Before retrying**, require 225 ml and three
  matching receipts in SQLite, and the same diary over HTTPS. Replay
  the original bytes and require the same ID, diary and receipts.
- Verify the second logout and the original client TLS connection used
  for the session checks. The guest service journal must show one Fuel
  start and no request traceback.

These are HTTP/1.1 checks against a disposable origin. The interrupted
uploads stop before forwarding. The unread reply case waits for a commit.
The writer contention cases disconnect after forwarding but before
commit, not during the commit itself. They do not test browser retries.
A missing reply alone cannot distinguish these outcomes.
The photo payload is filler, not a decodable photograph. This does not
test a browser, a model, public trust or renewal, deployment access
controls or rate limits.
Repeat the relevant checks on the actual approved staging path below.

## 2. Prepare a separate staging site

- Obtain approval for the staging machine and test site. Confirm one writer,
  a private service user, distinct scratch DB and auth directories, no shared
  production paths or mounts, no real provider tokens, and a dedicated origin.
  Do not point an older installation at the new DB. Do not enable catalog
  updates implicitly.
- Follow [SETUP.md](SETUP.md#tls--reverse-proxy). Keep the backend on loopback.
  The proxy must restrict clients upstream, terminate trusted HTTPS, reject
  unexpected hosts, preserve the exact Host (including nondefault port) and
  browser Origin, and pass cookies and CSRF headers. Never synthesize Origin.
  Verify complete JSON uploads with a single byte count on the backend
  connection, including a non-ASCII note and a large synthetic photo
  request (model disabled). Check both known-length and streaming uploads
  if supported. Verify private buffering, limits and cleanup. Do not log
  bodies or credentials.
  Preserve the response policies and `X-Fuel-Shell` on all shell responses.
  Preserve `X-Fuel-Generation` on signed-in diary reads. In v58 queue a
  synthetic note offline, then stop the disposable backend and restore a
  test snapshot. On reconnect verify the queue pauses after a start-only
  request without sending the note. Before reloading, check that the stale
  tab cannot enable logging or save a copy. Repeat with the header stripped.
  In a separate v115 tab without offline logging, repeat the restore
  before confirming a recurring meal. Expect only a start-only request;
  with the header missing expect no request. Restore again after the
  start-only response but before the meal request: expect 409 and no
  change to meals or recent foods. Reload and verify a fresh confirmation
  logs once. Check manual foods and Favorites as well.
  For v229, save three Favorites with the same name, calories and
  protein but different portions. In both languages, check the expanded
  foods and quantities, distinct accessible action names and one-tap
  Log of the middle meal. Remove a star, tap the same spot again, and
  cancel the new confirmation. Verify the moved Favorite remains.
  Cancel and confirm from meal details too. Check diary entries and
  schedules are unchanged. Simulate a changed list in a successful
  reply. Require a warning, no automatic retry and a reload to verify.
  Repeat both restore timings with the v116 sleep, daily check-in,
  migraine, dose, medication schedule and recurring schedule forms.
  Keep the original values and zone identical across the restore to
  isolate the destination check. Expect a diary warning with input
  retained, no saved change, then a successful fresh save after reload.
  On a narrow German display check both medication titles fit.
  Repeat both restore timings in v117 for notes, pain, weight, water,
  Favorites, nutrition targets and deletion of a matching meal or weight.
  Check stale saves leave days, Favorites, profile and targets untouched.
  After reload check fresh changes persist and both fresh deletions can
  be undone. Check the original date and values, not just status codes.
  For v137, display two different meals. Remove the first elsewhere,
  then save a note in the original tab without redrawing the meal list.
  The original first delete button must warn without sending a deletion
  or removing the second meal. Repeat with a changed weight by opening
  Analysis while the note save is pending. Also change each record
  after the delete preflight: expect a conflict, not a deletion.
  Reload, confirm the new values and check a fresh delete and Undo.
  In v216 log three similar meals with different products. Click the
  first delete button twice in the same spot, about 300 ms apart.
  Verify only the first meal was deleted and **Undo** restores all
  three in order. Hold a delete reply and try a weight deletion in
  Analysis. Also try after a date change and while holding the Undo
  reply. Expect no second deletion. Check **Done** closes the offer
  without restoring; repeat with expiry. A fresh click must work again.
  Repeat starting with a weight, and check both languages at phone width.
  In v217 log two identical meals and a different one. Drop the reply
  after deleting the first. Click the same spot again. Verify only one
  deletion reached the server and the tab pauses both kinds of delete
  buttons. Reload to check the remaining two meals. In two tabs with
  the original three, delete the first in one tab. Expect 409 in the
  other despite the identical neighbour. Undo in the first must work.
  Repeat with HTTP 202 after a delete and with a restore reply missing
  one identical meal. Check for an unconfirmed result, not success.
  Test an unchanged weight after deletion and a rounded weight after
  restoration. Check the original date and server state each time.
  In v232 enter 71.275 kg and 80 kg on consecutive days. With a profile,
  edit a macro goal in a second tab. Cancel deleting the older reading
  in the first tab: expect no request. Confirm from that same stale view:
  expect 409 and both weights and the new goal intact. Repeat for all
  four goals. Reload, confirm the updated values and delete. Verify
  recalculation from 80 kg and Undo restoring the reading and manual goals.
  Change a goal only in the Undo response: expect an unconfirmed restore
  and paused deletions. Check both languages and both widths.
  In v235 repeat the second-tab goal edits while logging 72.375 kg
  over the older weight. Expect 409 without a write, then a deliberate
  save after checking the new goals. Repeat with tab logging. Cancel
  **Review targets** and verify no send. Change another goal before
  confirming and expect another conflict. Hide a successful reply;
  retry the exact operation after editing a goal. Verify that the
  receipt replay preserves that edit. Check **Keep server** discards
  only queued weights for the same date. Older servers must reject
  guarded requests without a fallback write.
  In v118 repeat for a profile edit, timezone, language, theme, inert
  integration preferences and My foods. Check the restored profile,
  targets, settings and foods remain unchanged. Confirm language and
  theme selectors revert. With the generation header stripped, choose
  a different sign-in language: expect a warning, local display only
  and no settings write. Restore forwarding and check persistence.
  In v220 start on **Today** in `Pacific/Honolulu`. Save
  `Pacific/Kiritimati` and hold the reply after commit. Return to Diary
  and start a manual food entry. Release the reply. Check the draft
  and focus survive and the selected date, heading and food logger
  agree. Log the food and water and verify both on the displayed date
  after reload. Repeat in reverse and with weight in Analysis, including
  queued edits. Choose **Today** to reach the new day. Repeat without
  leaving Settings: a selection of Today should follow the new zone.
  Try a lost reply, HTTP 202 and a different or missing zone. Expect
  no success or local date switch; reload to check the actual save.
  Do not rewrite or minify the dashboard:
  the script hashes must match its inline script bytes. Disable proxy caching
  and logging of request bodies, cookies, credentials and query strings.
- Verify a clean browser can load the public shell but not diary data before
  login. Sign in, save a synthetic record, reload it and sign out. Verify
  Secure/HttpOnly/SameSite=Strict cookie attributes without copying values.
  Verify the signed-out API no longer returns the diary. Review access controls
  and rate limits: the shared login throttle can deny access to all users.
  Open two signed-in tabs. In one, start an export and queue an offline
  note. Sign out in the other. Check the first shows login without a request,
  the old link is revoked and reauthentication restores the queue paused.
  Verify only an explicit Send all applies the note. With cross-tab messaging
  blocked, require local cleanup and server revocation, then a 401 on the
  other tab's next authenticated read.
  For v214, keep a separate encrypted draft and refuse removal of the
  pending tab queue in a disposable browser. Cancel sign-out once, then
  confirm. Check that the warning does not block sign-out or expose entry
  contents. Verify both languages, including when server sign-out is
  unconfirmed. Restore tab storage access, sign in again and check for
  paused edits. Discard just the tab queue and reopen the encrypted draft.
  Export twice in one tab using synthetic notes. Verify both JSON files
  before sign-out. After sign-out neither old download link should work.
  Repeat with a server-side sign-out followed by a 401 in the exporting tab.
  Check existing files separately and remove them with the disposable profile.
- For v213, export a multi-year synthetic diary with missing, fractional
  and older numeric-string weights, hidden health records and recurring
  meals. Compare the downloaded JSON against the prior shell, excluding
  only the export timestamp. Check ordered dates and weight precision.
  Measure time to prepare the download separately from file transfer.
- In a private scratch directory rename a disposable snapshot to a
  diary filename. Check that startup refuses it before listening, with
  scheduled backups on and off. Verify unchanged bytes, no SQLite
  companions, successful `--check-backup` and a fresh-path restore.
  Separately start with a zero-byte file and no companions. Verify an
  immediate manual backup succeeds before the first diary request.
  Point the test server, restore and JSON migration at a disposable
  `.server.lock` destination. Verify all refuse it, the lock remains
  empty, and the original diary can still start.
- In separate scratch databases with no logged days, seed only a personal
  food, a meal schedule or a medication schedule. Start Fuel with scheduled
  backups enabled. Check for verified status, restore the daily snapshot
  to a new path and compare the entire collection. An empty database
  should report waiting, with no scheduled file.
- For v212, record the UTC snapshot date and **Last check**. Add a
  synthetic entry, then refresh status before the next check. Neither
  timestamp nor file should change. Restart on the same UTC date.
  Expect a later check time for the same file. Restore that snapshot
  to a new path and verify the later entry is absent there but still
  present in the live test diary. Verify a failed check also reports
  its time. Without `X-Fuel-Backup-Checked` expect an unavailable time,
  not the time of the request. A pending read, HTTP 202 or invalid date
  must not show a previous verification. Check both languages.
- In a disposable SQLite fixture with two weight fields in one day row,
  verify an unrelated water change fails without changing the original
  row or committing a receipt. Manual backup and in-place restoration
  must fail too. Restore a separate good snapshot to a fresh path.
- In separate disposable copies, add a `days` or `profile` row to
  `meta`, or replace the settings object with a JSON array. Repeat
  the refusal and preservation checks above. Add each conflicting key
  separately to a disposable snapshot and verify that the candidate
  refuses both checking and restoring it even if SQLite integrity passes.
  Confirm a sparse older diary with missing settings still round-trips.
- On separate disposable diaries, repeat with two NULL day keys and
  with tables missing constraints that allow duplicate dates, duplicate
  metadata keys or a second profile. Check the original rows and sync
  receipts, not only the status code. On disposable snapshots, duplicate
  an existing day or metadata row without changing its value. Require
  refusal even though combining the rows would yield the original
  document checksum. Do not repair real diaries by dropping rows.
- Try starting the candidate with a disposable non-Fuel SQLite file
  and separately with a synthetic diary missing a table or containing
  an extra populated column. Require refusal before listening, even
  with backups off. For standalone DELETE-mode fixtures, compare bytes
  before and after the refused startup, backup and in-place restore.
  Add an extra column to a disposable snapshot without changing the
  stored checksum. Check that verification, restore and rotation refuse
  it. Verify a separate good copy restores to a fresh path. A standard
  diary without a sync log must still start, accept an edit and back up.
- In an isolated test diary, sync 125 ml and retry the identical request.
  Verify one receipt and 125 ml. In a separate disposable fixture, store
  that receipt ID as bytes instead of text before retrying. Even if SQLite
  integrity passes, require refusal with 125 ml and the original rows
  intact. Check refusal before listening, backup and in-place restore.
  Repeat with a missing generation alongside receipts and with a receipt
  table missing its primary key. Do not edit real receipts or replay an
  old operation against a restored diary.
- In disposable databases only, give the days table a uniqueness rule
  on the JSON value with `ON CONFLICT IGNORE`, then `REPLACE`. Start
  with two dates differing only in water. Try a sync edit that would
  make both serialized rows identical. Require a failed save, both
  original rows and no new receipt. A normal diary must retain both
  dates after that edit and its exact retry. Separately try restoring
  case-distinct extension keys into a test diary with a case-insensitive
  metadata key and the same conflict policies. Check refusal, the
  original generation and receipts, and successful recovery of both
  keys at a fresh path.
- In a disposable directory on the intended filesystem, check whether
  `test_snapshot_and_fresh_restore_publish_with_one_name` ran or skipped.
  On supported Linux systems, stop a synthetic publisher immediately
  before and after the no-replace rename. Expect no final file before,
  one private singly linked file after. Check the daily snapshot and
  restore it to a new path; verify a fresh restored diary opens. Test
  competing publications to the same absent name: exactly one must win.
  Report fallback separately; neither test simulates power loss.
- In a separate scratch archive with two older daily snapshots, damage
  the newer checksum. Start with retention two and verify failed status,
  today's new snapshot and both older files unchanged. Restore the oldest
  to a new database. Repeat with retention one, then recover the damaged
  fixture from an independent copy and verify normal rotation resumes.
- In a disposable directory, verify restore refuses a destination named
  after a snapshot plus `-wal`, `-shm` or `-journal` and the reverse.
  Confirm the source and any existing database remain byte-for-byte intact.
- Start a disposable server, then try the same database on a different
  port. Require a writer-lock refusal before listening. Check a manual
  backup while the first server runs, stop it, and verify a new server
  can start without deleting the lock file. Test a separate diary as a
  control. Do not run older and newer writers together.
- Before upgrading, check the configured diary filename is not a symlink.
  In a scratch directory point a file symlink at an existing diary and
  then a missing one. With scheduled backups enabled and disabled, verify
  startup refuses both before creating a lock, database or listener.
  Use the actual existing file as a control and verify manual and daily
  snapshots can be restored.
- With a missing and then an empty disposable database, leave a synthetic
  `-wal`, `-shm` or `-journal` beside it. For each, require startup refusal
  without creating or populating the database or altering the companion.
  Repeat through an alias to the diary. Separately restart with a valid
  database and uncheckpointed committed WAL; verify the latest entry.
- In a temporary directory, attempt a forced migration with explicit
  paths while the disposable server is running. Expect refusal and the
  same diary generation. Stop all writers, repeat with different synthetic
  days, then check and restore the reported pre-migration snapshot to a
  fresh path. Verify the old days there, the new days in the migrated
  database and the original incoming bytes in the JSON backup. A failed
  safety snapshot must block replacement.
- Rehearse a checked manual backup, restore to a fresh scratch database and
  compare the synthetic record. Rehearse reverting to the previous package
  with a compatible scratch DB. Recheck that the service worker updates and
  does not serve a mixed-version shell after rollback. For both directions,
  test a running tab while the next worker waits, check Device check for a
  pending update, then close every client and relaunch. Check the actual HTML
  and script versions before and after the switch, not just cache names.
  From v207 compare **Worker for this window** with **Waiting worker**
  before closing. A lower waiting number should show a rollback warning.
  Test a waiting worker that does not answer: report its version as
  unavailable, never substitute it for the controller. After relaunch,
  verify the new controller and check that the waiting row is gone.
  Older releases may show only the generic update notice.
  Verify a cold launch both with the network disconnected and with the proxy
  returning 503 while only the backend is stopped. With a saved copy, check
  that offline unlock actually works, not just that the shell opens. A v29
  worker can mix new HTML and old scripts during transition and may display
  the proxy error instead of the offline shell. Close all clients and verify
  the active version before relying on offline access. Do not clear browser storage
  or use a forced reload as a substitute for testing the update path.

## 3. Physical phone acceptance (owner operated)

Use only the approved synthetic HTTPS site. Record device type, OS, browser
version, build revision and outcomes, not identifiers or personal screenshots.

On a disposable diary with 1,460 consecutive days of synthetic weight,
steps and sleep ending today, check Diary navigation and note saves for
stalls. Expect a streak of 1,460. Leave only sleep and steps today and
expect 1,459. Add a note today and verify 1,460 returns after saving.

1. Open Settings → Backup & export → Device check. Run it in the browser and
   installed app. Record the controlling and any waiting shell markers
   for each, separately from the deployed revision. It checks API
   availability, small temporary storage writes,
   cached scripts, both offline catalog indexes, a temporary lock and a
   generated encryption round trip. It does not open the
   camera, measure disk capacity, upload results or prove offline startup.
   Check **Local JPEG barcode test** separately from API availability.
   Expect the generated EAN to pass without a file prompt, lookup or
   image transmission. In an isolated test browser, simulate a rejected
   bitmap decode and a blank JPEG. Both must fail the barcode test
   even with the API available. Restore decoding and repeat. This does
   not substitute for the physical photo or camera checks below.
   In an isolated test profile, substitute a cached 204 for a script
   and an empty CSP header for the dashboard, one at a time. Expect
   **Cached app and scripts** unavailable. Restore each response, then
   evict each of the four icons separately. Only **Cached installation
   icons** should fail. Verify the check makes no network requests and
   rerun after restoring the original responses.
   In a disposable browser profile only, remove the cached dashboard,
   vault script and both public catalogs. Verify missing results without
   network requests during the check. Reload online, search locally
   without a store filter and repeat. Stop the test server, cold-start,
   unlock the same synthetic copy and search both catalogs. Verify a
   different release cannot refill an evicted script.
   In a disposable worker, simulate Cache Storage open, read and quota
   failures after activation. Check online navigation and product search,
   refusal of mismatched scripts and use of an older readable catalog
   after a failed refresh. Restore cache access and verify offline startup
   separately. Do not fill a real device's disk to simulate quota errors.
   In v199 unlock a disposable copy with Food search while offline.
   Simulate a failed read of just one catalog. Check the warning and
   results from the other catalog. Restore access and search again
   without locking. Require a local retry of the missing catalog only,
   no network request and no draft change. Repeat with the catalogs
   reversed, then save a portion and check it after a cold restart.
2. Install and launch the PWA. Verify German and English, light and dark,
   portrait/landscape, keyboard visibility and large text. Confirm no clipped
   portion, save or cancel controls.
3. Deny camera and confirm manual entry still works. Grant camera only for the
   test, scan known EAN-8 and EAN-13 labels, check digits before Lookup and
   confirm camera stops on success, cancel, leaving the view and timeout.
   Verify each label separately, then test both side by side and stacked
   across the sampled rows in a photo and camera frame. Competing reads
   must not replace typed digits or trigger Lookup. Verify the camera
   stops on ambiguity and a fresh single-label scan works. Record missed
   labels separately; the decoder cannot rule out unreadable codes.
   Leave permission unanswered for over 30 seconds, then grant it. Verify
   no frames are processed or digits entered, the camera indicator clears,
   and a fresh scan works. Check sleep/resume during scanning separately.
   Try a curved label and dim light. Select a nonpersonal meal photo and log
   two reviewed portions as one meal. Rotate a sideways sample label. Test
   both drag and edge controls, cancellation, cropping and restoration. Verify
   the final preview contains only the intended region before any separately
   approved model test. Include JPEGs stored sideways (EXIF orientations
   6 and 8), mirrored and upright. Use distinct corners and a bright border
   outside an asymmetric selection. Repeat after rotating manually. Compare
   the applied preview **and** the decoded outgoing JPEG with a separately
   oriented reference crop: require the intended corners and no border.
   Checking the outgoing image against the preview alone can miss a shifted crop.
   In v234, stage two 75 g portions from the same label (208 kcal and
   10 g protein per 100 g). In the second portion picker change only
   protein to 9.5 g. Match both 156 kcal portions by protein (7.5 vs
   9.5 g) and the hand-adjusted marker in each Remove button's accessible
   name. Cancel removing the second, remove the first without a prompt
   and recheck position and values. Log once and verify 9.5 g, not
   7.5 or 10 g. With a scripted plate suggestion, change the grams,
   check the inline amounts and repeat via **More options**. Verify an
   unknown macro shows a dash and a known zero stays zero.
   In v238 use a previous date. Stage two portions, choose midnight
   and leave a typed label unfinished. Use **Enter portion totals**
   to log a different food. Check that Manual describes the separate
   entry, clears only its unchanged fields and keeps the photo, edits,
   plate and clock. Hold the reply while editing Manual again. Expect
   the newer text and focus to survive, but only the original food in
   the diary. Repeat after hiding a successful plate reply: **Retry
   same save** must still use the original request, not add another
   plate. With tab logging enabled, try Manual and the plate separately
   while disconnected. Reconnect after each without touching Send.
   Check for a browser online event, a fresh diary check and one
   receipt per edit; distinguish automatic delivery from a timed retry.
   From v218, with the offline notice visible and part of the preview
   above the screen, choose Crop. Start dragging immediately. Check that
   the preview stays still and that all four edges match the drag.
   Edit a simulated label, adjust the crop and cancel. Check
   focus returns to Crop and verify the same preview, readings, edits
   and barcode. Repeat with a selected food and corrected grams. Stage
   it, cancel another crop and remove the portion: the same suggestion
   should be editable again. Open Crop during encoding: releasing the
   encoder must not send the image. After dispatch, a late reply must
   not replace the review even after cancelling the crop.
   Verify no retry. In v240, collapse the suggestion and typed label
   sections, stage a portion and set midnight. Decline **Apply crop**:
   check the outline and all four sliders, then cancel the crop to see
   both edits again. Repeat and confirm with the keyboard. Check focus
   returns to **Crop**, the selected pixels replace the preview and both
   reviews clear. Neither action should upload or save. Portions and time
   stay. Apply another crop: no prompt without a review. Completing a
   photo replacement clears the staged portions and time too.
   In v226, start with a corrected suggestion, a typed label, a staged
   portion and a chosen meal time. Try a corrupt file, a preview narrower
   than 64 pixels, an unsupported type and a file over 12 MiB. Verify the
   previous photo is clearly identified, all edits and time remain, and
   no analysis or diary request starts. Decline a valid replacement
   while cropping; verify the same edges and original image source.
   Scroll the page between drag samples: the previous edges must return
   with a warning. Repeat with a stationary preview and check the crop.
   Finally accept a valid replacement: verify the draft clears and
   rotating the new photo shows the correct pixels.
   From v231, rotate before editing, then stage a portion, set midnight
   and edit both a simulated suggestion and a typed label. Collapse the
   forms. Cancel Rotate, Restore original and Remove photo. Verify the
   same pixels, values, staged portion and time. Accept a rotation:
   only the reviews clear. Repeat with Restore original. Confirm removal:
   all draft items clear and focus returns to Choose photo. Try a fresh
   untouched preview: removal is immediate. Check for no upload or save
   from any of these actions.
   In v223, with no model, choose **Enter label per 100 g**. Enter
   208 kcal, 12 g protein, 22 g carbs, 8 g fat, 0 g sugars and 1.25 g
   salt. Leave fibre blank. Check that salt and sodium together are
   refused. At 75 g, expect 156 kcal, 9 g protein, 375 mg sodium, zero
   sugars and unknown fibre. From shell v243, check **For 75 g** in the
   picker before adding: sodium 375 mg, sugars 0 g, fibre and saturated
   fat shown as unknown. Compare the expandable 500 mg per 100 g.
   Edit calories, change grams, and check that the line clears until
   you restore 75 g or discard edits. At 50 g expect 250 mg. Repeat
   using a suggested label with sodium in mg instead of salt. Verify
   no photo upload, model lookup or save **during typed entry**
   through **Add to plate**. Log once, reload and verify the portion.
   Compare **Enter portion totals** using the already scaled values.
   Repeat with a simulated label result open. Check distinct names,
   barcode fields and errors. Only edited suggestions should show model
   readings. A new result must not replace typed values. Check both
   forms through crop cancellation, rotation and photo replacement.
   With a simulated service, use a detailed synthetic
   preview whose JPEG exceeds 675,000 bytes. Check that the single sent
   JPEG fits, both opposite corners remain visible, and the original preview
   stays unchanged. Start cropping during local encoding and verify no image
   is sent. Hold local encoding for both plate and label tasks. Close and
   reopen each panel, then test switching tabs. Release the encoder and
   verify zero image requests until a fresh confirmation. Separately test
   leaving the page after dispatch; never assume the upload was recalled.
   From v170 use synthetic photos and a local test model. Restore a
   disposable diary before upload: require only a start check after
   confirmation, no photo POST. Repeat between that check and upload:
   expect 409 and no model call. Close the panel during the check and
   verify no upload. Check both tasks, retained edits, and a fresh
   approved send after reload. Never forward generation to the model.
   In v204 intercept model lookup, start check and analysis separately.
   At each step simulate HTTP 202, a redirected response and a 200 with
   an error field alongside valid data. Require no confirmation on a bad
   lookup, no upload on a bad lookup or check and no replacement of edits
   after a bad analysis reply. Check both tasks, both languages, no retry
   and a fresh confirmed request after recovery.
   In v209 repeat with a 200 containing two valid foods followed by a
   third without grams, then a label missing a required field. Check
   that neither replaces the edited review, even when switching tasks.
   Verify that a label with all four required fields null and sugars
   recorded as zero opens for review. Empty foods and a null label
   should keep earlier edits without reporting an analysis failure.
   In label review, clear a suggested zero, enter zero for an unknown,
   and change 1.25 g salt. Check for distinct original readings (zero,
   no reading and 1.25 g, not 500 mg). Verify no new request, the
   spoken descriptions on focus, and that restoring a number clears
   its hint. Only the corrected values should reach the portion picker.
   Edit a label name and protein value, then decline a plate analysis.
   Verify both fields remain editable. Simulate an unavailable model and
   an empty reading; neither should replace the edits. Accept a successful
   plate analysis, change grams and check that an empty reply preserves
   the correction. Stage it. Reframe and verify that the review clears
   while the staged portion remains, with no diary write.
   Simulate “rice” at 120 g. Choose a match, change to 75 g, then
   browse the local matches. Check the first choice clears, focus moves
   to the first result and no request is sent. Check both page limits
   and a new search. Stage a later-page match and verify the saved food,
   75 g amount and scaled nutrients. Repeat in German on a narrow phone.
   In a disposable profile, simulate both public food lists being
   unavailable with no cached fallback. Check that the suggestions
   name both missing lists. Stage a portion from My foods and select
   another. Restore Austria, then Core. Use **Retry food lists** after
   each change. Verify only missing lists are requested, with no search
   terms, photo upload or diary write. While a request is pending,
   change a search and choose a match in another row. Confirm updated
   results for the current unselected search, with selections, grams
   and staged food preserved. Check keyboard focus and repeat in German.
   Stage two products with the same name, grams and calories but
   different brands and barcodes. Verify both visible rows and spoken
   Remove actions identify the intended product. Remove one by keyboard.
   Check focus on the remaining portion, log the plate and verify its
   barcode and nutrients. Repeat with the other product on a narrow phone.
   For a simulated label, type `04184189` and check for a digit warning.
   Correct to `04184188`. Check the portion, then save to My foods.
   Verify no product lookup, new analysis or meal write. Try that code
   again with different nutrients: require a warning, not a replacement.
   With the field blank, check the separate portion. Look up the saved
   code in Barcode and in a refreshed encrypted Food search copy.
   Repeat with a 13-digit code and a conflicting save from another tab.
   For v159 reload with an unavailable diary zone near a date boundary.
   Expect a blank required date, not the device day. Choose a different
   date, check Diary and Analysis navigation, the missing streak and
   the date actually saved. Decline the offline window confirmation,
   verify unchanged storage, then accept. Check both ends of the 30 days
   after a signed-in send. Restore a supported zone and check Today.
   For v158 simulate an unsupported diary zone and then a missing zone
   in the loaded settings. Try a manual meal, a picker portion and a
   Favorite. Check for a localized refusal without a request or queued
   meal, and unchanged inputs. Restore a supported zone and verify
   the diary clock rather than device time on the selected date.
   For v157 use a simulated label with 208 kcal and 1.25 g salt per
   100 g. Leave Printed serving blank, then repeat with a different
   food and a manual 32.5 g serving. Log 75 g of each. Expect 156 kcal
   and 375 mg sodium each. In Recent foods check that only the second
   offers Use serving, at 32.5 g. Test saving a chosen personal serving
   separately and confirm that it does not change the logged portion.
   In label review, adjust protein, barcode and printed serving. Insert
   a 201-character food name ending in a distinguishing digit. Require
   the full name and edits to remain, with an error at the name and no
   picker. Correct to 200 Unicode code points including emoji, choose
   Check portion and verify the exact logged name and adjusted values.
   After a simulated label reading, choose a separate barcode photo.
   Verify competing codes leave the field blank. With one valid code,
   check the digits and choose Use barcode. Verify the original preview
   and edited nutrients are unchanged and there was no request. Try
   typing while decoding and check that manual digits win.
   Simulate two identical suggestions and choose different products
   with equal calories. Verify the selected brand, barcode and adjusted
   grams before adding. Check the accessible names of Add to plate and
   More options. In v246, close each suggestion. Check the plus sign,
   **Not on plate**, the chosen product and edited grams. Reopen to compare
   the original estimate. With zero grams, close again and check for
   **Check grams**, not the previous amount. Correct it and add in
   reverse order, changing one weight in **More options**. Verify both
   **On plate** summaries. Remove the resized portion and check that
   only its suggestion returns to **Not on plate**, with the resized grams.
   Log and verify only the remaining product was saved.
   In a simulated plate review select a personal food with 200 kcal
   per 100 g. Set 75 g, open **More options**, change 150 to 225 kcal
   for that portion and update My foods. Check the original suggestion
   requires a fresh choice, keeps 75 g and then shows 225 kcal. Stage
   it, change the food again and verify the staged portion stays fixed.
   Remove it and check the new choices. Confirm no second image request.
   In v196 enter 301 characters for a recipe name. Check the last
   character remains and Save makes no request. Correct to 300 code
   points including emoji. Delay the save reply, add and remove an
   ingredient and submit again. Expect one new recipe. Repeat with a
   same-name, same-weight replacement with different nutrient values.
   The revised draft should remain unsaved after the first reply.
   In v197 with disposable data, intercept a successful My foods save.
   Omit the new recipe from the reply, then separately drop a reply
   after commit. Expect an unconfirmed warning, unchanged local list,
   retained draft and no automatic retry. Copy edits and reload to see
   the real result. Repeat with a correction missing a zero nutrient
   and a removal reply still containing the original record.
   In v221 submit a 75 g serving of a food with 200 kcal per 100 g.
   Hold the My foods reply and change the portion to 125 g. Release
   the reply: check 75 g was saved and the focused 125 g draft still
   shows 250 kcal and a notice about the earlier values. Repeat with
   a calorie edit, a portion shortcut, and after closing and reopening
   the same food. Test removal too. With **Add to diary** verify only
   the original 75 g and 150 kcal were logged and adding again is
   described as a separate entry. An unchanged picker should close.
   In v237 edit the 75 g portion to 180 kcal, then enter 125 g.
   Check the description names 75 g, totals are read-only and no
   diary, plate, My foods or recipe addition goes through. Clear the
   grams: only restore should be offered. Restore, verify focus and
   check for 75 g and 180 kcal. Repeat with a preset, return to 75 g
   by typing, then try the same preset twice with edits in between.
   No edits should be lost. Explicitly discard for 125 g: expect
   250 kcal, not 180 or 300. Check both choices with an earlier reply
   held, including while the choice is still pending. Test in both
   languages with touch, keyboard and screen reader.
   For v161 open a saved barcode food in the portion picker. Refresh
   the diary via a note save without closing the picker. Log and verify
   the source stays My foods. Repeat after changing the food elsewhere:
   expect a warning and no log, plate or recipe addition. Check that the
   original grams remain visible. Reopen and verify the corrected amount.
   Repeat with a correction newly added for a reviewed label barcode.
   In v200 copy the full English and German names of BLS C534400 from
   the bundled reference into local photo search and Find food offline.
   Expect the fortified cereal first, not C534300. Check M2J1100 in
   English too. Try 301 characters, verify no match can be selected,
   then shorten to 300 including emoji. Verify no network search and
   the selected food ID and nutrients after saving.
   In a simulated photo suggestion search for `gekochter Reis`. Select a
   match, edit grams and choose **Search instead: gekocht Reis**. Check
   that the selection clears, the edited grams survive a fresh choice
   and no upload or diary write occurs. Repeat in German with
   `gekochte Nudeln` (no initial match in the bundled reference).
   For a known two-food plate, record the suggested
   names and gram errors before correction. Check a saved correction, change
   a search, adjust grams, remove and re-add one portion. Verify no premature
   diary entry and exactly two portions in one saved meal.
   For v156 select 2026-03-29 with diary zone Europe/Vienna before
   choosing the photo. After staging a portion enable Set meal time.
   Verify blank and 02:30 leave the plate intact without a write.
   Log at 00:00 and check the time survives a lost reply and retry.
   Repeat with a queued plate at 21:15, reconnect and check after reload.
   Check replacing the photo resets the choice. Never use EXIF as meal time.
   With tab logging off, drop the response after the plate commits.
   Check for no automatic retry. Tap Retry twice: expect a single new
   preflight and an identical meal operation, no photo upload and no
   duplicate. Repeat after deleting that meal elsewhere before retry:
   confirm no resurrection. Repeat with a changed portion. In both cases
   check the submitted date, time and original portions remain visible,
   with no photo, save or retry action. Hide the summary and confirm
   the file chooser works again. With tab logging on, save offline and verify
   one queued meal instead.
   Add a portion without calories next to one with known calories.
   Verify the plate and weekly schedule show incomplete calories. Check
   the diary hides calories left and still shows complete macro totals.
   Compare with an explicit zero and repeat after removing the partial portion.
   In v239 use two same-name breakfasts with 75 g, 156 kcal and different
   protein corrections (7.25 g and 7.375 g). Verify both amounts, zero carbs
   and unknown fat in expanded schedules, Favorites and schedule editor
   checkbox names. Combine the second Favorite with a resizable portion.
   Change grams, uncheck and recheck it. Confirm the preview follows the
   selection. Save, log once, then change the schedule grams. After reload,
   compare both versions and verify the original diary meal is unchanged
   and Log stays disabled. Check both languages at phone width.
   Check two portions with sodium in only one, 0.02 mg iron in one and
   explicit zero sugars in both. Expect partial sodium and iron without
   goal bars, a complete zero for sugars and a dash for unknown nutrients.
   In Analysis put a protein-only day between two calorie-only days.
   Verify independent gaps, keyboard and touch values, per-nutrient
   counts and a recorded zero. Select a past day: later entries must
   not affect weekly averages, best day or goal rates.
   Compare printed per-100 g values with the raw model
   readings before correction. Include decimal commas, kJ beside kcal,
   missing fibre, zero sugars, serving-only and per-100 ml controls. Check
   that 1.25 g salt or 500 mg sodium produces 250 mg sodium at 50 g, never
   both together. Record model and errors separately from simulated results.
   Review a label with 6 g sugars and 3 g saturated fat per 100 g.
   At 50 g, edit total carbs to 2 g and total fat to 1 g. Both are too
   low. Verify the picker blocks Log, Add to plate, Save to My foods and
   Add to recipe until corrected. Exactly 3 g and 1.5 g should work.
   With a disposable simulated endpoint, repeat a label basis or portion
   weight key with conflicting values. Verify no suggestion, automatic
   retry or diary change, then explicitly retry a valid response.
   Revoke permission afterwards.
   In Analysis → Energy & PEM, preview and print a 90-day report with
   synthetic sleep-only dates, zero sleep, fatigue and imported duration.
   Verify sleep is absent until selected, then inspect wake dates and
   quality in the PDF, including page breaks. Reopen to check consent
   resets. With Sleep hidden, check the option is absent.
   Record a day with only nausea No and another with fatigue No,
   fatigue rating 6 and sleep. Check all four combinations of sleep
   and **Include symptoms marked No** in the preview and PDF. Only
   the latter option should reveal the first date and negative answers.
   The rating must stay 6. Unanswered symptoms must not appear as No.
   Reopen the preview and verify both options reset.
   Paste 10,000 single-code-point emoji followed by 10,000 ASCII letters
   in a daily note. Check all text survives direct, queued and encrypted
   saves. Repeat with one extra letter: keep the complete input, show a
   warning, and require no note request, queue change or draft replacement.
   Shorten it, save and verify the exact note after sync and reload.
   Restore a test tab queue with a note over 20,000 characters, a water
   adjustment, a shorter same-day note, another day's note and a clear.
   Require no oversized note POST. Check both texts and the clear,
   cancel and simulate a failed refresh. Keep all entries until confirmed
   discard and successful refresh. Send the other two only after review.
   For v198 restore a synthetic tab queue with a zero-minute sleep
   rated 4/5, water, a same-date sleep edit, another date's valid night
   and a clear for the first date. After Send all returns 400 for sleep,
   check only three sleep edits appear. Cancel and fail a refresh before
   confirming discard. Require a separate Send all for water and the
   other night. Check the first date has no sleep and no extra receipts.
   For v160 keep a Diary or Analysis card visible. In a second session
   change sleep minutes, an Energy & PEM answer or a migraine note.
   Finish a daily note save in the first without redrawing the card.
   Check that the stale button warns without opening a form. Repeat
   with an empty sleep or check-in slot filled elsewhere. Reopen fresh
   controls and check the original wake date or attack start date.
   A change after opening should still prevent a stale direct save.
   In two sessions, start with a blank symptom card. Save pain 7 and
   nausea Yes in one. In the other, let a daily note save finish without
   redrawing the card, then tap fatigue. Expect a warning and no change
   to the saved answers. Repeat without the note to check server refusal.
   Review the draft before reloading. Check a fresh fatigue edit retains
   pain and nausea. Test rapid toggles and zero pain separately.
   With v162 tab logging enabled, go offline and queue pain zero and
   nausea Yes, add water, then change nausea to No. Disable chronic
   tracking in a second session. On reconnect verify no entry was
   applied. Discard only the symptom edits, then review and send the
   water. Repeat with tracking deliberately re-enabled before Retry:
   expect pain zero, nausea No and one water addition. Also lose a
   successful first reply before disabling tracking; verify the receipt
   is honored and only the later symptom change is refused.
   In v163 repeat the disabled-profile check for sleep, Energy & PEM,
   doses and attacks. Queue an addition, water, deletion of the new
   entry, then an independent entry of the same kind (another date or
   another dose or attack ID). Cancel discard first. Confirm it removes
   only the addition and deletion. Re-enable tracking, review, send and
   verify water and the independent entry survived.
   With tab logging off, delay the first symptom save and tap again.
   If the first request never reaches Fuel, the second should save both
   edits against the original answers. Drop only the first reply after
   a successful write instead: expect a conflict and a retained draft.
   Reverse the test: save a note in one session and toggle a symptom
   in the other. Editing or clearing the stale note must leave the saved
   text intact. Copy the draft before reloading. Check typing through a
   delayed save and verify the final text after reload.
   Edit only water after a second session changes iron. Both should
   survive. Change iron in both sessions and check that a stale combined
   water and iron save changes neither. Repeat with Reset. A fresh Reset
   must leave the saved weight goal alone.
   Open the profile in two sessions. Disable chronic tracking in one,
   then edit only age in the other. Expect refusal, no change to targets
   and tracking still off. Repeat after a new latest weight. Check two
   competing first-time setups and two successive fresh Settings saves.
   In v222, check the four targets shown before saving a profile. With
   the form open, change just calories, protein, carbs or fat in another
   session. Try saving a different age or disabling chronic tracking.
   Expect a conflict, the draft still visible, and no change to the new
   goals, profile or pending health reviews. Repeat in first-time setup
   with a separate target edit. Change only water, iron or the weight
   goal instead: save twice, verifying the four displayed values update
   and the other edit survives. Check older servers refuse without a
   second, unchecked attempt.
   Open Analysis with 71.275 kg saved. From a second session replace
   it with 73.25 kg. Submit the first form unchanged. Expect a warning,
   with 73.25 kg and its targets intact. Repeat with a blank form and
   an intervening Bridge import. With tab logging, edit the weight,
   sync another field, then submit and check conflict review.
   Adjust pain on two dates and immediately open the report through
   the Analysis button. Verify both saved ratings (including zero) in
   the preview and PDF. Open comparisons through both Energy & PEM and
   Sleep. With tab queuing off, interrupt a pain save: all three buttons
   should withhold previews until the unsaved date is resolved.
   Under Sleep → Unrated nights, verify the imported wake date appears
   but zero sleep and missing days do not. Rate one test night, reload,
   and check that its minutes and the duration average are unchanged.
   Confirm it now contributes to a quality pair when the other measure
   is present. Change another duration on a second client before saving
   its rating and verify the conflict, not a silent overwrite.
   In v247, enable tab logging and rate a 7 h 01 min night. Before
   sending, change that wake date to 6 h 08 min and quality 2 on another
   client. Check both versions in the conflict and **Use mine** prompt.
   Cancel: no request or queue change. Change the server to zero sleep
   before confirming the old comparison. Require a second conflict
   showing zero, not a missing entry. Confirm deliberately and verify
   7 h 01 min and the chosen rating, once. Repeat with a server deletion
   and a queued deletion; distinguish the missing entry from the request
   to delete it. Check **Keep server** separately with other edits queued.
   In Compare sleep, inspect **Why dates were excluded**. Verify an
   unrated imported night counts for duration, not quality. For prior
   food and sleep, omit calories in one logged portion, then omit both
   measurements for another pair. Check both dates and reasons, including
   the previous day of the first date in the window. Confirm the matched
   and excluded counts sum to 30 or 90, even without a score.
   In v190 compare water with sleep quality. Check separate explanations
   for zero water, missing water, zero sleep, unrated sleep and missing
   sleep. Repeat with previous-day water. Compare sleep duration with
   fatigue and verify a recorded zero for both is a matched pair.
   In v208 choose **Sleep & migraine**. Check separate explanations for
   no logged starts and starts without peak ratings. Give one of two
   starts a peak of zero. Inspect the matched day: expect zero and
   1 of 2 rated. Rate the second higher and check the maximum and 2 of 2.
   Repeat with previous-day sleep. An overnight attack must not count
   as another start on its end date.
4. Save an encrypted sample copy. Close all tabs and the installed app, enable
   airplane mode and relaunch. Check wrong and correct passphrases, lock by
   leaving the app. Add a synthetic meal and water offline, edit the meal,
   restart offline and verify both entries. Reconnect and sign in. Check that
   nothing was sent before review. Confirm each entry and verify exact dates,
   quantities and counts. With Food search enabled, check a saved correction,
   an Austrian barcode and an edited portion after an offline restart.
   In v224, without Food search, type a label with 208 kcal and 1.25 g
   salt per 100 g and 75 g eaten. Expect 156 kcal and 375 mg sodium, with
   a clear distinction between zero and blank values. Enter sodium too:
   saving must be refused without changing the encrypted entry. Combine
   with a manual portion, restart offline and split. Reopen the label:
   expect its original salt, not the converted sodium. Change to 150 g
   and check 312 kcal and 750 mg sodium. Try v223 with the pending label:
   unlock must be refused and the copy unchanged. Reopen v224, sign in,
   send deliberately and verify exact entries and no My foods change.
   With a lost reply, check that the draft stays frozen even after restart;
   retry only the same operation and verify there is no second meal.
   In v236 include weight and draft changes and removals offline.
   Review while signed in. Verify the four displayed goals, cancel
   and check that neither the copy nor the server changed. Change a
   goal independently. Expect 409, no weight change or receipt, and
   no further send button for the conflict. Hide successful replies
   to fresh submissions and change another goal. v235 must refuse
   the pending copy without modifying it. Restart v236, retry the
   identical requests and check that the later goal survives. Try
   an older frozen request: expect a warning and no added comparison.
   In v225 include recurring meals and medication in a synthetic copy.
   Draft two identical new schedules of each kind offline. After signing
   in, add a match in another tab. The stale tab's first sends must
   keep the refused drafts without receipts. Reload and check that
   sending the remaining drafts warns about the matching plans. Cancel
   and verify no request or local change. Confirm each deliberately,
   lose the replies and check that v224 refuses the frozen copy without
   changing it. Restart offline in v225, then sign in and retry. Expect
   the original IDs and counts, exactly two schedules of each kind and
   no intake or dose records. Resolve the conflicts before rollback.
   In v210 leave Settings open in one tab. Change the encrypted copy
   in another tab in the same browser profile. Try **Delete local copy**
   in the first tab with a new draft in the second, and **Save encrypted
   copy** with a changed copy without drafts. Expect no confirmation
   or write. Separately change the copy while deletion waits for the
   browser lock. Verify the newer copy survives and the message warns
   against clearing site data. Reopen Settings and review the draft.
   Cancel deletion, send the draft once, then check that a deliberate
   local deletion leaves the logged value intact.
   In v211 queue two 125 ml glasses and one 250 ml glass for the same
   day. Verify distinct entry numbers in the visible list, accessible
   actions and confirmations in both languages. Cancel first, discard
   the second glass, then check the remaining entries are numbered 1
   and 2. Send 250 ml first. Expect 375 ml added after both sends.
   For a correction containing moved portions, check that local discard
   warns about losing them. Cancel and verify the draft stays intact.
   When creating and editing an encrypted manual meal, insert a
   201-character name with a distinct ending. Require the complete
   input and unchanged encrypted record after attempted save. Correct
   to 200 Unicode code points including emoji and explicitly save.
   Verify both meal and item names after cold restart and sync.
   For v153 simulate a browser that no longer recognizes the copy's
   time zone. Unlock offline and verify saved days and pending entries
   remain readable without editing or discard actions. Lock and reopen
   with zone support restored. Expect unchanged drafts, normal editing
   and no delivery before signed-in confirmation.
   With the server stopped and Food search included, try a single
   barcode photo in Find food offline. If the picker hides Fuel, verify
   lock and manual fallback. Otherwise check the digits before Search
   offline. Check ambiguous labels and late results after a query edit
   or lock cannot replace the selection. Verify no photo is sent, and
   only the selected portion arrives after review and Send once.
   For both Combine and Correct a logged meal, try a 121-character
   title. Require no confirmation and no encrypted write. Correct to
   120 Unicode code points including emoji, then confirm and send.
   Verify the exact titles and unchanged portion names. Also change
   only the time on a meal with a longer title and verify it survives.
   Combine same-date portions, restart offline, split, edit and recombine.
   Verify all items and totals after one send and a lost-response retry.
   Before rollback resolve combined drafts or keep a compatible shell
   available: v44 cannot unlock a copy with a pending combined meal.
   Convert an unsent meal to a weekly schedule instead of intake. Verify
   matching weekdays after restart, separate meal confirmation, a lost
   schedule response and deletion before retry. Edit a saved schedule, keep
   one portion, remove another schedule and test conflicting portion changes.
   Verify retained metadata and history. Keep v48 or newer available until
   pending v5 schedule drafts are resolved.
   In v52 copy portions from an unsent meal into a saved schedule, discard
   the original meal draft and restart offline. Confirm the revised schedule
   after login. Verify no intake, no duplicate portions on receipt replay,
   and v51 refusal followed by v52 recovery for pending v8 copies.
   In v88 resize the second saved weekly portion from 50 g to 75.5 g
   while removing the first and copying a third. Check v87 refuses v16,
   reopen in v88 and retry after a lost response. Verify per-100 g values,
   missing and zero nutrients, retained metadata and unchanged prior meals.
   Confirm that pending confirmations still have their original quantities.
   In v241 enable both logged meal corrections and recurring meals in
   an encrypted copy. Offline in both languages, change a 50 g, 100 kcal
   portion to 75.5 g in each editor. Check **Saved** stays at 100 kcal
   and **New** shows 151 kcal beside the field and in its accessible
   description. Check zero versus missing macros. Try 0 and 75.55 g,
   then uncheck and recheck the portion. No stale preview should remain.
   Cancel the confirmation and check no draft was added. Save valid
   changes, reopen offline and compare the drafts with the signed-in
   review and the final logged and scheduled amounts.
   In v63 correct a saved water total offline. Verify v62 refuses the
   pending v10 copy without replacing it. Reopen in v63, check old and
   new totals, and test zero, a competing glass and a lost response
   followed by another glass. Never reapply a processed correction.
   In v60 advance device time by five minutes while confirming a local
   discard offline and a send after login. Confirm the viewer closes,
   the ciphertext is unchanged and no edit leaves the device. Repeat
   during the generation check and while waiting to save. Unlock again
   and confirm a deliberate send works. Test real sleep separately.
   In v72 draft a weekly meal and confirm a separate intake offline.
   Change the diary time zone before delivery. Only the intake should
   sync. Repeat with a zone change after a lost creation reply; verify
   one schedule and a processed warning. Test v71 refusal and v72 recovery.
   Repeat with an edit to an existing weekly meal and a medication plan.
   With a second removal pending, lose the edit response, change Vienna
   to UTC, then retry. Check the processed warning, no further Send for
   that edit and no dose or meal logged. First delivery of the removal
   should be refused. Restart offline: new drafts should use UTC while
   both earlier drafts still show Vienna.
   In v168 with tab logging off, leave a schedule open. From another
   session change portions, change weekdays, delete it, change the diary
   zone or log it first. Try Log without refreshing: expect 409, no
   fallback append and no change to meals or recent foods. Reload and
   verify a fresh eligible Log copies the current portions once. With
   tab logging on, verify a queued confirmation keeps its original meal.
   In v59, let a second session log different portions for the same
   schedule and day. Verify the signed-in diary flags the difference.
   At 320 px in German and English, expand the schedule. For a saved
   75 g portion and a current 150 g portion, verify both names, times,
   quantities and energy readings fit and are attributed correctly.
   Opening the comparison must not send a request or reveal meal notes.
   Edit the time, then check the original entry and disabled Log button.
   Repeat with a queued confirmation followed by water. Compare both
   portions, cancel, discard only the local meal, then send the water.
   Test receipt replay after deletion without recreating the meal.
   In v165 open signed-in review with encrypted sleep, symptom and water
   drafts. Disable health tracking in another session. Refresh the loaded
   diary without closing review, then try sleep: require no edit upload.
   Repeat without refreshing: expect a specific refusal, not a connection
   error. Both health buttons should disappear. Send only water and check
   both health drafts survive. Deliberately re-enable tracking, reload,
   reopen and send the same entries. Verify one of each on the saved date.
   With the server stopped, save an encrypted symptom draft with pain
   zero and nausea No. Edit it and verify the entry type is locked.
   Cancel, add water separately, then reopen. Check both drafts. Update
   the symptoms only, sign in, review and send. Verify both values on
   reload. Check that editing a catalog portion still opens Food search
   and that dose and attack dates remain locked.
   Seed an ongoing attack with synthetic multiline trigger and medication
   notes, including a leading newline, outer spaces and CRLF. Set an
   overnight end, then edit peak pain. Check the original notes exactly
   after reload. Repeat offline, re-edit the draft and send. Switching
   to New attack before drafting must show two empty note fields.
   In v195 insert 1,001 characters ending in a distinct marker into
   each note. Check the full text, focus and field-specific error
   after Save. Verify no POST, queued edit or encrypted write. Correct
   both to 1,000 Unicode code points including emoji and a line break.
   Verify after reload and repeat with a cold encrypted draft and sync.
   In v154 repeat with an attack whose recorded zone is unsupported
   by the browser but accepted by the server, keeping the current diary
   zone supported. Check both ongoing and finished attacks. Expect
   read-only times and no Set end to now. Correct pain and aura, review
   and send offline drafts, then verify exact timestamps and original
   zone after reload. A new attack should use the current diary zone.
   Edit a pending symptom draft with pain zero and nausea No. Move it
   to a date with pain 8 and nausea Yes. Only the replacement summary
   should show 8 and Yes. Save, reopen, send and reload. Check the new
   date has zero and No and the original diary date is untouched.
   Move a water correction between two saved totals. Check the edited
   amount stays put until you explicitly load the destination value.
   In v57 draft removal of a weight, daily note and symptom group offline.
   Verify v56 refuses the pending v9 copy without losing it. Reopen in v57,
   cancel and confirm separately. Check target recalculation, a changed note,
   disabled chronic tracking and identical symptoms recreated after a lost
   response. The retry must not delete the replacement.
   With v50, draft removal of saved zero sleep and a wellbeing check-in.
   Restart offline, cancel one removal locally and confirm the other after
   login. Test a conflicting change and a lost response followed by recreation
   before retry. Neither should delete the surviving record. Keep v50 available
   for copies with pending v6 removals.
   In v51 remove one of two same-day attacks and one scheduled dose record.
   Verify other records, symptoms and plans remain intact. Check cancellation,
   changed notes, disabled tracking and retry after identical recreation.
   Keep v51 available for pending v7 copies.
   In v93 simulate a lost response after saving an encrypted taken dose.
   Change that record to skipped or delete it before retry. The exact
   retry must preserve the newer state and keep the original encrypted
   draft marked processed without another send option, even on reopening.
   Repeat with a changed sleep rating outside the 30-day window and a
   matching control. Only the matching control should clear automatically.
   In v194 insert 121 characters into medication names and doses,
   and 1,001 into a dose note. Include a distinguishing last character.
   In both signed-in and encrypted editors verify the full input stays
   visible for correction, focus returns to the field and Save causes
   no write. Check schedule and dose forms separately. Correct to 120
   or 1,000 Unicode code points including emoji, save and check the
   exact text after offline restart, sync and reload.
   Paste a synthetic dose with U+202F between the number and unit in
   signed-in and encrypted dose and schedule forms. Verify the space is
   selected, with no request, queued edit or ciphertext replacement.
   Correct the space manually and confirm the exact text after sync.
   Edit a schedule after recording a dose. On the same applicable date,
   expand **Record differs from schedule** in Diary. Verify recorded
   and current dose and planned time, no new prompt and unchanged history.
   Actual intake time alone must not trigger the comparison. Repeat with
   a skipped dose and an encrypted schedule edit: only compare against
   the new plan after it syncs. Check that the report omits the new plan.
   Record a skipped dose at 12:00 in Europe/Vienna. Switch the diary to
   UTC. Check the original zone and planned time in history, an offline
   review and the opt-in PDF, without an actual intake time or effect.
   The default report must still omit the dose.
   In v244 change a taken record to skipped. Cancel Save and check that
   the original date, actual time, zone and effect were shown, not the
   planned time or private note. Switch back and verify the fields.
   Repeat offline with a saved dose and an unsent taken draft, checking
   that cancel keeps the encrypted copy unchanged. Confirm, then check
   the first signed-in send and the saved record: no intake time or effect,
   unchanged scheduled time and note. A fresh skip needs no extra prompt.
   For a tab conflict with a different taken record on the server, cancel
   **Use mine** and verify no retry, then check the new server time and
   effect before deliberately replacing it. Repeat in both languages.
   In v155 try a taken and a skipped record whose original zone the
   server supports but the browser does not. Keep the diary zone
   supported. Update an effect and a note online and in encrypted
   drafts. Verify status and time stay locked, skipped effects stay
   absent and exact timestamps and zones survive sync and reload.
   Switch back to a new entry and verify ordinary time checks resume.
   Leave a scheduled Record button visible. Record a skipped entry from
   another tab, then finish a daily note save without redrawing the first
   tab. The old button should warn without opening an editor. Repeat in
   reverse after removing the skipped entry, and after changing the plan.
   Under Analysis → Medication, compare two synthetic dose labels for
   the same name. Check all four effects plus a blank and a skipped entry.
   Only taken entries count. Edit a blank in Review history, check the
   changed counts and confirm the default report still omits medication.
   In v166 compare schedules at the same time with single versus double
   spaces between words. Check the spacing hints on the right prompts,
   schedules, history rows and effect groups in both languages. Open
   each row and verify the editor still contains the original text.
   In v189 change only the trailing spaces in a linked medication
   schedule. Expand **Record differs from schedule** and verify each
   spacing hint follows the correct recorded or current value. Check
   both languages, taken and skipped records, and no new dose prompt.
   In v167 repeat with an encrypted medication copy and the server
   stopped. Check both schedule choices, a saved dose pair and two
   unrecorded prompts. Verify the hint below each selector follows the
   selection and clears on New. Submit a time-only and an effect-only
   draft, then check the original keys and unchanged siblings on sync.
   Seed two synthetic taken records differing only by outer spaces in
   the medication name and dose. Include a note with a leading newline
   and CRLF. Change only the effect: verify two groups remain, no new
   schedule mismatch appears, and the note is byte-for-byte unchanged.
   Change just the schedule time. Repeat offline and compare the saved
   names, doses, original planned times and notes after sync and reload.
   Expand **Entries counted** in each group. Match the list against the
   taken records, including two at the same time and a different recorded
   zone. Verify the edited effect, actual and planned times, no notes or
   skipped doses, and no new request when expanding. At 320 and 1366 px
   in both languages, open the histories in Analysis. Check Medication,
   Sleep, Steps (with a recorded count) and the health summary each span
   the grid, with readable controls and no horizontal clipping.
   For v228, include matching schedules, a plan for another weekday and
   an already recorded dose. Match each numbered **Record** prompt to
   its row in the full **Schedules** list. Give two taken records the
   same date, name, dose, times and effect but different private notes.
   Include a skipped entry and a second date. Use the keyboard to match
   **Entries counted** to **Review history** by date and number. Check
   distinct accessible button names, the position shown in the editor
   and that editing just one effect preserves both notes and its sibling.
   Recheck numbers after a time change moves a record.
   In v233 save a private copy including Medication. Restart offline.
   Match look-alike options to the saved date and the full schedule
   list. Check positions below the selectors, in their accessible
   descriptions and in local removal confirmations. Keep private notes
   out of option labels. Change one reported effect, move one schedule
   and record the other as skipped. Check the hidden schedule leaves a
   gap. Reopen offline and verify all three drafts. After separate
   approval and sync, check both notes, the untouched sibling and the
   exact schedule keys. No list numbers should be sent.
   Open a signed-in schedule editor in Europe/Vienna and change the diary
   zone to UTC in another session. Require 409 and no change. Repeat
   create, edit and delete for recurring meals and medication schedules;
   verify a fresh UTC review succeeds and no intake records change.
   On a disposable UTC diary, save a taken dose and an attack spanning
   0999-12-31 to 1000-01-01. Reload and verify the exact dates and times.
   In Europe/Vienna, check 02:15 on 2026-03-29 is rejected and 02:15 on
   2026-10-25 is allowed for doses, attacks and custom plate times.
   Enter a 121-character schedule name ending in a distinguishing
   digit in the signed-in and offline editors and while converting an
   encrypted meal draft. Keep the whole name. Expect no write or
   confirmation. Correct to 120 Unicode code points including emoji,
   save, sync and verify exact names, portions and unchanged history.
   Create two lunch schedules at the same time with identical calories
   but different products. Check both numbered Log and Edit actions,
   expand to compare brands and barcodes, and resize just one product.
   Log it and verify the saved barcode, grams and unchanged sibling.
   Leave a recurring breakfast visible. Change its portions in another
   tab, then finish a note save in the first tab without redrawing the
   list. Verify Edit and Log both ask for a reload and neither opens a
   new form nor adds a meal. Reload, review and log the updated portions once.
   In the signed-in weekly meal form combine a multi-item diary meal with
   a Favorite. Adjust grams independently, verify a hand override stays
   fixed and uncheck an invalid portion group. Confirm the saved totals
   and unchanged sources. Log once and resize the schedule again. Check
   that the logged portions stay unchanged and a stale save cannot replace
   a concurrent schedule edit.
   In both medication schedule editors, try a five-digit start year
   and then a five-digit end year. Require no save or new encrypted
   draft. Correct the year, check the inclusive end date and verify
   the intended schedule after reload.
   Draft a medication schedule addition, change and removal. Verify the
   signed-in prompt against another session changing the dose while the
   form is open. Repeat in the tab queue with a later edit to that dose
   and unrelated water. Check that the stale dose cannot overwrite a
   competing record and discarding its edits preserves pending water.
   For the encrypted editor verify the
   affected schedules are unavailable for new doses after an offline restart.
   Exercise stale plan, timezone and profile checks and a lost-response retry.
   Preserve existing doses. Keep v47 available for pending v4 copies.
   Save two same-time, same-name schedules with different product codes.
   With the server stopped, check the numbers in both offline menus,
   the selected portions and the gram field's accessible name. Draft
   a change to the first. Verify the second retains its number and code.
   Opt in to recurring meals, confirm a two-item combination offline, restart
   and check both portions. Log a different version for the same date and
   schedule from another client. Verify only the first entry survives on
   the server and the local draft remains for comparison without a retry.
   Save a daily symptom check-in with zero pain, one explicit No and an
   unanswered flag. Change dates, restart, and verify all three states after
   sync. In Diary check the visible labels and accessible descriptions
   distinguish No from Not recorded, even though neither toggle is
   pressed. Toggle one answer and check the other stays unrecorded.
   Confirm a concurrent change on another day is not overwritten.
   Repeat with optional weight, notes, sleep and energy
   fields. Change a note in another session before sending: the newer server
   value must survive. With medication opted in, record a synthetic skipped
   dose, change its plan from another session, and confirm sync blocks that
   draft. Verify an unrelated as-needed record can still sync. Check that
   an opted-in overnight migraine can be finished after offline restart.
   Change that attack elsewhere before sending and verify conflict handling.
   Check that unselected fields remain absent from a new
   copy. Delete the copy and repeat the offline launch to
   confirm it is unavailable.
   Opt into logged meal corrections with synthetic meal notes. Remove an
   extra portion and adjust the time. Restart offline, review after login
   and verify retained item metadata and unchanged schedules. Repeat with
   changed notes before delivery and after a lost response. Check v69
   refuses pending v11 and v70 reopens it without losing drafts.
   In v193, change only a meal note after a lost successful reply.
   Retry and check **Correction processed** immediately and after
   reopening the review. A note changed before first delivery must
   instead show that the correction was not applied. Neither row
   should offer Send or display the notes. Verify both saved notes.
   Move a same-day draft into a saved meal, first cancelling, then
   confirming. Check no separate meal remains queued. Replace all items
   on another meal. Check v78 refuses v14 and v79 recovers both drafts.
   Verify after login and a lost response that the additions occur once,
   with retained item metadata and the original schedule unchanged.
   Resize a saved 50 g portion to 75.5 g. Check a tiny micronutrient,
   recorded zero, unknown calories, unchanged serving and no gram field
   for overrides. Confirm v85 refuses pending v15 and v86 recovers it.
   Repeat with a stale original, lost reply and a later competing edit.
   Draft removal of a whole recurring meal. Cancel and reconfirm, then
   simulate a lost response and recreate the entry. Retry must preserve
   the recreated entry and schedule. Test shifted positions and identical
   duplicates separately. Check v70 refusal and v71 recovery of v12.
   From v219, save a new recurring meal and close the editor while the
   response is held after commit. Reopen, enter the same schedule and
   save again before releasing the first response. Repeat after losing
   the first response. Expect 409 on the second request, one matching
   schedule, retained inputs and untouched diary entries. Reload and
   cancel the duplicate confirmation: no request. Confirm deliberately
   to create a second copy. Repeat with medication schedules and from
   two tabs, including reversed weekday order. A different dose or
   portion must remain distinct. Try a successful reply missing the
   previous copy: require an unconfirmed warning, not success.
   In v203 create, edit and delete meal and medication schedules online.
   Alter the returned time after creation, change a portion or dose in
   the edit reply and reinsert the old schedule in the deletion reply.
   Expect an unconfirmed warning, retained inputs and no retry. Reload
   before proceeding and verify the actual commit, untouched sibling
   and unchanged diary history. Repeat with intact replies in DE and EN.
   In v202 with tab logging off, save sleep (421 min, quality 4),
   a check-in with zero energy, a dose and a migraine. After each real
   disposable commit, alter just the selected record in the response.
   Expect no success, unchanged prior view and a reload warning. Copy
   edits and reload to verify the commit. Repeat for deletion with the
   old record reinserted in the response. Verify intact replies, sibling
   entries and no automatic retries in both languages.
   In v205 return the correct generation with HTTP 202, a redirect flag
   or an error field during a start-only check. Verify no offline setup,
   direct write or queued edit follows. Check unchanged encrypted bytes
   for both an unsent draft and a frozen retry. Verify the tab queue
   remains paused and a fresh manual retry with HTTP 200 can proceed.
5. Separately enable tab logging. Log offline on a previous date. Reconnect,
   confirm exactly one entry and check conflict handling with a second
   synthetic session. Verify no unreviewed delivery after reauthentication.
   In v215 keep Fuel reachable while the browser reports offline. Queue
   two edits. Expect no automatic sync requests. Choose **Send all**,
   hold the start-only response and add a third edit. Verify that only
   the original two arrive. Send the third separately. After signing
   in again with a paused queue, check that **Send all** works without
   an online signal. Test an unreachable server, a changed diary and
   a lost reply. Verify the original operation IDs and confirm no
   duplicate changes after manual retry.
   Queue a sleep entry, a glass of water and deletion of that sleep entry.
   Save an identical night in the second session. On reconnect cancel
   **Keep server**, verify all three edits remain, then confirm. The other
   session's sleep must survive. Only water should remain pending until
   **Send all**. Check separate attacks and doses on the same date too.
   In v206 queue a water adjustment followed by a note. Intercept the
   adjustment before and after commit with HTTP 202, the matching ID
   and a diary. Require **Save not confirmed**, no note sent and both
   operations retained. Cancel discard, then retry. Check the same ID,
   one adjustment and one note. Repeat with an error field in HTTP 200,
   a redirected reply and malformed days. Test a frozen encrypted edit
   and a plate too: recovery must use the original operation.
   In shell v94 drop the response after a queued taken dose commits.
   Change it to skipped or delete it in another session. Retry with
   water and a deletion of that dose still queued. Require **First edit
   processed**, no override, and no water sent yet. Cancel local discard,
   verify all three remain, then confirm. Only water should remain. Send
   it explicitly and verify that the other session's change survives.
6. Delete disposable state and permissions. Record failures before proceeding.

## 4. Production decision

Only after a distinct deployment approval: verify the actual target, pinned
revision, paths, data owner, router, proxy, access restrictions, free space and
rollback plan. Require verified protected backups of the correct state and
separate recovery for auth/provider files before any migration. Nutrition
snapshots do not cover those files or protect against disk loss. Resolve all
queued writes first. Stop on any mismatch, failed or missing gate. Do not
silently revert data or replay writes. Review the installed service logs for
privacy, then verify the approved origin, backup schedule and, only if opted
in, the separate catalog timer. A Git merge is not a deployment.
