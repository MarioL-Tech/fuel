package org.fueltracker.bridge;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.*;
import java.util.*;
import static android.health.connect.datatypes.SleepSessionRecord.StageType.*;
import static android.health.connect.HealthPermissions.*;

public final class DayTest {
    private static void stageChecks(ZoneId zone) {
        Day day = new Day(LocalDate.parse("2026-03-29"), zone, Collections.singleton(READ_SLEEP));
        Instant start = day.start.minusSeconds(3600);
        Instant wake = day.start.plusSeconds(3600);
        new SleepStages(start, wake).record(day);
        assert day.json() == null;
        int[] excluded = {STAGE_TYPE_AWAKE, STAGE_TYPE_AWAKE_IN_BED, STAGE_TYPE_AWAKE_OUT_OF_BED,
                          STAGE_TYPE_UNKNOWN, 99};
        for (int type : excluded) {
            SleepStages session = new SleepStages(start, wake);
            session.add(start, wake, type);
            session.record(day);
            assert day.json() == null;
        }
        // A bad final stage must invalidate the entire session, not just its tail.
        for (int[] bounds : new int[][] {{-1, 0}, {0, 3600}, {3500, 3700}, {3600, 3600},
                                        {3700, 3600}, {3600, 7201}}) {
            SleepStages session = new SleepStages(start, wake);
            session.add(start, day.start, STAGE_TYPE_SLEEPING);
            session.add(start.plusSeconds(bounds[0]), start.plusSeconds(bounds[1]), STAGE_TYPE_SLEEPING_REM);
            session.record(day);
            assert day.json() == null;
        }
        SleepStages conflict = new SleepStages(start, wake);
        conflict.add(start, wake, STAGE_TYPE_SLEEPING);
        conflict.add(day.start, wake, STAGE_TYPE_AWAKE);
        conflict.record(day);
        assert day.json() == null;
        SleepStages mixed = new SleepStages(start, wake);
        // Deliberately unordered. Two 30-second stages count as one minute.
        mixed.add(day.start, wake, STAGE_TYPE_SLEEPING_REM);
        mixed.add(start.plusSeconds(30), start.plusSeconds(60), STAGE_TYPE_SLEEPING_LIGHT);
        mixed.add(start, start.plusSeconds(30), STAGE_TYPE_SLEEPING);
        mixed.add(start.plusSeconds(60), start.plusSeconds(120), STAGE_TYPE_AWAKE);
        mixed.add(start.plusSeconds(120), start.plusSeconds(720), STAGE_TYPE_SLEEPING_DEEP);
        mixed.record(day);
        mixed.record(day); // Another provider with identical staging must not double the total.
        assert day.json().endsWith("\"minutes\":71}");
        SleepStages boundary = new SleepStages(day.start, day.end);
        boundary.add(day.start, day.end, STAGE_TYPE_SLEEPING);
        boundary.record(day);
        assert day.json().endsWith("\"minutes\":71}");
        assert day.preview(false).contains("Usable sleep records: 2\nOnly the longest sleep duration counts.");
        assert day.preview(false).contains("Skipped (under one minute of staged sleep): 6");
        assert day.preview(false).contains("Skipped (invalid times or duration): 7");
        assert day.preview(true).contains("Nutzbare Schlafeinträge: 2\nNur die längste Schlafdauer zählt.");
        assert day.preview(true).contains("Übersprungen (weniger als 1 Min. erfasster Schlaf): 6");
        assert day.preview(true).contains("Übersprungen (ungültige Zeiten oder Dauer): 7");
        for (String date : new String[] {"2026-03-29", "2026-10-25"}) {
            Day dst = new Day(LocalDate.parse(date), zone, Collections.singleton(READ_SLEEP));
            Instant bedtime = dst.date.minusDays(1).atTime(23, 0).atZone(zone).toInstant();
            Instant morning = dst.date.atTime(7, 0).atZone(zone).toInstant();
            SleepStages overnight = new SleepStages(bedtime, morning);
            overnight.add(bedtime, morning, STAGE_TYPE_SLEEPING);
            overnight.record(dst);
            assert dst.json().endsWith("\"minutes\":" + (dst.date.getMonthValue() == 3 ? 420 : 540) + "}");
        }
    }

