# Changelog

All notable changes to Fuel are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows SemVer-ish versioning while it is pre-1.0.

## [Unreleased] - Close interrupted replies without sending a second error

- Fuel no longer mistakes a broken response connection for a storage failure. A disconnected edit may still commit. The HTTPS VM verifies both outcomes while SQLite is busy and checks that retrying the original operation does not repeat it.

## [Unreleased] - Review the entire night on a sleep conflict

- Tab logging now asks before **Use mine** replaces a conflicting sleep entry. Compare the wake date, duration and quality, even for a rating-only edit. Cancelling leaves the queue paused. Shell v247.

## [Unreleased] - Review selected photo portions before adding

- Closed photo suggestions show the selected product and grams separately from portions already on the plate. Reopen a choice to compare the original estimate. Nested diary sections now show a plus when closed. Shell v246.

## [Unreleased] - Check interrupted uploads before retry

- The optional HTTPS VM test checks that incomplete fixed-length and chunked diary uploads stop at the test proxy without changing the diary or recording a receipt. It then verifies the completed edit and replay. No runtime change.

## [Unreleased] - Check competing nutrition label columns and units

- Two new fictional labels test a serving column before the 100 g column, a missing reading, kJ-only energy and salt printed in milligrams. The source-only checks now cover six cases. No model or app change.

## [Unreleased] - Rehearse scheduled backup failures

- The optional NixOS service test checks that a damaged daily snapshot stops rotation without blocking diary edits. It verifies retention and receipt replay after recovery from a separate copy. No runtime change.

## [Unreleased] - Review sleep session times in Android Bridge 0.11

- The phone preview shows the recorded end and UTC offset for the longest sleep duration. If records tie in whole minutes but end at different times, it flags the difference. The transfer still includes only one sleep duration, without timestamps.

## [Unreleased] - Retry missing food lists in a photo review

- Photo suggestions now say when Core or Austria is unavailable. Retry missing lists without sending the photo again or losing your choices, grams or staged portions.

## [Unreleased] - Roll back conflicting diary inserts

- Customized SQLite tables could silently skip or replace a row while reporting a successful save, restore or import. Conflicting required inserts now fail the transaction instead. No schema change or automatic repair.

## [Unreleased] - Confirm changing a medication record from taken to skipped

- Review the time and effect that will be removed before saving this change, including in an encrypted draft. Check them again if a tab conflict would replace a different taken record.

## [Unreleased] - Review label nutrients for the chosen portion

- The portion picker shows sugars, saturated fat, fibre and sodium at the selected weight when any are known. Missing values stay distinct from zero. The preview clears while a change of grams needs a decision.

## [Unreleased] - Refuse ambiguous SQLite receipt keys

- Stop before serving, copying or writing a diary with non-text receipt IDs, an incompatible receipt key layout or a populated receipt log without a valid generation. This prevents a retry from adding an entry again when SQLite treats a stored byte string as a different ID.
- No migration or automatic repair. Preserve the original files and pending edits on refusal. Snapshots still exclude local receipts.

## [Unreleased] - Protect nutrition targets during MCP weight review

- The signed-in reviewer sees the four targets a weight approval can replace. If they change, Fuel refuses the stale approval. Reload and check the diary before reviewing again.
- Upgrade shell v242 and server together. No new MCP permissions or changes to proposals and receipts.

## [Unreleased] - Preview offline portion changes

- When changing grams in an encrypted copy, compare the saved portion with the new calories and macros before confirming a logged meal correction or a recurring meal edit.
- Shell v241. No changes to nutrition calculations, encrypted copies or sync requests.

## [Unreleased] - Confirm crop before clearing photo reviews

- **Apply crop** asks before removing typed labels or suggestions. Declining keeps the selected edges. Applying keeps the staged portions and time and returns keyboard focus to **Crop**.

## [Unreleased] - Recheck deadlines before SQLite commit

- Roll back meal and weight undo and MCP approvals or declines if their deadline passes while preparing the transaction. An expired decision leaves no new receipt.

## [Unreleased] - HTTPS session and retry rehearsal

- The optional HTTPS VM test now checks session separation on a reused connection and retries a committed edit after sign-out without duplicating it or losing a later edit. No runtime or deployment changes.

## [Unreleased] - Android Bridge 0.10

- The phone preview shows the latest weight record's local time and UTC offset, even when the reading is omitted as invalid or conflicting. The transfer file and permissions are unchanged.

## [Unreleased] - Compare saved portions before repeating a meal

- Expanded recurring meals and Favorites now show calories, protein, carbs, fat and hand adjustments per portion. The signed-in schedule editor and diary comparison show those amounts too.

## [Unreleased] - Check the model named in photo replies

- Meal and label analysis now reject replies that omit or change the confirmed model name or tag. The synthetic label check treats those replies as unavailable, not as recognition results.

## [Unreleased] - Keep the plate when logging a separate food

- Adding a Manual food no longer clears a photo draft, staged portions or the plate retry option on the same diary screen. Edits made while the Manual save is pending stay in the form.

## [Unreleased] - Refuse incompatible SQLite layouts

