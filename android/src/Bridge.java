package org.fueltracker.bridge;

import android.app.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.health.connect.*;
import android.health.connect.datatypes.*;
import android.os.*;
import android.view.WindowManager;
import android.widget.*;
import java.io.*;
import java.time.*;
import java.util.*;
import java.util.function.Consumer;
import static android.health.connect.HealthPermissions.*;
import static android.health.connect.datatypes.SleepSessionRecord.StageType.*;

public final class Bridge extends Activity {
    private final Map<String, CheckBox> fields = new LinkedHashMap<>();
    private final boolean de = Locale.getDefault().getLanguage().equals("de");
    private HealthConnectManager manager;
    private TextView result;
    private Button read, save, pick;
    private LocalDate date = LocalDate.now().minusDays(1);
    private Day day;
    private String previewJson;
    private boolean requesting, picking;

    private String t(String en, String german) { return de ? german : en; }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView scroll = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);
        scroll.addView(box);
        setContentView(scroll);
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                | android.view.WindowInsets.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        TextView privacy = new TextView(this);
        privacy.setText(t("Read selected Health Connect data for one finished day, using this phone’s time zone. "
            + "No network or health writes. Saving creates a readable file. Choose private local storage, not a cloud provider. "
            + "Import in Fuel settings, then delete the file. Revoke access in Health Connect.",
            "Ausgewählte Health-Connect-Daten eines abgeschlossenen Tages in der Zeitzone des Telefons lesen. "
            + "Kein Netzwerk, keine Änderungen an Health Connect. Die Datei ist unverschlüsselt. "
            + "Privat und lokal speichern, nicht in der Cloud. In Fuel unter Einstellungen importieren, dann Datei löschen. Zugriff in Health Connect widerrufen."));
        box.addView(privacy);
        if (Intent.ACTION_VIEW_PERMISSION_USAGE.equals(getIntent().getAction())) return;
        manager = getSystemService(HealthConnectManager.class);
        pick = new Button(this);
        pick.setText(date.toString());
        pick.setOnClickListener(v -> {
            DatePickerDialog dialog = new DatePickerDialog(this, (p, y, m, d) -> {
                date = LocalDate.of(y, m + 1, d);
                pick.setText(date.toString());
                reset();
            }, date.getYear(), date.getMonthValue() - 1, date.getDayOfMonth());
            dialog.getDatePicker().setMaxDate(dateMillis(1));
            dialog.getDatePicker().setMinDate(dateMillis(28));
            dialog.show();
        });
        box.addView(pick);
        field(box, READ_WEIGHT, t("Latest weight", "Letztes Gewicht"));
        field(box, READ_STEPS, t("Total steps", "Schritte gesamt"));
        field(box, READ_SLEEP, t("Longest session · asleep stages only, by wake date",
            "Längste Sitzung · nur Schlafphasen, nach Aufwachdatum"));
        read = new Button(this);
        read.setText(t("Read selection", "Auswahl lesen"));
        read.setOnClickListener(v -> begin());
        box.addView(read);
        result = new TextView(this);
        result.setAccessibilityLiveRegion(1);
        box.addView(result);
        save = new Button(this);
        save.setText(t("Save local JSON", "JSON lokal speichern"));
        save.setOnClickListener(v -> {
            if (picking || previewJson == null || !checkAccess()) return;
            picking = true;
            busy(true);
            try {
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                    .putExtra(Intent.EXTRA_LOCAL_ONLY, true).putExtra(Intent.EXTRA_TITLE, "fuel-day.json"), 2);
            } catch (RuntimeException e) { fail(); }
        });
        box.addView(save);
        reset();
    }

    private long dateMillis(int ago) {
        return LocalDate.now().minusDays(ago).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
    }

    private void field(LinearLayout box, String permission, String name) {
        CheckBox choice = new CheckBox(this);
        choice.setText(name);
        choice.setOnCheckedChangeListener((v, checked) -> reset());
        box.addView(choice);
        fields.put(permission, choice);
    }

    private void busy(boolean running) {
        for (CheckBox field : fields.values()) field.setEnabled(!running);
        read.setEnabled(!running);
        pick.setEnabled(!running);
        save.setEnabled(false);
    }

    private void reset() {
        requesting = false;
        day = null;
        previewJson = null;
        picking = false;
        busy(false);
        result.setText("");
    }

    private void fail() {
        reset();
        result.setText(t("Not completed. Check permissions, Health Connect and storage.",
            "Nicht abgeschlossen. Berechtigungen, Health Connect und Speicher prüfen."));
    }

    private Set<String> selection() {
        Set<String> checked = new LinkedHashSet<>();
        for (String key : fields.keySet()) if (fields.get(key).isChecked()) checked.add(key);
        return checked;
    }

    private boolean checkAccess() {
        if (isDestroyed() || isFinishing() || day == null) return false;
        if (day.authorized(Clock.systemDefaultZone(), date, selection(),
                key -> checkSelfPermission(key) == PackageManager.PERMISSION_GRANTED)) return true;
        reset();
        result.setText(t("Access, date or time zone changed. Check your selection and read again.",
            "Zugriff, Datum oder Zeitzone geändert. Auswahl prüfen und erneut lesen."));
        return false;
    }

    @Override protected void onResume() {
        super.onResume();
        if (day != null && !requesting) checkAccess();
    }

    private void begin() {
        reset();
        Clock clock = Clock.systemDefaultZone();
        day = new Day(date, clock.getZone(), selection());
        if (manager == null || !day.eligible(clock)) { fail(); return; }
        List<String> missing = new ArrayList<>();
        for (String key : day.selection)
            if (checkSelfPermission(key) != PackageManager.PERMISSION_GRANTED) missing.add(key);
        busy(true);
        try {
            requesting = !missing.isEmpty();
            if (requesting) requestPermissions(missing.toArray(new String[0]), 1);
            else weights();
        } catch (RuntimeException e) { fail(); }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] grants) {
        if (code != 1 || !requesting) return;
        requesting = false;
        if (!checkAccess()) return;
        try { weights(); } catch (RuntimeException e) { fail(); }
    }

    private <T> OutcomeReceiver<T, HealthConnectException> handle(Consumer<T> action) {
        Day requested = day;
        return new OutcomeReceiver<T, HealthConnectException>() {
            public void onError(HealthConnectException e) {
                if (requested == day && !isDestroyed() && !isFinishing()) fail();
            }
            public void onResult(T value) {
                if (requested != day || !checkAccess()) return;
                try { action.accept(value); } catch (RuntimeException e) { fail(); }
            }
        };
    }

    private TimeRangeFilter range(Instant from) {
        return new TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(day.end).build();
    }

    private void weights() {
        if (!day.selection.contains(READ_WEIGHT)) { steps(); return; }
        manager.readRecords(new ReadRecordsRequestUsingFilters.Builder<>(WeightRecord.class)
            .setTimeRangeFilter(range(day.start)).setPageSize(1000).build(), getMainExecutor(), handle(page -> {
                if (page.getNextPageToken() != -1) { fail(); return; }
                for (WeightRecord r : page.getRecords()) day.weigh(r.getTime(), r.getWeight().getInGrams() / 1000);
                steps();
            }));
    }

    private void steps() {
        if (!day.selection.contains(READ_STEPS)) { sleep(); return; }
        manager.aggregate(new AggregateRecordsRequest.Builder<Long>(range(day.start))
            .addAggregationType(StepsRecord.STEPS_COUNT_TOTAL).build(), getMainExecutor(), handle(answer -> {
                day.steps = answer.get(StepsRecord.STEPS_COUNT_TOTAL);
                sleep();
            }));
    }

    private void sleep() {
        if (!day.selection.contains(READ_SLEEP)) { preview(); return; }
        manager.readRecords(new ReadRecordsRequestUsingFilters.Builder<>(SleepSessionRecord.class)
            .setTimeRangeFilter(range(day.start.minus(Duration.ofDays(1)))).setPageSize(1000).build(),
            getMainExecutor(), handle(page -> {
                if (page.getNextPageToken() != -1) { fail(); return; }
                for (SleepSessionRecord session : page.getRecords()) {
                    Duration asleep = Duration.ZERO;
                    for (SleepSessionRecord.Stage stage : session.getStages()) {
                        int type = stage.getType();
                        if (type == STAGE_TYPE_SLEEPING || type == STAGE_TYPE_SLEEPING_LIGHT
                            || type == STAGE_TYPE_SLEEPING_DEEP || type == STAGE_TYPE_SLEEPING_REM)
                            asleep = asleep.plus(Duration.between(stage.getStartTime(), stage.getEndTime()));
                    }
                    day.night(session.getEndTime(), asleep);
                }
                preview();
            }));
    }

    private void preview() {
        if (!checkAccess()) return;
        busy(false);
        previewJson = day.json();
        if (previewJson == null) {
            result.setText(t("No usable measurements selected.", "Keine nutzbaren Messwerte ausgewählt."));
            return;
        }
        result.setText(day.date + " · " + day.zone
            + (day.weight == null ? "" : "\n" + day.weight + " kg")
            + (day.steps == null ? "" : "\n" + day.steps + t(" steps", " Schritte"))
            + (day.minutes == 0 ? "" : "\n" + day.minutes + t(" min asleep", " min Schlaf")));
        save.setEnabled(true);
    }

    @Override protected void onActivityResult(int code, int status, Intent data) {
        if (code != 2 || !picking || previewJson == null) return;
        picking = false;
        if (status != RESULT_OK || data == null || data.getData() == null
                || !"content".equals(data.getData().getScheme())) { reset(); return; }
        try {
            if (!day.export(previewJson, this::checkAccess,
                    () -> getContentResolver().openOutputStream(data.getData(), "wt"))) return;
        } catch (IOException | RuntimeException e) { fail(); return; }
        reset();
        result.setText(t("Saved. Review in Fuel → Settings → Health Connect.",
            "Gespeichert. In Fuel → Einstellungen → Health Connect prüfen."));
    }
}