    private static void sleepReviewChecks(ZoneId zone) {
        Day day = new Day(LocalDate.parse("2026-10-25"), zone, Set.of(READ_SLEEP, READ_STEPS));
        day.countSteps(0L);
        assert day.preview(false).endsWith("Usable sleep records: 0");
        Instant wake = day.start.plusSeconds(60);
        new SleepStages(wake, wake).record(day);
        new SleepStages(wake, day.start.minusNanos(1)).record(day);
        new SleepStages(day.end, day.end).record(day);
        SleepStages brief = new SleepStages(day.start, wake);
        brief.add(day.start, wake.minusNanos(1), STAGE_TYPE_SLEEPING_LIGHT);
        brief.record(day);
        day.night(wake, Duration.ofDays(1).plusNanos(1));
        assert day.preview(false).contains("Skipped (invalid times or duration): 2");
        assert day.preview(false).contains("Skipped (under one minute of staged sleep): 1");
        assert day.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"2026-10-25\",\"steps\":0}");
        day.night(wake, Duration.ofMinutes(60));
        assert day.preview(false).contains("Usable sleep records: 1");
        assert !day.preview(false).contains("Only the longest");
        day.night(wake, Duration.ofDays(1));
        day.night(wake, Duration.ofMinutes(45));
        assert day.preview(false).contains("Usable sleep records: 3\nOnly the longest");
        assert day.json().endsWith("\"steps\":0,\"minutes\":1440}");
    }

    private static void sleepEndChecks() {
        LocalDate date = LocalDate.parse("2026-10-25");
        ZoneId zone = ZoneId.of("Europe/Vienna");
        // The same local clock reading occurs twice, at different instants.
        Instant first = Instant.parse("2026-10-25T00:15:00Z");
        Instant second = first.plusSeconds(3600);
        String en = "\nSession end: ", de = "\nEnde des Schlafeintrags: ";
        for (boolean reverse : new boolean[]{false, true}) {
            Day day = new Day(date, zone, Set.of(READ_SLEEP));
            day.night(first, null);
            day.night(second, Duration.ofSeconds(59));
            day.night(day.start.minusNanos(1), Duration.ofHours(9));
            assert !day.preview(false).contains(en) && !day.preview(true).contains(de);
            Instant a = reverse ? second : first, b = reverse ? first : second;
            Duration longest = Duration.ofMinutes(421);
            // Staging ends before the session. A second record can agree on
            // the same instant without sharing an Instant object.
            Instant start = a.minus(Duration.ofHours(8));
            SleepStages session = new SleepStages(start, a);
            session.add(start, start.plus(longest), STAGE_TYPE_SLEEPING);
            session.record(day);
            day.night(Instant.ofEpochMilli(a.toEpochMilli()), longest.plusSeconds(59));
            day.night(b, longest.minusSeconds(1));
            String stamp = "2026-10-25T02:15" + (reverse ? "+01:00" : "+02:00");
            assert day.preview(false).contains("Sleep: 421 min" + en + stamp + "\n");
            assert day.preview(true).contains("Schlaf: 421 min" + de + stamp + "\n");
            day.night(b, longest.plusSeconds(1));
            day.night(a, longest);
            assert day.preview(false).contains(en + "different end times for the same number of minutes");
            assert day.preview(true).contains(de + "unterschiedliche Endzeiten bei gleicher Minutenzahl");
            assert !day.preview(false).contains("T02:15") && !day.preview(true).contains("T02:15");
            assert day.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"2026-10-25\",\"minutes\":421}");
            day.night(second.plusMillis(123), Duration.ofMinutes(422));
            day.night(first, Duration.ofMinutes(421));
            day.night(first, Duration.ofDays(1).plusNanos(1));
            assert day.preview(false).contains(en + "2026-10-25T02:15:00.123+01:00\n");
            assert day.preview(true).contains(de + "2026-10-25T02:15:00.123+01:00\n");
            for (Day.Save outcome : Day.Save.values())
                for (boolean german : new boolean[]{false, true})
                    assert !day.saveMessage(outcome, german).contains("T02:15");
        }
    }

    private static void windowChecks() {
        String[][] cases = {
            {"Europe/Vienna", "2026-03-29T00:00+01:00", "2026-03-30T00:00+02:00"},
            {"Europe/Vienna", "2026-10-25T00:00+02:00", "2026-10-26T00:00+01:00"},
            {"Australia/Lord_Howe", "2026-10-04T00:00+10:30", "2026-10-05T00:00+11:00"},
            {"America/Sao_Paulo", "2018-11-04T01:00-02:00", "2018-11-05T00:00-02:00"},
            {"UTC", "2026-12-31T00:00Z", "2027-01-01T00:00Z"}
        };
        for (String[] row : cases) {
            LocalDate date = LocalDate.parse(row[1].substring(0, 10));
            Day day = new Day(date, ZoneId.of(row[0]), Set.of(READ_WEIGHT, READ_SLEEP));
            day.weigh(day.start, 71);
            day.weigh(day.end, 72);
            day.night(day.start, Duration.ofMinutes(421));
            day.night(day.end, Duration.ofMinutes(480));
            assert day.preview(false).contains("\nSession end: " + row[1] + "\n");
            assert day.preview(true).contains("\nEnde des Schlafeintrags: " + row[1] + "\n");
            assert day.preview(false).contains("\nDay starts: " + row[1] + "\nUntil (exclusive): " + row[2] + "\n");
            assert day.preview(true).contains("\nTagesbeginn: " + row[1] + "\nBis (exklusiv): " + row[2] + "\n");
            for (boolean de : new boolean[]{false, true}) {
                String window = date + " · " + row[0] + (de ? "\nTagesbeginn: " : "\nDay starts: ")
                    + row[1] + (de ? "\nBis (exklusiv): " : "\nUntil (exclusive): ") + row[2];
                assert day.saveMessage(Day.Save.SAVED, de).equals(Day.Save.SAVED.message(de) + "\n" + window
                    + (de ? "\nMit dem Tagebuchtag vergleichen. Die Datei enthält keine Zeitzone."
                          : "\nCompare with the diary day. The file has no time zone."));
                for (Day.Save failure : new Day.Save[]{Day.Save.BLOCKED, Day.Save.UNCERTAIN})
                    assert day.saveMessage(failure, de).equals(failure.message(de));
            }
            assert day.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"" + date
                + "\",\"weight\":71.0,\"minutes\":421}");
        }
    }

    private static void weightTimeChecks() {
        // The second 02:15 is later than the first 02:45.
        Day day = new Day(LocalDate.parse("2026-10-25"), ZoneId.of("Europe/Vienna"),
            Set.of(READ_WEIGHT, READ_STEPS));
        String en = "\nLatest weight record: ", de = "\nLetzter Gewichtseintrag: ";
        day.countSteps(0L);
        day.weigh(day.start.minusMillis(1), 69);
        day.weigh(day.end, 70);
        assert !day.preview(false).contains(en) && !day.preview(true).contains(de);
        Instant first = Instant.parse("2026-10-25T00:45:00Z");
        Instant second = Instant.parse("2026-10-25T01:15:12.345Z");
        String stamp = "2026-10-25T02:15:12.345+01:00";
        day.weigh(first, 71);
        assert day.preview(false).contains(en + "2026-10-25T02:45+02:00\n");
        day.weigh(second, 72);
        day.weigh(first, 71);
        assert day.preview(false).contains("Weight: 72.0 kg" + en + stamp + "\n");
        assert day.preview(true).contains("Gewicht: 72.0 kg" + de + stamp + "\n");
        assert !day.preview(false).contains("02:45");
        assert day.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"2026-10-25\",\"weight\":72.0,\"steps\":0}");
        for (boolean german : new boolean[]{false, true}) {
            for (Day.Save outcome : Day.Save.values())
                assert !day.saveMessage(outcome, german).contains(stamp);
        }
        day.weigh(second, 73);
        assert day.preview(false).contains("conflicting latest readings – not exported" + en + stamp);
        assert day.preview(true).contains("widersprüchliche letzte Messungen – nicht gespeichert" + de + stamp);
        day.weigh(second.plusMillis(1), 0);
        assert day.preview(false).contains("invalid latest reading – not exported" + en + "2026-10-25T02:15:12.346+01:00");
        assert day.preview(true).contains("ungültige letzte Messung – nicht gespeichert" + de + "2026-10-25T02:15:12.346+01:00");
        assert day.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"2026-10-25\",\"steps\":0}");
    }

    private static void previewChecks(ZoneId zone) throws IOException {
        LocalDate date = LocalDate.parse("2026-03-29");
        String[] permissions = {READ_WEIGHT, READ_STEPS, READ_SLEEP};
        for (int mask = 0; mask < 8; mask++) {
            Set<String> selected = new HashSet<>();
            for (int i = 0; i < permissions.length; i++)
                if ((mask & (1 << i)) != 0) selected.add(permissions[i]);
            Day day = new Day(date, zone, selected);
            assert day.json() == null;
            String empty = day.preview(false);
            assert empty.contains("Weight: no value") == ((mask & 1) != 0);
            assert empty.contains("Steps: no value") == ((mask & 2) != 0);
            assert empty.contains("Sleep: no usable staged minutes") == ((mask & 4) != 0);
            // Inject all three even when the activity would only query a subset.
            day.weigh(day.start, 72.5);
            day.countSteps(0L);
            day.night(day.start, Duration.ofMinutes(398));
            String en = day.preview(false), de = day.preview(true);
            assert en.contains("wake time") == ((mask & 4) != 0);
            assert de.contains("Aufwachen") == ((mask & 4) != 0);
            assert en.contains("Usable sleep records: 1") == ((mask & 4) != 0);
            assert de.contains("Nutzbare Schlafeinträge: 1") == ((mask & 4) != 0);
            assert !en.contains("Skipped") && !de.contains("Übersprungen");
            assert en.contains("Weight: 72.5 kg") == ((mask & 1) != 0);
            assert de.contains("Gewicht: 72.5 kg") == ((mask & 1) != 0);
            assert en.contains("Latest weight record: ") == ((mask & 1) != 0);
            assert de.contains("Letzter Gewichtseintrag: ") == ((mask & 1) != 0);
            assert en.contains("Steps: 0") == ((mask & 2) != 0);
            assert de.contains("Schritte: 0") == ((mask & 2) != 0);
            assert en.contains("Sleep: 398 min") == ((mask & 4) != 0);
            assert de.contains("Schlaf: 398 min") == ((mask & 4) != 0);
            assert en.contains("Session end: ") == ((mask & 4) != 0);
            assert de.contains("Ende des Schlafeintrags: ") == ((mask & 4) != 0);
            if (mask == 0) { assert day.json() == null; continue; }
            String expected = "{\"format\":\"fuel.day.1\",\"date\":\"2026-03-29\""
                + ((mask & 1) != 0 ? ",\"weight\":72.5" : "")
                + ((mask & 2) != 0 ? ",\"steps\":0" : "")
                + ((mask & 4) != 0 ? ",\"minutes\":398" : "") + "}";
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            assert day.save(expected, () -> true, () -> bytes) == Day.Save.SAVED;
            assert bytes.toString("UTF-8").equals(expected);
        }
        Day partial = new Day(date, zone, Set.of(permissions));
        partial.weigh(partial.start, 71);
        partial.weigh(partial.start, 72);
        partial.countSteps(0L);
        assert partial.preview(false).contains("conflicting latest readings");
        assert partial.preview(true).contains("widersprüchliche letzte Messungen");
        assert partial.preview(true).contains("keine nutzbaren Schlafminuten");
        assert partial.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"2026-03-29\",\"steps\":0}");
        partial.weigh(partial.start.plusSeconds(1), 73);
        assert partial.preview(false).contains("Weight: 73.0 kg");
        assert !partial.preview(false).contains("conflicting");
    }

    private static void invalidSamples(ZoneId zone) throws IOException {
        LocalDate date = LocalDate.parse("2026-03-29");
        for (double bad : new double[]{0, -1, 1000.1, Double.NaN, Double.POSITIVE_INFINITY}) {
            for (boolean invalidFirst : new boolean[]{true, false}) {
                Day day = new Day(date, zone, Set.of(READ_WEIGHT, READ_STEPS, READ_SLEEP));
                Instant newest = day.start.plusSeconds(60);
                day.weigh(day.start, 70);
                if (!invalidFirst) day.weigh(newest, 71);
                day.weigh(newest, bad);
                assert day.json() == null;
                day.weigh(day.start.plusSeconds(1), 73);
                if (invalidFirst) day.weigh(newest, 71);
                day.countSteps(0L);
                assert day.preview(false).contains("invalid latest reading");
                assert day.preview(true).contains("ungültige letzte Messung");
                assert day.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"2026-03-29\",\"steps\":0}");
                day.countSteps(-1L);
                assert day.json() == null;
                day.night(newest, Duration.ofMinutes(398));
                day.countSteps(1000001L);
                assert day.preview(false).contains("invalid step count");
                assert day.preview(true).contains("ungültige Schrittzahl");
                String expected = "{\"format\":\"fuel.day.1\",\"date\":\"2026-03-29\",\"minutes\":398}";
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                assert day.save(expected, () -> true, () -> bytes) == Day.Save.SAVED;
                assert bytes.toString("UTF-8").equals(expected);
                day.weigh(newest.plusSeconds(1), 1000);
                day.weigh(day.end, bad);
                day.countSteps(1000000L);
                assert day.json().contains("\"weight\":1000.0,\"steps\":1000000");
                assert !day.preview(false).contains("invalid");
            }
        }
    }

    private static void storageFailures(ZoneId zone) throws IOException {
        Day day = new Day(LocalDate.parse("2026-03-29"), zone, Set.of(READ_STEPS));
        day.countSteps(0L);
        String preview = day.json();
        assert day.save(preview, () -> true, () -> null) == Day.Save.UNCERTAIN;
        assert day.save(preview, () -> true, () -> { throw new SecurityException(); }) == Day.Save.UNCERTAIN;
        for (int accepted : new int[]{0, 7, preview.length()}) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            class Provider extends java.io.OutputStream {
                int closes;
                public void write(int b) throws IOException {
                    if (bytes.size() == accepted) throw new IOException();
                    bytes.write(b);
                }
                public void close() throws IOException {
                    closes++;
                    if (accepted == preview.length()) throw new IOException();
                }
            }
            Provider provider = new Provider();
            assert day.save(preview, () -> true, () -> provider) == Day.Save.UNCERTAIN;
            assert provider.closes == 1;
            assert bytes.toString("UTF-8").equals(preview.substring(0, accepted));
        }
        assert Day.Save.UNCERTAIN.message(false).contains("Do not import");
        assert Day.Save.UNCERTAIN.message(true).contains("Nicht importieren");
        assert Day.Save.BLOCKED.message(false).contains("empty file");
        assert Day.Save.BLOCKED.message(true).contains("leere Datei");
    }

    public static void main(String[] args) throws IOException {
        ZoneId zone = ZoneId.of("Europe/Vienna");
        storageFailures(zone);
        invalidSamples(zone);
        stageChecks(zone);
        sleepReviewChecks(zone);
        sleepEndChecks();
        windowChecks();
        weightTimeChecks();
        previewChecks(zone);
        Set<String> fields = new HashSet<>(Arrays.asList(READ_WEIGHT, READ_STEPS, READ_SLEEP));
        Day day = new Day(LocalDate.parse("2026-03-29"), zone, fields);
        assert Duration.between(day.start, day.end).toHours() == 23;
        Day autumn = new Day(LocalDate.parse("2026-10-25"), zone, fields);
        assert Duration.between(autumn.start, autumn.end).toHours() == 25;
        Clock next = Clock.fixed(day.end, zone);
        assert day.authorized(next, day.date, fields, key -> true);
        assert !day.authorized(next, day.date, fields, key -> !key.equals(READ_STEPS));
        assert !day.authorized(next, day.date.minusDays(1), fields, key -> true);
        assert !day.authorized(next.withZone(ZoneId.of("Europe/Paris")), day.date, fields, key -> true);
        assert !day.eligible(Clock.fixed(day.end.minusMillis(1), zone));
        assert day.eligible(Clock.fixed(day.date.plusDays(28).atStartOfDay(zone).toInstant(), zone));
        assert !day.eligible(Clock.fixed(day.date.plusDays(29).atStartOfDay(zone).toInstant(), zone));
        assert !new Day(day.date, zone, Collections.emptySet()).eligible(next);
        fields.remove(READ_SLEEP);
        assert day.selection.contains(READ_SLEEP);
        assert !day.authorized(next, day.date, fields, key -> true);
        assert !day.authorized(next, day.date, fields, fields::contains);
        assert day.json() == null;
        day.night(day.end, Duration.ofHours(8));
        day.weigh(day.start.minusSeconds(1), 63);
        day.weigh(day.end, 69);
        assert day.json() == null;
        day.weigh(day.start, 68);
        day.weigh(day.start, 69);
        assert day.json() == null;
        day.weigh(day.start.plusSeconds(50), 71.5);
        day.weigh(day.start.plusSeconds(10), 66);
        Instant bedtime = day.start.minusSeconds(3600);
        SleepStages staged = new SleepStages(bedtime, day.start.plusSeconds(25000));
        staged.add(bedtime, bedtime.plusSeconds(25260), STAGE_TYPE_SLEEPING_LIGHT);
        staged.record(day);
        assert day.json().endsWith("\"minutes\":421}");
        day.night(day.start.plusSeconds(36000), Duration.ofMinutes(42));
        day.countSteps(0L);
        assert day.json().contains("\"steps\":0");
        day.countSteps(7354L);
        assert day.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"2026-03-29\",\"weight\":71.5,\"steps\":7354,\"minutes\":421}");
        String preview = day.json();
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        fields.add(READ_SLEEP);
        assert day.save(preview, () -> day.authorized(next, day.date, fields, fields::contains), () -> output) == Day.Save.SAVED;
        assert output.toString("UTF-8").equals(preview);
        output.reset();
        // Revocation while the picker was open must not open the destination.
        assert day.save(preview, () -> day.authorized(next, day.date, fields, k -> !k.equals(READ_STEPS)),
            () -> { throw new AssertionError("Opened after revocation"); }) == Day.Save.BLOCKED;
        // A permission can also disappear during the provider call.
        Set<String> granted = new HashSet<>(fields);
        assert day.save(preview, () -> day.authorized(next, day.date, fields, granted::contains),
            () -> { granted.remove(READ_SLEEP); return output; }) == Day.Save.BLOCKED;
        assert output.size() == 0;
        assert day.save(preview, () -> day.authorized(next.withZone(ZoneOffset.UTC), day.date, fields, k -> true),
            () -> { throw new AssertionError("Opened after time zone change"); }) == Day.Save.BLOCKED;
        day.countSteps(10L);
        assert day.save(preview, () -> true, () -> output) == Day.Save.UNCERTAIN;
        assert output.size() == 0;
        day.countSteps(7354L);
        System.out.println(day.json());
    }
}