- Check the database layout before serving, writing or copying a diary. A missing table or an extra column can otherwise go unnoticed until data is lost. Custom SQLite objects can block upgrades; see [service operation](SETUP.md#service-operation).

## [Unreleased] - Keep portion corrections when grams change

- In the portion picker, restore the original grams to keep edited totals or explicitly discard the edits to recalculate. Choosing the same amount no longer clears corrections.

## [Unreleased] - Rehearse HTTPS forwarding

- Add an optional x86_64 NixOS VM check for a real HTTPS connection through a guest-only proxy to Fuel. No change to the installed package, service configuration or firewall.

## [Unreleased] - Review goals before syncing offline weight

- Check the signed-in diary's calorie and macro goals before syncing an encrypted weight entry or removal. Keep the reviewed values for exact retries. Resolve pending reviewed weights before rolling back to v235 or earlier.

## [Unreleased] - Check goals before logging weight

- Show the four nutrition goals a weight save can replace. Stop direct and tab-queued Analysis saves if those goals changed. Review new values before continuing the queue. Update app and server together; v235 does not check earlier requests or private encrypted edits.

## [Unreleased] - Review photo portions before logging

- Show portion protein, carbs and fat beside matched photo suggestions and on the draft plate. Mark hand-adjusted portions and ask before removing one so picker edits aren't silently lost.

## [Unreleased] - Preserve conflicting SQLite rows

- Stop diary reads, dependent edits and new snapshots rather than silently combining duplicate day or metadata keys or ignoring extra profiles. Refuse non-text keys, invalid profile IDs and missing SQL values during recovery too.

## [Unreleased] - Distinguish similar medication choices offline

- Match numbered records to the saved date and schedules to the full list in the encrypted copy. Repeat the position below the selector and in local removal confirmations. No change to stored entries or sync requests.

## [Unreleased] - Review weight deletions before recalculating goals

- Confirm the date, weight and four nutrition goals before deleting a reading in Analysis. A changed reading or goal stops deletion. Undo also checks that the original goals came back.
- Update the server and shell together. Older clients do not check for changed goals.

## [Unreleased] - Protect photo drafts from accidental removal

- Ask before discarding a photo draft. Rotating or restoring the original asks before clearing suggestions and typed labels, but keeps portions and meal time.

## [Unreleased] - Check nutrition targets before Health Connect weight imports

- The web review shows which goals weight can replace. If those values change, Fuel refuses the entire selection containing weight. Steps and sleep alone do not require a goal comparison.
- Upgrade the server and shell together. The Android file format is unchanged.

## [Unreleased] - Rehearse a full filesystem in the optional NixOS VM

- Check a partial SQLite write, failed manual backup, exact retry after space is available and both restored snapshots. No service or application changes.

## [Unreleased] - Review Favorites before repeating or removing them

- Expand a Favorite to check its saved portions. Log still takes one tap.
- Both star controls ask before removal. Fuel checks the returned Favorites list after adding or removing a star.

## [Unreleased] - Distinguish similar medication entries and schedules

- Signed-in medication prompts now match numbered schedules. Entries counted in effect groups use the same positions as that date in the full history, without showing private notes.

## [Unreleased] - Reject malformed label readings even with an unclear column

- Invalid nutrients with an unknown label basis now fail analysis instead of returning an empty suggestion that could pass a negative OCR check.

## [Unreleased] - Rehearse restoring and rolling back an existing diary

- The optional NixOS guest test now checks restore refusals, both safety snapshots, session continuity and stale edits after rollback. No runtime change.

## [Unreleased] - Compare sleep and intake with daily fatigue answers

- Choose Fatigue (Yes/No) separately from the Energy & PEM rating. Only explicit answers count. The optional local MCP comparison uses `fatigueFlag` with the same symptom permissions.

## [Unreleased] - Keep photo drafts when a replacement fails

- Prepare the new preview locally and ask before replacing a draft. Failed or declined replacements keep the previous photo, label edits, suggestions, staged portions and meal time. Interrupted crop drags restore the previous edges.

## [Unreleased] - Rehearse recovery after an abrupt service exit

- Extend the optional NixOS VM test to check automatic restart with a confirmed edit still in SQLite's write-ahead log, receipt replay, session revocation and restoration of a live manual snapshot. No change to the installed app or service.

## [Unreleased] - Check for matching schedules when sending offline drafts

- Warn before adding another matching recurring meal or medication schedule. Refuse a stale count and keep the original request on retry. Update app and server together. Resolve pending schedule sends in v225 or newer before rollback.

## [Unreleased] - Check photo analysis traffic without a model

- Exercise both authenticated photo tasks over a private test socket. Check what Fuel sends, that the diary stays readable during analysis, and that a second request is refused while busy. No runtime change.

## [Unreleased] - Boot the NixOS service in a disposable test VM

- Add an optional x86_64 Linux check for the default systemd service, interactive password setup, private state, authenticated diary writes, restart, duplicate prevention, daily backups and session revocation. No change to the installed app or service configuration.

## [Unreleased] - Type package labels in the encrypted offline editor

- Enter per-100 g values and grams eaten without Food search or a photo. Keep the printed values editable through an offline restart and when splitting an unsent combined meal. Resolve pending labels before rolling back to v223 or older; do not clear site data.

## [Unreleased] - Enter a package label without uploading a photo

- Type a photo's per-100 g values locally and let Fuel scale them to your portion. Keep typed values separate from model suggestions. The shortcut for already scaled amounts now says **Enter portion totals**.

## [Unreleased] - Protect newer targets when saving a profile

- Show which calorie and macro goals recalculation will replace. Stop a stale profile save if any of them changed, without blocking edits to unrelated goals. Update the server and app together.

## [Unreleased] - Keep newer portion edits visible

- When a diary or My foods request finishes, don't close a portion picker that's been edited or reopened. Explain that later edits weren't submitted. Adding again makes a separate diary entry.

## [Unreleased] - Keep the displayed date after leaving Settings

- Fix a delayed time zone save that could log water or food on a different day from the one shown. Update date labels without replacing open forms. If the save isn't confirmed, ask the user to reload and check.

## [Unreleased] - Check for duplicate schedules

- When adding a recurring meal or medication schedule online, ask before creating another matching schedule. If the number of matches changes while saving, stop and ask for a reload. This protects against reopening the editor after a lost reply. Update the server and app together.

## [Unreleased] - Keep photo corrections when cancelling a crop

- **Cancel crop** returns to the unchanged photo with corrected label values, food choices and grams intact. Opening Crop still stops pending analysis locally. Applying the crop clears the review but keeps portions already on the plate.
- Centre the preview without scrolling animation when opening **Crop**, so it doesn't slide under the pointer during a quick drag.

## [Unreleased] - Protect identical meals after an uncertain deletion

- Check how many identical meals were displayed before removing one. A stale delete cannot silently remove a second copy after the first one disappears.
- Check the server's reply before showing **Undo** or reporting a restore. If the result is uncertain, pause meal and weight deletions in the tab and show the date to check.

## [Unreleased] - Protect the last deletion

- Pause meal and weight deletion in this tab while a deletion or undo is in progress and while **Undo** is available. A repeated click can no longer delete the next meal and replace the first undo in that window. **Done** closes the offer without restoring the entry.

## [Unreleased] - Try sending queued edits on a local network

- **Send all** can now reach a local Fuel server even when the browser reports offline. Only an explicit send can override the offline signal, and only for edits already in the tab queue. The diary and receipt checks still apply.

## [Unreleased] - Protect offline entries during sign-out

- If the browser refuses to discard this tab's pending edits, continue signing out and warn that unencrypted edits may remain. Review the queue after signing in instead of clearing site data, which can erase the separate encrypted copy.

## [Unreleased] - Faster diary downloads

- Read each day's weight directly when preparing a JSON export instead of rebuilding and sorting the full weight history for every date. The exported fields and weight precision are unchanged.

## [Unreleased] - Show when scheduled backups were checked

- Distinguish the daily snapshot date from the last completed server check. Refresh reads status without making a new copy. Stop showing a previous verification while waiting, and reject inconsistent status replies.

## [Unreleased] - Identify pending offline entries

- Number encrypted drafts and identify the selected entry in action labels and confirmations. Ignore actions from an earlier list. Warn when discarding a correction also loses moved portions.

## [Unreleased] - Protect offline copies changed in another tab

- Stop an older Settings form from deleting or replacing a newer encrypted copy. If deletion is unconfirmed, direct users to review offline entries instead of clearing browser data.

## [Unreleased] - Keep photo corrections on malformed results

- Check every food estimate or label reading before replacing the current review. A malformed suggestion no longer discards corrected portions or label edits.

## [Unreleased] - Exercise the packaged NixOS service commands

- The module check now starts the default Fuel package with temporary state, both directly and with a configured HTTPS origin. It does not activate a system service.

## [Unreleased] - Explain migraine peak ratings in comparisons

- Distinguish dates with no logged attack starts from dates with unrated starts only. Show how many attacks had a peak rating alongside the daily maximum.

## [Unreleased] - Distinguish active and waiting app versions

- Device check identifies this window’s service worker separately from a waiting one and flags a lower waiting version number for rollback review.

## [Unreleased] - Keep edits when sync is unconfirmed

- Pause tab delivery on an ambiguous success reply. Keep the same operation available for retry in the tab queue, encrypted review and open photo plate.

## [Unreleased] - Verify the diary before releasing edits

- Require a completed diary check before offline setup, tab sync, encrypted sends and direct writes. A matching generation in an unexpected reply is not enough.

## [Unreleased] - Check photo analysis replies

- Stop before uploading a photo if model or diary checks return unexpected replies. Keep the current review when an ambiguous analysis reply arrives.

## [Unreleased] - Verify schedule changes

- Check the returned meal or medication schedule and diary time zone before reporting success. Keep edits visible if the reply does not confirm the change.

## [Unreleased] - Confirm direct health edits

- Check the returned sleep, check-in, dose or migraine record before reporting success. Unexpected replies keep the editor open for review.

## [Unreleased] - Check both sides of Health Connect day boundaries

- Warn when the browser was already in the new day before a reported boundary. Compare offsets with seconds and reject malformed or unsuccessful server-day replies.

## [Unreleased] - Keep complete local food searches

- Preserve long search terms in photo review and the encrypted editor so details like fortification are not silently dropped. Ask for a shorter query above 300 Unicode code points.

## [Unreleased] - Recover offline food search after a temporary cache failure

- Search again in the unlocked private copy to retry unavailable local catalogs without a network request. Keep working indexes from the same shell.

## [Unreleased] - Preserve unrelated tab edits after a rejected entry

- After HTTP 400 on a queued edit, review and discard just the affected local record and dependent edits. Leave other entries paused for separate review.

## [Unreleased] - Verify My foods changes

- Check the returned food or removal before replacing the list. Keep the recipe draft and advise checking My foods when the reply is missing or inconsistent.

## [Unreleased] - Protect recipe drafts during saving

- Keep long recipe names for correction, prevent a second save of the same draft while the first is pending and preserve ingredient changes even when names and weights match.

## [Unreleased] - Prevent clipped migraine notes

- Keep long trigger and medication notes for correction in both editors instead of silently saving only the beginning of the text.

## [Unreleased] - Prevent clipped medication entries

- Keep overlong medication names, doses and dose notes for correction in signed-in and encrypted forms. Count Unicode characters like the server before saving.

## [Unreleased] - Clarify encrypted meal correction receipts

- Distinguish a processed correction from a refused edit when the full meal no longer matches. Explain that even a note change counts without showing the note in review.

## [Unreleased] - Explain spacing in MCP medication requests

- Show the diary’s space counts for medication names and doses in the request and its confirmation. Exact schedule matching and saved records are unchanged.

## [Unreleased] - Identify the client when confirming MCP requests

- Number requests within the current list, associate each action with its client and summary, and repeat the client ID and name in the Add once confirmation.

## [Unreleased] - Explain recorded zeros in diary comparisons

- Distinguish zero sleep from an unrated night and zero water from a missing entry in **Why dates were excluded**. Scores and matched dates are unchanged.

## [Unreleased] - Compare label readings without rounding

- Prevent false matches when different decimal readings in the offline reference and Fuel response round to the same floating-point value. Equivalent spellings such as 1.25 and 1.250 still match.

## [Unreleased] - Preserve fractional measurements in plate checks

- Accept scale readings and tolerances down to 0.001 g in the offline weighed plate checker. Compare exact milligrams without rounding the reference to the model's whole grams.

## [Unreleased] - Explain spacing differences in medication comparisons

- Identify leading, trailing and repeated spaces separately for recorded and current names and doses when comparing a record with its schedule.

## [Unreleased] - Verify Health Connect changes before updating the diary

- Check the returned day and selected values before reporting an import. Keep the prior view and ask for verification if an import or step removal reply is inconsistent.

## [Unreleased] - Keep complete titles for offline meal review

- Prevent silent truncation when combining portions or correcting a logged meal. Preserve unchanged historical titles.

## [Unreleased] - Preserve recurring meal names during review

- Keep oversized schedule names for correction and accept all 120 Unicode code points, including when converting a meal draft offline.

## [Unreleased] - Preserve manual meal names in encrypted drafts

- Keep oversized names available for correction instead of saving a shortened meal. Check the same 200-character limit as label review.

## [Unreleased] - Preserve the full food name during label review

- Keep oversized food names for correction and count Unicode code points before opening the portion picker.

## [Unreleased] - Distinguish photo suggestions before adding portions

- Number suggestions, show the selected brand and barcode beside the reviewed grams, and label both actions with the current portion.

## [Unreleased] - Check offline cache readiness against worker rules

- Device check rejects redirected or non-200 cached shell responses and empty dashboard policy headers. Report the four cached installation icons separately.

## [Unreleased] - Distinguish recurring meals in encrypted copies

- Number schedules consistently across the two offline pickers. Identify the product beside offline gram fields, including brand and barcode when saved.

## [Unreleased] - Recover older tab queues with oversized notes

- Stop before sending a note over the limit. Show the related note edits for copying and let users discard just that date’s queued note edits without losing other entries.

## [Unreleased] - Preserve daily notes at the character limit

- Check the 20,000-character limit before saving, queuing or encrypting a note. Keep the full paste for correction instead of truncating it or blocking tab sync.

## [Unreleased] - Compare the server day before a Bridge import

- Optionally check the diary day's start and exclusive end without sending measurements. Warn when the browser and server disagree at either boundary.

## [Unreleased] - Fuel Bridge 0.9

- Keep the exported phone day and its UTC offsets visible after a successful save, without repeating measurements. No file or permission changes.

## [Unreleased] - Validate local minutes across the diary calendar

- Fix silent time-check failures for attacks, taken doses and custom plate times near early years. Reject minutes outside the supported UTC calendar without changing the entered time.

## [Unreleased] - Identify products in recurring meals

- Check available brands and barcodes in expanded schedules and gram controls. Log and Edit actions identify their numbered schedule for assistive technology.

## [Unreleased] - Distinguish products on a draft plate

- Number staged portions and show available brands and barcodes. Each Remove button identifies its portion, and keyboard focus moves to the remaining text rather than another removal action.

## [Unreleased] - Compare label corrections with model readings

- Edited nutrition fields show the original suggestion in its printed unit. Missing readings stay distinct from zero. No additional image upload is needed.

## [Unreleased] - Check medication schedule dates before saving

- Both signed-in and encrypted offline schedules now refuse dates outside the diary calendar, including five-digit years that some browsers allowed but the server rejected.

## [Unreleased] - Preserve logged meal names during offline corrections

- Correcting times or portions in an encrypted copy keeps the original meal name, including line breaks, outer spaces and names longer than the rename field allows. Review existing drafts separately.

## [Unreleased] - Keep recurring meal names during schedule edits

- Changing times, weekdays or portions no longer strips spaces or line breaks from an untouched schedule name. The encrypted editor also accepts saved names with up to 120 Unicode code points, matching the server.

## [Unreleased] - Verify the diary before photo analysis

- Both meal suggestions and label reading check the diary before upload. A restore after this check can still receive the photo, but Fuel rejects a mismatched diary before contacting the model.

## [Unreleased] - Recheck Health Connect selections before sending

- Stop the entire import locally if Fuel has learned that a selected value is already recorded, sleep tracking is disabled for selected sleep, or the diary time zone changed. Unselected measurements do not block import.

## [Unreleased] - Check recurring meals at direct save

- Direct Log now refuses a changed or removed schedule, changed diary time zone or already logged occurrence. Offline confirmations still use the portions reviewed when queued.

## [Unreleased] - Distinguish medication choices offline

- Encrypted editing identifies unusual spaces in medication choices and repeats the selected hint below the picker when the label might be cut off.

## [Unreleased] - Distinguish medication records with different spacing

- Diary and Analysis show where medication names or doses contain outer or repeated spaces, without changing saved text or effect counts.

## [Unreleased] - Pause encrypted health sends when tracking is disabled

- Signed-in offline review rechecks the loaded health setting before sending a draft. It distinguishes a local stop from a server refusal and keeps unrelated drafts available.

## [Unreleased] - Respect the earliest diary date in comparisons

- Diary patterns no longer list year-zero dates as missing. MCP comparisons near the start of year 0001 return a summary instead of failing when the requested window extends beyond the calendar.

## [Unreleased] - Keep unrelated offline edits when health tracking is disabled

- When disabled tracking blocks a sleep, Energy & PEM, dose or attack change, the tab can discard just that record’s queued edits instead of the entire queue.

## [Unreleased] - Check chronic tracking before syncing tab symptoms

- New tab symptom edits pause if chronic tracking is disabled before delivery. Discard that date’s symptom edits without losing unrelated entries, or retry after re-enabling tracking. Existing queued operations are not rewritten.

## [Unreleased] - Refuse diary file links at server startup

- The server no longer starts through a symbolic link to a diary file. Such paths prevented manual and scheduled snapshots and could create an empty diary through a dangling link. Verify the actual database path before upgrading.

## [Unreleased] - Explain sleep selection in Fuel Bridge

- Android Bridge 0.8 shows the number of usable sleep records and distinguishes skipped records with insufficient staged sleep from invalid intervals or durations. Only the longest usable duration is transferred. No change to permissions or file format.

## [Unreleased] - Keep portion reviews tied to My foods

- The portion picker keeps the My foods source after an unchanged refresh and asks for a fresh selection if a personal correction changes. Barcode headings now show the translated label instead of template text.

## [Unreleased] - Keep health buttons tied to what was shown

- Sleep, Energy & PEM and migraine controls refuse to open a different entry after a background refresh. New attacks also check the loaded diary time zone. No changes to existing history.

## [Unreleased] - Choose a diary date when Today is unavailable

- Stop substituting the device date for an unavailable diary time zone. Ask for a date, withhold the streak, confirm the encrypted copy window and retain its end date during sync if the clock is unavailable.

## [Unreleased] - Check the diary clock before logging food

- Manual entries, food picker and Favorites now explain when the browser cannot use the loaded diary time zone. They no longer substitute device time for a missing zone at logging. No changes to saved meals or pending entries.

## [Unreleased] - Read daily nutrient totals without meal details

- Optional local MCP clients can request `get_nutrition_totals` with the separate `nutrition-totals:read` grant. Incomplete nutrients return null independently. No change to existing permissions.

## [Unreleased] - Distinguish a label's serving from its nutrition column

- Shell v157 no longer invents a 100 g serving for reviewed labels. Enter a printed serving weight manually or leave it unknown. Existing entries are unchanged.

## [Unreleased] - Set a meal time for a photo plate

- Shell v156 lets you specify when you ate on the selected date. The time stays with the portions on retry or tab sync. No photo metadata is used.

## [Unreleased] - Correct reported effects when the recorded zone is unavailable

- Shell v155 keeps the original medication status and intake time fixed in unsupported zones. Taken records can still receive effect updates. Notes remain editable on taken and skipped records, including encrypted drafts.

## [Unreleased] - Edit migraine details without changing unsupported local times

- Shell v154 keeps the recorded start and end read-only when the browser cannot use an attack's original time zone. Pain, aura and notes remain editable, including in an editable offline copy.

## [Unreleased] - Read private copies when the saved time zone is unavailable

- Shell v153 shows the saved diary and pending entries read-only rather than reporting an unlock failure or defaulting to the device clock. Signed-in review stays available.

## [Unreleased] - Show the Health Connect day boundaries

- Bridge 0.7 displays the phone's start and exclusive end times with UTC offsets before export. Sleep selection explains wake-date grouping. No additional file fields or permissions.

## [Unreleased] - Preserve unknown serving sizes in MCP meals

- Reviewed food proposals no longer invent a 100 g package serving when none is listed. Grams eaten and nutrient calculations are unchanged. Existing records are not rewritten.

## [Unreleased] - Test JPEG barcode reading on this device

- Device check now generates a test barcode, encodes it with the photo preview encoder and checks the digits using the local reader. It needs no personal image, camera permission, lookup or model.

## [Unreleased] - Check recurring meal buttons after background saves

- Stop stale Log and Edit buttons when Fuel has loaded a different schedule or diary zone. Log also checks for an existing occurrence before adding a meal or queuing it in the tab.

## [Unreleased] - Keep medication actions tied to the displayed record

- After a background refresh, stale medication buttons ask for a reload instead of opening a different schedule or switching between recording and editing a dose.

## [Unreleased] - Recover overlapping symptom edits after a failed save

- Keep the last confirmed or queued answers when another tap overlaps a failed save. A changed diary still blocks the follow-up instead of silently overwriting it.

## [Unreleased] - Review unrated sleep in Analysis

- Find positive-duration nights without a quality rating, including Health Connect imports. Rate a remembered night without retyping the duration or changing the selected date.

## [Unreleased] - Read a separate barcode photo during label review

- Check a barcode from a second image locally without changing the nutrition preview or sending another photo to the model. Confirm the digits before filling the optional barcode field.

## [Unreleased] - Read barcode photos in encrypted offline food search

- With Food search included in the private copy, read an EAN from a local photo and review the digits before searching cached foods. No image upload, automatic selection or diary write.

## [Unreleased] - Reject competing barcode readings

- Photo and camera scans no longer pick the first of two different EANs decoded side by side or on different sampled rows. The camera stops on ambiguity. Check the digits before Lookup.

## [Unreleased] - Preserve concurrent nutrition target edits

- Save only changed goals, so editing hydration no longer replaces a newer iron goal. Reject conflicting changes together. Reset checks all defaulted goals and leaves the weight goal alone.

## [Unreleased] - Protect profile edits and first-time setup

- Refuse outdated profile forms before recalculating targets or changing chronic-illness tracking. Preserve leading newlines and original line endings in an unchanged condition note.

## [Unreleased] - Protect weight entries from stale forms

- Analysis checks the original reading before saving a weight, including when tab sync redraws the form around an unsaved edit. A stale form can no longer replace a newer measurement or undo its target changes.

## [Unreleased] - Protect daily notes from stale edits

- Editing or clearing a daily note no longer replaces a newer note after a background refresh or concurrent save. Keep the draft visible on conflict. Preserve a leading newline when opening a saved note.

## [Unreleased] - Protect daily symptoms from stale saves

- Fixed a stale pain slider or symptom button replacing newer answers after a background refresh. Direct saves compare the entire original check-in again on the server. Tab logging keeps the original comparison when queuing changes.

## [Unreleased] - Keep Recent foods selections on the displayed food

- Fixed a background refresh shifting a different food under a Recent foods button. If the displayed record changed or disappeared, Fuel refreshes the buttons and asks for a new selection.

## [Unreleased] - Bind Favorites actions to the displayed meals

- Fixed stale Log and remove buttons acting on a different Favorite after a background refresh. Star changes now check the reviewed list on the server and preserve unrelated meal metadata.

## [Unreleased] - Protect displayed meal and weight deletions

- Fixed a stale delete button that could remove a different meal or a revised weight after a background note save refreshed the diary. The button now checks the record shown when it was drawn. Earlier deletions are not automatically repaired.

## [Unreleased] - Compare a processed photo plate with the diary

- When a direct plate save returns no matching meal, the photo panel shows the submitted date, time and portions for review. The photo and retry controls are cleared.

## [Unreleased] - Retain offline meals missing after a processed save

- Tab and encrypted meal retries now warn when the returned date has no exact match for the submitted meal. The local meal stays available for review without another send. Identical replacements cannot be distinguished.

## [Unreleased] - Keep diary dates independent of device time changes

- Previous and Next now visit consecutive calendar dates even when the device time zone skipped a day. Date labels, seven-day hydration and weight chart spacing use the same calendar. Saved dates and the diary time zone are unchanged.

## [Unreleased] - Faster Diary with long weight histories

- Count the streak by reading consecutive diary dates instead of sorting the entire weight history for every day. Use the diary calendar even when the device time zone skipped a date.

## [Unreleased] - Distinguish Health Connect import outcomes

- The web review now shows the file date and distinguishes a refused selection from an unconfirmed import. A measurement already present or sleep logging disabled blocks the entire selection.

## [Unreleased] - Browse local photo matches

- Photo suggestions now offer up to 32 local food matches across pages. Switching pages keeps the edited grams but requires a fresh selection. No additional model call is made.

## [Unreleased] - Preserve migraine notes when ending an attack

- Signed-in and encrypted attack edits keep untouched medication and trigger notes, including leading newlines, outer spaces and original line endings.

## [Unreleased] - Preserve medication text during unrelated edits

- Changing a reported effect no longer merges exact-text groups by stripping spaces from unchanged names or doses. Signed-in and encrypted edits preserve untouched dose notes and schedule text.

## [Unreleased] - Optional negative answers in health reports

- Include symptoms explicitly marked No in a report preview or PDF, separately from sleep and medication. Unanswered symptoms stay omitted. The default report still lists only positive symptom flags.

## [Unreleased] - Keep offline edits when changing the draft date

- Moving an encrypted symptom draft no longer substitutes the destination day's saved answers. Water corrections keep the entered total. Both still compare against the selected date before syncing.

## [Unreleased] - Keep snapshots separate from live diaries

- Refuse marked snapshots as live databases before listening or enabling WAL. Use the backup check and restore commands instead.
- Initialize a pre-created empty diary without SQLite companions before the first backup check.
- Reserve `.server.lock` destinations for Fuel's writer locks during startup, restore and JSON migration.

## [Unreleased] - Explain gaps in diary comparisons

- Show which dates were excluded and why, including missing sleep ratings, incomplete food totals and days without a recorded migraine peak. Scoring is unchanged.

## [Unreleased] - Protect encrypted drafts during edits

- Keep the entry type fixed while editing a pending draft. Show which draft will be updated and how to cancel without replacing it with a different entry.

## [Unreleased] - Compare recurring meals

- Expand a changed recurring meal in Diary to compare logged portions with the current schedule. Keep the details readable on narrow screens and prevent a second confirmation as before.

## [Unreleased] - Review medication effect counts

- In Analysis, expand a dose to see the individual taken entries behind its reported effects, without notes.
- Fix Medication, Sleep, Steps and the health summary being squeezed into a single narrow column on desktop.

## [Unreleased] - Compare Health Connect imports

- Show how file measurements compare with existing diary values without allowing replacements. Keep the review and import controls inside narrow phone screens.

## [Unreleased] - Reuse reviewed labels by barcode

- Optionally type an EAN-8 or EAN-13 when reviewing a nutrition label. Check digits locally and save to My foods for future scans without overwriting an existing personal correction.

## [Unreleased] - Corrected foods in photo review

- Refresh a photo suggestion when a displayed My foods match changes. Require a fresh choice instead of adding outdated nutrients. Keep edited grams and leave portions already on the plate unchanged.

## [Unreleased] - MCP review after a restore

- Check the loaded diary before showing or deciding MCP requests. An old tab could previously approve a new request while still displaying the previous diary.

## [Unreleased] - Profile, preferences and personal foods after a restore

- Block stale profile, settings and My foods changes after restoring a diary. Revert rejected language and theme selections and explain when the diary needs to be reloaded.

## [Unreleased] - Daily diary changes after a restore

- Stop stale tabs from changing daily notes, symptoms, weight, water, Favorites and nutrition targets or removing a matching meal or weight after restoring a backup.

## [Unreleased] - Health entries and schedules after a restore

- Check the destination diary before sending and saving sleep, check-ins, attacks, doses and both kinds of weekly schedules. Keep unsaved form values visible when a changed diary blocks a save.
- Wrap long medication editor titles on narrow displays.

## [Unreleased] - Direct meal saves after a restore

- Check the loaded diary before sending a meal and before saving it. A stale tab could previously add meals from the previous diary after a restore.

## [Unreleased] - Interrupted backup publication

- On supported Linux filesystems, publish snapshots and fresh restores with a single no-overwrite rename. An interruption could previously leave a second hard link and make Fuel reject the published file.

## [Unreleased] - Compare medication records and schedules

- In Diary, show differences between recorded and currently scheduled medication details for the selected date. Keep the existing record and avoid a second prompt.

## [Unreleased] - Daily symptom answers

- Distinguish Yes, No and Not recorded in Diary, including after encrypted offline sync. This does not change how answers are saved or which symptoms appear in reports.

## [Unreleased] - Camera photo crop alignment

- Fix shifted crops on JPEGs with rotation metadata. A crop could include unintended edges in the applied preview and therefore in a confirmed image upload. Check the full preview before sending.

## [Unreleased] - German photo search alternatives

- Offer a second local search for inflected German preparation words in photo review. Choose it explicitly and review a fresh match without losing edited grams.

## [Unreleased] - Fractional weight readings

- Accept readings such as 71.25 kg without blocking profile edits or rounding on resave. Show recorded precision in individual weight history entries and chart labels.

## [Unreleased] - Medication text review

- Select unsupported characters such as copied nonbreaking spaces in medication names and doses before saving or queuing. Keep the entered text for correction in both signed-in and encrypted offline forms.

## [Unreleased] - Offline recurring meal history

- Distinguish matching and different logged meals in the encrypted schedule picker. Older copies show an unknown version rather than implying the scheduled portions were logged. All logged occurrences remain disabled.

## [Unreleased] - Preserve conflicting SQLite rows

- Refuse conflicting or non-text metadata keys and non-object profile, settings or target records before assembling a diary. This prevents unrelated edits or snapshots from silently dropping stored data. Missing legacy objects still receive defaults.

## [Unreleased] - Food preparation searches

- Stop matching “raw rice” to strawberry rice products in local photo and offline results. Apply Core’s whole-word preparation checks to Austrian products and saved foods, including saved names in MCP search.

## [Unreleased] - Migraine history

- Show each attack’s original time zone in Diary and Analysis so identical local times in different zones are distinguishable before editing. Dates and counts are unchanged.

## [Unreleased] - Private offline copy

- Wait for pending daily notes and pain ratings before copying selected fields. Keep the previous encrypted copy if a selected edit fails and show the date to check.

## [Unreleased] - Sleep comparison release check

- Check calendar matches and sleep correlations against independent synthetic expectations in the packaged regression suite. No diary or scoring changes.

## [Unreleased] - Android Bridge 0.6

- Warn in English and German that a failed save can leave a partial or complete plaintext export. Distinguish an access check that blocked the write from an unconfirmed save.

## [Unreleased] - Validate deployment settings before opening the diary

- The NixOS module now rejects invalid vision model names during evaluation. Server startup checks the listener, HTTPS origin and vision name before creating the diary or its writer lock.

## [Unreleased] - Handle unavailable live food results

- External search now keeps generic matches on an upstream 404. Barcode lookup still reports a missing product. Fuel closes error responses before retrying and rejects ambiguous, incomplete or oversized live product JSON.

## [Unreleased] - Test the packaged application

- Migraine attack start and end times now reject `24:00` on Python 3.14 as on 3.13. Use `00:00` on the next date. Check older imports and snapshots before upgrading; existing entries are not rewritten.
- The Nix `regressions` check runs the Python and frontend suites against packaged runtime files, without checkout copies filling in missing modules or assets. Node remains test-only.

## [Unreleased] - Keep public files available online during cache errors

- An active worker can load matching app files online when browser cache storage fails. Austrian product search can use a validated refresh even if the browser cannot store it. Offline availability still requires a readable cache.

## [Unreleased] - Show fractional pain ratings in matched days

- Diary patterns no longer rounds distinct daily pain ratings to the same tenth when showing the dates behind a comparison. Scores and saved records are unchanged.

## [Unreleased] - Preserve serving sizes in photo and offline meals

- Adding a portion directly from a photo suggestion or encrypted food search no longer substitutes the eaten amount for the reference serving in Recent foods. Unknown serving sizes stay unknown.

## [Unreleased] - Check manual portions before saving

- Manual diary entries, My foods and encrypted manual drafts now check calories, individual macros and combined macros against the entered portion weight. An invalid edit leaves the previous encrypted draft intact.

## [Unreleased] - Check meal times during MCP review

- Settings shows the diary time zone captured for a proposed meal or recurring meal. Approval now stops if the zone has changed, even when the schedule and portions still match.

## [Unreleased] - Accept decimal label totals at the macro limit

- Fixed valid per-100 g labels rejected during transcription or review when decimal protein, carbohydrate and fat readings added up to 102 g but rounded slightly higher in binary arithmetic.

## [Unreleased] - Preserve recovery files at startup

- Server startup now refuses a missing or empty diary with leftover SQLite sidecars before opening SQLite. Existing diaries can still recover normal committed WAL changes.

## [Unreleased] - Restore health reports and comparisons

- Fixed a missing timer reference that prevented the report, diary patterns and sleep comparison buttons from opening. The buttons now wait for pending pain saves across dates and flag unsaved symptoms instead of showing older ratings.

## [Unreleased] - Review 30 days of imported steps

- Analysis lists recorded days through the selected date and averages only recorded counts, including zero. View a day without changing its records. Step removal confirms the date and count.

## [Unreleased] - Adjust recurring portions in the diary

- The signed-in weekly meal editor can resize eligible saved portions and copies from the diary or Favorites. The preview updates as grams change. Source meals, Favorites and past logs stay unchanged.

## [Unreleased] - Keep photo review edits when another analysis fails

- Cancelling or declining another analysis of the same preview no longer clears edited label fields or meal suggestions. Failed and empty results also keep the earlier review. New suggestions replace it, not portions already on the plate.

## [Unreleased] - Pause tab sync on a changed receipt

- When a dose, attack or daily record no longer matches an acknowledged tab edit, Fuel pauses before sending later edits. Compare the returned record and discard only that record's local edits before resuming the rest.

## [Unreleased] - Check encrypted health entries after delivery

- When a retry confirms a processed dose, attack, sleep, wellbeing, symptom, weight or note change but the diary no longer matches, the draft stays available for comparison without another send option.

## [Unreleased] - Prevent two servers from writing the same diary

- Server startup now takes a separate exclusive writer lock per diary. A second Fuel server on a different port cannot start against the same database. Manual backups remain available during service.

## [Unreleased] - Protect the previous diary during JSON migration

- Migration takes an exclusive offline lock. Forced imports require explicit source and destination paths and a checked safety snapshot before replacing an existing SQLite diary. Keep the snapshot separate from the incoming JSON backup.

## [Unreleased] - Check edited macros against portion weight

- The food picker checks edited energy and macro amounts against the selected grams before logging, staging, saving a personal food or adding a recipe ingredient. Existing entries are unchanged.

## [Unreleased] - Save daily pain independently by date

- Changing pain on another day no longer cancels the first day's pending save. Returning to the day shows the pending value. Toggling a symptom saves it together with the latest pain value, without a second delayed write.

## [Unreleased] - Check the Health Connect destination

- Health Connect imports and step removals now check the diary generation before sending and again before writing. A restore during review requires reloading and checking the destination.

## [Unreleased] - Check portion edits against sugars and saturated fat

- The portion picker rejects edited carbohydrate and fat totals below their recorded components before logging, staging, saving a personal food or adding a recipe ingredient.

## [Unreleased] - Adjust recurring portions offline

- Change grams directly in encrypted weekly meal schedules when the saved per-100 g values match. Previous logs and pending confirmations keep their original portions. Pending schedule resizes need shell v88 or newer.

## [Unreleased] - Keep offline schedule reviews in the right time zone

- Encrypted sync refreshes the diary zone for future drafts. If the zone changed after a schedule edit or removal was processed, a retry keeps the original review and warns against resending it.

## [Unreleased] - Correct saved portions offline

- Change grams directly in encrypted logged-meal corrections when the saved per-100 g values match the original portion. Review before sending. Schedules are unchanged. Pending resizes require shell v86 or newer.

## [Unreleased] - Preserve ambiguous stored records

- Diary reads, saves and snapshots reject invalid stored JSON rather than silently dropping a duplicate measurement or turning an underflowing value into zero. No automatic repair.

## [Unreleased] - Show the recorded zone for skipped doses

- Medication history, offline reviews and opt-in dose reports now distinguish skipped records from different time zones without adding an intake time or effect.

## [Unreleased] - Retry a plate without logging it twice

- Online **Log plate** now keeps the same meal, date, time and receipt ID for an explicit retry after a lost response. Leaving the preview loses that retry option.

## [Unreleased] - Check diary time when saving weekly schedules

- Signed-in recurring meal and medication schedule forms now check the diary time zone shown on opening. A changed zone blocks creation, edits and deletion until reviewed again.

## [Unreleased] - Protect daily backup history

- Validate the entire daily rotation set before deleting any old snapshots. Damaged newer copies can no longer displace a usable older copy. Ignore filenames with impossible calendar dates.

## [Unreleased] - Tied intake values in diary patterns

- Avoid a spurious sleep association from ranking 0.1 g plus 0.2 g above 0.3 g. Browser and MCP comparisons round daily intake to ten significant digits before ranking. Matched days now show small amounts instead of rounding them to zero.

## [Unreleased] - Reject invalid Unicode before processing JSON

- Reject unpaired surrogates in JSON keys and values before dispatch. An invalid MCP request ID can no longer leave a proposal pending while breaking the reply.

## [Unreleased] - Offline label scoring

- Compare unedited photo-label responses with independent per-100 g references using `check_labels.py --score`. Share input validation and byte hashes with the weighed plate check. No app or model change.

## [Unreleased] - Reported medication effects

- Analysis groups 30 days of reported effects by medication name and dose. Counts separate missing and unsure responses from no relief and exclude skipped entries.

## [Unreleased] - Health Connect diary time zone

- Show the diary time zone when reviewing a Bridge file. Refuse the entire import if that setting has changed. The file does not specify the phone zone; the date stays as recorded.

## [Unreleased] - Move offline portions into logged meals

- Add or replace portions in a logged meal by moving unsent same-day meal drafts into one encrypted correction. Confirm locally and review after login. The moved drafts no longer queue separate meals. Requires shell v79 for pending corrections with additions.

## [Unreleased] - Sign-out across open tabs

- On confirmed sign-out or a logout response of HTTP 401, notify other listening Fuel tabs to clear the signed-in view and temporary downloads. Preserve their stored queues for review after login.

## [Unreleased] - JSON export cleanup

- Revoke every outstanding temporary diary download link in a tab when its session clears, not only the most recent one. Stop retaining the last export on the window. Already downloaded files are unaffected.

## [Unreleased] - Micronutrient coverage

- Label partial daily micronutrient sums, show how many portions reported a value when known, and compare only complete totals with targets. Keep small positive amounts visible.

## [Unreleased] - Complete nutrients in Analysis

- Count calories and each macro independently in rolling averages and goal rates. Break the protein line at missing values and keep complete calories visible. End the weekly summary at the selected date.

## [Unreleased] - Incomplete meal previews

- Withhold incomplete plate and weekly meal calories, diary balances and affected macros instead of showing missing readings as zeros or partial totals. Logged values are unchanged.

## [Unreleased] - Separate MCP medication schedule access

- Add `get_medication_plans` under the new read-only `medication-plans:read` grant. Existing clients gain no access. Matching current plans are independent of dose history.

## [Unreleased] - Partial product labels

- Keep unknown live Open Food Facts nutrients out of logged portions and diary comparisons instead of recording zeros. Preserve small positive readings. Require complete calories and macros before saving a personal food or recipe ingredient.

## [Unreleased] - Typed diary comparisons

- Reject changes when a reviewed number and a saved yes/no answer differ in type, including nested meal and schedule fields. Keep equivalent numeric values compatible with browser JSON.

## [Unreleased] - Weekly meal time zones

- Show the original diary time zone on new offline meal schedules. Block creation if it changed and flag a changed zone on receipt replay without duplicating the plan.

## [Unreleased] - Remove a logged meal offline

- Draft removal of an entire saved meal with separate signed-in review. Refuse changed, moved or duplicate records, preserve weekly schedules and never repeat a processed removal on retry.

## [Unreleased] - Correct saved meals offline

- Opt in to complete meal records to draft name, time and portion removals offline. Review before sending. Retained portions keep their metadata and recurring schedules stay unchanged.

## [Unreleased] - Checked meal corrections via the sync API

- Add `mealCorrection` to replace only a matching logged meal. Preserve recurring meal identity and use the original receipt on retry, even after a later deletion. No offline editor change yet.

## [Unreleased] - Preserve recurring meal identity during edits

- Keep the original occurrence when updating meal portions through the API. Reject attempts to assign a different schedule or use negative, fractional or boolean meal positions for updates and deletions.

## [Unreleased] - Complete JSON uploads

- Require one bounded decimal Content-Length and no transfer encoding on JSON requests to the backend. Reject short reads before decoding or saving.

## [Unreleased] - Check photo analysis response lengths

- Reject incomplete or ambiguously framed local model replies before showing food suggestions or nutrition labels, even if the received bytes form valid JSON.

## [Unreleased] - Narrow migraine history access

- Add local MCP `get_attacks` and `attacks:read` for start-date records and eligible migraine comparisons without daily symptom or wellbeing access. Existing symptom grants are unchanged.

## [Unreleased] - Missing values in encrypted meal history

- Preserve unknown nutrients separately from zero in new copies, flag incomplete days, warn about older copies and keep small amounts visible in pending meal reviews.

## [Unreleased] - Scheduled dose time zones

- Reject new scheduled dose confirmations from a different diary time zone, including offline drafts and skipped doses. Preserve historical edits and completed sync receipts.

## [Unreleased] - Check the packaged Android manifest

- Stop the optional Bridge build on unexpected permissions or compiled manifest changes. Provide the same check for an owner-signed test copy.

## [Unreleased] - Optional sleep in health reports

- Include wake-date sleep duration and quality alongside daily ratings by separate choice for each preview. Requires a visible Sleep tracker.

## [Unreleased] - Protect snapshots from SQLite sidecar collisions

- Reject reserved restore filenames before opening SQLite, check for orphan files before publishing, and refuse linked sidecars during backup and restore.

## [Unreleased] - Release the vision slot before reporting failure

- An immediate manual retry after failed photo analysis no longer competes with the previous error response. Overlapping model calls remain blocked.

## [Unreleased] - Back up diaries before the first logged day

- Scheduled backups no longer skip valid imports containing only personal foods, recurring meals or medication schedules.

## [Unreleased] - Preserve server records on tab conflicts

- **Keep server** now asks before discarding all pending edits to the conflicting record, including later deletions. Unrelated edits remain pending for review. Shell v67.

## [Unreleased] - Cancel unsent photo analysis when leaving review

- Closing the photo or analysis panel or hiding the page during local preparation requires fresh confirmation. Already dispatched uploads cannot be recalled. Shell v66.

## [Unreleased] - Enforce the camera scan deadline

- Count permission and playback delays against the 30-second scan limit. Stop late streams and ignore expired barcode results. Shell v65.

## [Unreleased] - Keep the current Health Connect review

- Ignore delayed errors from earlier file selections, distinguish unreadable files from invalid transfers, and block repeated clicks during import. Shell v64.

## [Unreleased] - Correct saved water totals offline

- Draft a replacement total separately from adding a glass. Compare the saved amount at signed-in review and preserve later changes on retry. Pending corrections require shell v63 or newer.

## [Unreleased] - Keep concurrent water changes

- Apply online glass buttons to the latest diary total under the server lock. Warn on unconfirmed changes instead of retrying. Shell v62.

## [Unreleased] - Preserve portion precision

- Keep small nonzero amounts and unedited nutrient values when logging through the full portion picker, including reviewed labels and photo matches. Shell v61.

## [Unreleased] - Enforce private viewer expiry on use

- Check device and browser clocks before saving or sending encrypted drafts, including after a delayed confirmation. Shell v60.

## [Unreleased] - Count server suspend in review and undo deadlines

- Expire pending MCP decisions after five elapsed minutes and deletion undo after 30 elapsed seconds on Linux, including suspend. Recheck before writing approved changes.

## [Unreleased] - Check recurring meal confirmations

- Flag logged meals that differ from the schedule. Pause tab sync for a mismatched or missing recurring meal instead of reporting success. Compare portions and discard only that queued confirmation. Shell v59.

## [Unreleased] - Water-only MCP permissions

- Read daily water or propose reviewed additions independently, without granting meal access. Water comparisons can use the narrower read grant. Existing nutrition grants retain their behavior.

## [Unreleased] - Check the offline sync destination

- Bind tab logging and private copies to the loaded database generation. Check before sending queued edits on reconnect or retry. Shell v58 needs the authenticated X-Fuel-Generation header.

## [Unreleased] - Encrypted daily removals

- Draft removal of saved weight, notes and daily pain and symptoms offline. Compare originals at signed-in review and protect recreated records on retry. Pending removals of these fields require shell v57.

## [Unreleased] - Fuel Bridge 0.5

- Never substitute an older weight for an invalid latest reading. Explain omitted weight and step values in both languages and preserve other usable measurements for review.

## [Unreleased] - Protect legacy migration backups

- Publish the validated JSON bytes atomically with private permissions. Reject unsafe backup paths, SQLite sidecar collisions and unpaired Unicode surrogates before replacing the backup.

## [Unreleased] - Weighed plate evaluation

- Add an offline release check for food identification and individual portion errors against a weighed reference. No runtime or model changes.

## [Unreleased] - Protect scheduled medication prompts

- Compare the displayed medication schedule before recording a new dose in the signed-in diary or tab queue. If the schedule changed or the slot is occupied, discard the conflicting queued dose edits separately from unrelated work. Shell v56.

## [Unreleased] - Fit detailed photos for analysis

- Resize oversized previews locally for meal recognition and label reading. Preserve the reviewed frame, send at most one JPEG per confirmation and cancel on reframing during preparation. Shell v55.

## [Unreleased] - Fuel Bridge 0.4

- Explain missing selected measurements before export, distinguish weight conflicts and preserve recorded zero steps. Restrict measurement collection in the day summary to the frozen field selection. No new permissions or file format changes.

## [Unreleased] - Recover evicted offline files

- Restore missing same-release public assets when requested online. Require the dashboard's policy header on install and recovery. Device check exercises a temporary edit lock and independently checks the two cached food indexes. Shell v54.

## [Unreleased] - Sleep quality comparisons

- Compare recorded 1–5 sleep quality with fatigue, migraine peak pain and other ratings, or compare food and water with sleep quality. Unrated nights stay out of these comparisons. Available in Diary patterns and scoped local MCP comparisons. Shell v53.

## [Unreleased] - Add portions to weekly meals offline

- Copy selected portions from unsent meal drafts into an existing recurring meal. Review the revised schedule independently of intake. Pending additions require shell v52 or newer.

## [Unreleased] - Offline medication and migraine record removals

- Draft removal of one saved dose record or migraine attack. Confirm separately after login. Other records and schedules stay intact. Pending removals of these records require shell v51 or newer.

## [Unreleased] - Offline sleep and wellbeing removals

- Draft removal of a saved sleep or energy/PEM record in an opted-in encrypted copy. Review and confirm after login. Preserve newer entries on conflicts and receipt retries. Pending removals need shell v50 or later.

## [Unreleased] - Synthetic nutrition label checks

- Add four reproducible German and English label examples and a source-only, opt-in check of uncorrected Fuel suggestions. Includes serving and liquid controls. No model or image tooling is added to the server package.

## [Unreleased] - Reject ambiguous diary input

- Reject duplicate JSON fields and numeric underflow to zero before accepting API writes or migrating a diary. Share the same decoding checks with local MCP and vision responses. Existing records are unchanged.

## [Unreleased] - Strict Bridge file review

- Reject repeated fields and empty transfers before displaying measurements. Reject fractional and exponent step or sleep counts rather than rounding them into valid-looking values. Shell v49.

## [Unreleased] - Fuel Bridge 0.3

- Check sleep-stage intervals before transfer. Skip ambiguous sessions, preserve gaps and count only explicit asleep stages. JVM fixtures now exercise the app's actual calculation, not just precomputed durations. Physical Android acceptance is still required.

## [Unreleased] - Reject ambiguous photo analysis

- Reject repeated JSON keys, invalid numeric readings and incomplete or contradictory model responses instead of silently selecting the last label or portion value.

## [Unreleased] - Edit recurring meals offline

- Draft changes to saved meal names, times, weekdays and portion selections, or remove a schedule. Keep prior logs intact and compare the saved schedule before applying changes. Newly saved pending schedules require shell v48 or newer.

## [Unreleased] - Offline medication schedule drafts

- Draft new, changed or removed medication plans with the existing encrypted medication opt-in. Review after login; check the current plan and timezone without changing dose records. Shell v47 reads older copies; newly saved pending schedules require v47 or newer.

## [Unreleased] - Offline recurring meal creation

- Turn an encrypted meal draft into a weekly schedule without logging intake. Review and synchronize schedules and confirmed meals independently. Pending schedules require shell v46 or newer.

## [Unreleased] - Encrypted multi-food meals

- Combine same-date manual and catalog portions offline. Split unsent meals to edit individual portions, or review and send together. Shell v45; older readers cannot open a copy while grouped drafts are pending.

## [Unreleased] - Scoped diary comparisons

- Add local MCP `compare_patterns` for saved sleep, nutrition and health records. Require separate analysis permission and both underlying read permissions. Return aggregate results, not individual pairs.

## [Unreleased] - Reviewed migraine records

- Add a separate local MCP attack proposal permission. Require explicit ongoing status or a complete end time, and reject timezone changes and duplicate local starts. Shell v44.

## [Unreleased] - Reviewed medication records

- Allow independently authorized local MCP proposals for reported scheduled or as-needed doses. Check the plan, timezone and existing entries at approval. No medication advice or automatic logging. Shell v43.

## [Unreleased] - Reviewed recurring meal logging

- Return schedule IDs in local MCP routine search and allow separately authorized proposals for a single scheduled occurrence. Reject stale or duplicate approvals. Show missing calories separately from zero. Shell v42.

## [Unreleased] - Reviewed local MCP daily records

- Add separately scoped weight, sleep, symptom and wellbeing proposals. Preserve existing records and unreported answers. Turning off chronic illness clears pending health proposals. Shell v41.

## [Unreleased] - Reviewed local MCP nutrition requests

- Add separately granted water and meal proposals. Check portions and approve or decline in authenticated Settings. Record decisions once per client and request ID. Shell v40.

## [Unreleased] - Local MCP food search

- Add a separate foods:read permission for bilingual Core, Austrian product and personal food search. Preserve barcode corrections and missing nutrients. Existing clients receive no new access.

## [Unreleased] - Android transfer checks

- Fuel Bridge 0.2 binds the preview to the selected date, fields and time zone. Recheck access after the picker and before writing. Reject stale health callbacks and changed previews.

## [Unreleased] - Review meal suggestions beside the photo

- Check estimated grams inline against Core, Austrian and personal foods. Stage each match once, remove to revise, then log the reviewed plate. Shell v39.

## [Unreleased] - Additional nutrition label fields

- Review sugars, saturated fat, fibre, salt and sodium from optional per-100 g label analysis. Preserve missing values and convert confirmed salt to sodium once. Shell v38.

## [Unreleased] - Daily symptoms after offline restart

- Separately opt in to encrypted daily pain and symptom editing. Distinguish unanswered flags from No and zero pain. Recheck the chronic profile and prior record on sync. Shell v37.

## [Unreleased] - Local MCP read access

- Add an experimental, disabled-by-default Unix socket and stdio launcher with separate revocable client grants for six read tools. Browser preferences do not control the listener. Shell v36.

## [Unreleased] - Migraine attacks after offline restart

- Separately opt in to save 30 days of migraine attacks, including triggers and medication notes. Record or finish attacks offline and review each change before syncing. Shell v35.

## [Unreleased] - Recurring meals after offline restart

- Opt in to save weekly meals and portions in the encrypted copy. Review and confirm individual occurrences. Keep conflicting versions for manual review. Shell v34.

## [Unreleased] - Encrypted medication records

- Opt in to save medication plans, dose history and notes for offline recording. Compare the original schedule before accepting new scheduled drafts. Shell v33.

## [Unreleased] - Search foods after offline restart

- Opt in to include My foods and corrections in the encrypted copy. Search cached Core and Austrian entries, adjust portions and review individual meal sync. Shell v32.

## [Unreleased] - Local photo framing

- Rotate and crop meals, nutrition labels and barcodes locally before review. Crop from the original resolution, block analysis while adjusting and require a new confirmation after framing. Shell v31.

## [Unreleased] - Consistent installed app updates

- Keep encrypted offline unlock available when the HTTPS proxy returns a service outage instead of a Fuel setup response.
- Shell v30 keeps HTML and scripts on the same release in controlled tabs. Reject mixed-version installs, wait for tabs to close and report pending updates in Device check. Preserve the X-Fuel-Shell header through the HTTPS proxy.

## [Unreleased] - Encrypted daily edits

- Opt in separately to weight, daily notes, sleep and energy/PEM in private offline copies. Review changes against the original value before sync. Conflicts preserve the server entry. Shell cache v29.

## [Unreleased] - Android Health Connect

- Experimental Android 14+ read-only companion and reviewed one-day transfer of weight, steps and staged sleep. Existing measurements are protected. Shell cache v28. Physical acceptance pending.

## [Unreleased] - Sleep tracking

- Added sleep duration and optional quality by wake date, a 30-day history, tab sync and matched comparisons with fatigue, migraine severity and food intake. Missing days remain unknown. Shell cache v27.

## [Unreleased] - Medication history

- Added optional weekly medication schedules, individual taken/skipped records, self-reported effects and 30-day history for chronic-illness profiles. Schedules do not log doses automatically. Dose entries support tab sync. Printable dose history requires separate opt-in and excludes dose notes. Shell cache v26.

## [Unreleased] - Recurring meals

- Combine selected meals or favorites into reusable weekly schedules. Confirm one occurrence per selected date, including through tab sync. Editing or deleting a routine leaves historical entries unchanged. Shell cache v25.

## [Unreleased] - Encrypted offline entries

- New private offline copies accept manual meal and water entries across restarts. Edit pending values, then explicitly send from Settings after login. Reuse server receipts after uncertain delivery and refuse stale copies. Existing tab logging is separate. Shell cache v24.

## [Unreleased] - Optional server vision

- Added one-shot food and gram suggestions and per-100 g nutrition label transcription with review before logging. Both require explicit image transfer confirmation and a separately configured loopback vision model. Disabled by default. Shell cache v23.

## [Unreleased] - Deployment checks

- Added dashboard script and permission policies, NixOS loopback and port validation, packaged shell checks and a bilingual browser capability check. Added a staging and physical phone checklist in RELEASE.md. Shell cache v22.

## [Unreleased] - Optional trackers, private offline viewing and meal photos

- Added a browser-local module registry for optional diary, analysis and food logger panels.
- Added an opt-in encrypted, read-only 30-day meal and water copy for offline startup, separate from login and queued writes.
- Added local photo preview, barcode reading and a portion-based plate builder. The photo is never sent with the meal. Shell cache v21.

## [Unreleased] - Diary patterns

- Compare recorded food or water amounts with same-day or next-day health ratings in Analysis. Inspect paired dates and sample counts, with limited-data warnings and no inferred migraine-free days. English and German; shell cache v20.

## [Unreleased] - Energy and health reports

- Added optional daily energy, fatigue, exertion and PEM check-ins with offline conflict detection, plus a bilingual 7/30/90-day report preview for printing or saving as PDF. Medication and trigger notes default to off. Shell cache v19.

## [Unreleased] - Migraine diary

### Added

- Chronic-illness profiles can log and edit individual migraine attacks across midnight, including peak pain, aura, possible triggers and medication notes. Analysis counts recorded starts over 30 days. English and German controls, per-attack offline conflict checks and shell cache v18.

## [Unreleased] - Catalog refresh and camera entry

### Added

- Opt-in monthly NixOS timer and standalone updater for the Austrian catalog. Validated atomic publication, export dates and conditional PWA cache refresh (v17).
- Local EAN-8 and EAN-13 camera scanning with a visible preview, Stop, automatic timeout and separate lookup action.

## [Unreleased] - Austrian products

### Added

- 7,270 Austrian Open Food Facts products in a separate ODbL snapshot. Local search, offline barcode lookup and paginated BILLA, SPAR, Hofer and Lidl filters. Personal overrides still take priority. PWA shell cache v16.

## [Unreleased] - Local food catalog

### Added

- Local and offline reference search across 7,090 bilingual BLS records and 27 USDA-based staples. Includes regional aliases, preparation variants, source notices and nutrient coverage. Shell cache v15.
- My foods, reusable recipes with final weights, personal barcode overrides, and optional SQLite indexing of Open Food Facts TSV exports. Normal text search no longer contacts Open Food Facts unless requested.

## [Unreleased] - Offline diary

### Added

- Opt-in logging in an open, signed-in tab, with automatic retries, duplicate protection and explicit review of conflicting values. English and German status and recovery actions. Shell cache v14 continues to exclude API traffic.
- SQLite sync receipts are local to the live database. Restore and replacement migration invalidate old queues.

## [Unreleased] - Backup, restore and undo

### Added

- Daily private SQLite nutrition snapshots with configurable retention, manual copies, and authenticated status in Settings. Local-only restore validates the source and makes a checked safety snapshot before replacing existing records.
- Session-bound Undo for recent meal and weight deletions in English and German. Conflicting edits are rejected, and unrelated changes survive. The shell cache is now v13.

## [Unreleased] - Illustrated workspace

### Changed

- Redesigned sign-in, Diary, Analysis and Settings with local day/night artwork, a calorie dial, compact goals and expandable detail. Added desktop top navigation, phone bottom navigation and a direct food logging shortcut. Phone sign-out is in Settings.
- Search, barcode and manual entry use the selected diary date instead of jumping to today. Diary and Analysis share date controls. Same-day hydration updates preserve in-progress food forms.
- Updated German labels, number formatting, drawer focus and the cached shell. Refreshed screenshots with synthetic data.

## [Unreleased] - Diary integrity

### Fixed

- Keep delayed notes on their original dates, preserve drafts across rerenders, apply rapid hydration changes in order, and ignore outdated food searches.
- Correct large manual portions in recent foods and preserve fractional weekly rates across profile edits.
- Preserve custom micronutrient, hydration and weight goals during recalculation. Reject nonfinite numeric updates and malformed meal items.
- Check nested imports and compute counts before replacing data. Support IPv6 loopback startup and bracketed origins.

## [Unreleased] - Interaction feedback

### Changed

- Reverted the more pronounced button, navigation, card and overlay animations.

## [Unreleased] - Appearance

### Added

- Persisted light and dark themes and refined interaction motion, with reduced-motion support.
- Clarified that the diary's macro percentages represent the share of macro calories, rather than progress toward each target.

## [Unreleased] - Compact workspace

### Changed

- Refined the dark workspace and Settings layout, with more compact mobile navigation and diary summaries. Provider token forms remain accessible while secondary providers can be expanded as needed.

## [Unreleased] - Short PIN support

### Changed

- Allow passwords of at least six characters, including six-digit PINs. Restrict access upstream because short PINs are substantially weaker than longer passphrases.

## [Unreleased] - Provider token management

### Added

- Authenticated Settings UI and API to save, replace, and remove API tokens for OpenAI, Anthropic, Google, and other; responses expose only stored/not-stored status. Tokens are plaintext in private files under the auth directory, not encrypted; backups are sensitive. Use HTTPS except for local development.
- Provider and MCP preferences remain inert. Token storage makes no AI requests and enables no ChatGPT sign-in or MCP connection. No HTTPS proxy is included.

## [Unreleased] - Login implementation

### Added

- Shared-password API login, interactive local `--set-password` setup and reset, revocable sessions with optional remember me, and CSRF and Host/Origin checks. The backend accepts loopback binds only; remote access requires a separately configured HTTPS reverse proxy forwarding the exact public origin's Host.
- A persistent global login throttle locks login for 60 seconds after five failures; it can be abused to deny service, so restrict access upstream. Authentication paths require private ownership and permissions and reject symlink traversal. The NixOS module exposes `services.fuel.origin` without configuring a proxy.
- The current LAN-direct deployment must be redesigned before deployment. No proxy is included and no deployment is assumed; these controls do not guarantee full security. These changes do not enable AI or MCP.

## [Unreleased] - About version correction

### Fixed

- Corrected the version shown in Settings to 0.1.

## [Unreleased] - Navigation and credential groundwork

### Changed

- Redesigned the interface with compact left-hand navigation for desktop and mobile.

### Added

- Initially added a private provider-credential storage building block without application or network access; see the later provider token management entry for its integration.

## [Unreleased] - Integration preferences

### Added

- Provider preference choices: none, OpenAI, Anthropic, Google, and other; MCP access preference choices: disabled, read-only, and read-write. These remain inert and do not enforce access control; see the later provider token management entry for separate token storage.
- At that stage Fuel was unauthenticated on a LAN. Plan authentication, authorization, data exposure, and safe read/write boundaries before any future integration becomes operational; see the later login implementation above.

## [Unreleased] - Version correction

### Changed

- Corrected the HTTP server and Nix package version to 0.1.

## [Unreleased] - NixOS flake

### Added

- Optional reusable NixOS module and self-contained package, with loopback defaults and private persistent service state.

## [Unreleased] - Login removal (in progress)

### Changed

- Removed login and made loopback the default bind. Anyone who can access Fuel can read and write sensitive data; restrict remote access to a private network or access-control proxy. TLS alone is not access control. Never deploy without the user's explicit authorization.

## [Unreleased] - 2026-08-13

### Added

- "Remember me" checkbox on the login page: checked (default) keeps the 30-day persistent session cookie; unchecked issues a browser-session cookie that expires when the browser closes.

## [Unreleased] - 2026-08-12

### Added

- Installable PWA shell with a manifest, 192/512/maskable/Apple icons, network-first navigation, and a versioned offline-shell cache.
- Locally vendored htmx 2.0.4 and Alpine.js 3.14.9, removing runtime CDN dependencies.
- SQLite persistence with WAL mode and a busy timeout, plus an idempotent JSON migration script that creates a backup and protects populated databases unless forced.
- Expected weekly weight-change regulator in onboarding and Settings, with synchronized −/+ controls and a `0–1.5 kg/week` slider.
- First-login onboarding for age, sex, height, weight, activity level, goal, chronic-illness context, and preferred protein per kilogram.
- Editable profile, IANA timezone, and micronutrient targets in Settings.
- Profile-based Mifflin-St Jeor calorie and macro calculator, including goal adjustment and automatic target recalculation after a weight change.
- Diary progress for fiber, sodium, sugars, saturated fat, cholesterol, potassium, calcium, iron, magnesium, zinc, vitamin C, vitamin D, and vitamin B12.
- Open Food Facts mapping for supported micronutrients.
- Timezone-aware “today”, defaulting to `Europe/Vienna`.
- Curated USDA-backed generic foods that remain searchable when Open Food Facts is unavailable.
- Fully bilingual interface (English/German) with a persisted in-app language switch; Open Food Facts search and product lookup follow the selected language.
- Hydration history tooltips showing the exact volume and share of the daily goal on hover, focus, or tap, plus a − glass decrement button.
- Migraine symptom tracking on chronic-illness profiles: a daily card with a 0–10 pain regulator and five flags (fatigue, tiredness, nausea, light sensitivity, dizziness), debounced auto-save, and JSON export support.

### Changed

- Hardened the PWA manifest (id, description, display override, categories) for a smoother Android install prompt.
- Replaced fixed calorie goal adjustments with `weight_change_per_week × 7700 / 7` kcal/day: a deficit for loss, a surplus for gain, no adjustment for maintenance, and the existing 1200 kcal/day floor.
- Moved profile and nutrition-target forms into floating Settings panels (mobile bottom sheet, centered desktop modal) and stacked Settings in one full-width column.
- Served the manifest, service worker, icons, and vendored static assets without authentication so the PWA shell can install and update before login.
- Ranked unbranded and curated generic foods ahead of branded Open Food Facts results.
- Made generic-food search and display names bilingual in German and English, including corrected German names.
- Added an Open Food Facts retry while preserving generic results during upstream failures.
- Reordered Diary to hero → macros and protein → food logger → hydration → meals → food detail → favorites → meal timeline → daily note.
- Placed the macro and protein cards side by side directly below the hero on desktop.
- Made hydration and the meal timeline full-width cards on desktop, with the timeline directly above the daily note.
- Moved weight entry to Analysis directly above the 30-day weight trend.
- Matched desktop and mobile navigation with exactly two tabs, Diary and Analysis; Settings is reached from the gear icon.
- Opened the food portion picker in the detail drawer for a more focused logging flow.
- Gated the meal timeline, daily note, and migraine-symptom cards to profiles with chronic illness enabled; other profiles get a leaner diary.

### Fixed

- Show calorie overshoot as `+N kcal over` in a warning color instead of clamping the remaining readout to `0 kcal left`.
- Added the missing delete control to each weight-log entry on Analysis.
- Gave Analysis charts a responsive `clamp(240px, 32vw, 320px)` height and balanced aspect ratio instead of a squashed fixed layout.
- Fixed compressed, unreadable charts on narrow screens by switching to `preserveAspectRatio="xMidYMid meet"` with responsive axis and target labels.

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
