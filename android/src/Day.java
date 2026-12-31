package org.fueltracker.bridge;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;
import static android.health.connect.HealthPermissions.*;

// One device-local calendar date. No identifiers, raw samples or health notes in the file.
final class Day {
    final LocalDate date;
    final ZoneId zone;
    final Set<String> selection;
    final Instant start, end;
    private Long steps;
    private Instant latest;
    private Double weight;
    private boolean invalidWeight, invalidSteps;
    private long minutes;
    private Instant sleepEnd; // Null with positive minutes means the longest records disagree.
    private int usableSleep, shortSleep, invalidSleep;

    Day(LocalDate date, ZoneId zone, Set<String> selection) {
        this.date = date;
        this.zone = zone;
        this.selection = Collections.unmodifiableSet(new HashSet<>(selection));
        start = date.atStartOfDay(zone).toInstant();
        end = date.plusDays(1).atStartOfDay(zone).toInstant();
    }

    boolean eligible(Clock clock) {
        LocalDate today = LocalDate.now(clock);
        return zone.equals(clock.getZone()) && start.isBefore(end) && !selection.isEmpty()
            && date.isBefore(today) && !date.isBefore(today.minusDays(28));
    }

    boolean authorized(Clock clock, LocalDate chosen, Set<String> checked, Predicate<String> granted) {
        return eligible(clock) && date.equals(chosen) && selection.equals(checked)
            && selection.stream().allMatch(granted);
    }

    interface Destination {
        OutputStream open() throws IOException;
    }

    enum Save {
        SAVED, BLOCKED, UNCERTAIN;

        String message(boolean de) {
            if (this == SAVED) return de
                ? "Gespeichert. In Fuel → Einstellungen → Health Connect prüfen."
                : "Saved. Review in Fuel → Settings → Health Connect.";
            if (this == BLOCKED) return de
                ? "Keine Messwerte geschrieben. Ziel auf eine leere Datei prüfen. Zugriff, Datum und Zeitzone prüfen und erneut lesen."
                : "No measurements written. Check for an empty file. Check access, date and time zone and read again.";
            return de
                ? "Speichern unbestätigt. Eine unverschlüsselte Datei kann vorhanden sein. Nicht importieren. Ziel prüfen und die Datei vor einem neuen Export löschen."
                : "Save unconfirmed. A plaintext file may exist. Do not import it. Check the destination and delete that file before exporting again.";
        }
    }

    Save save(String reviewed, BooleanSupplier allowed, Destination destination) {
        try {
            return export(reviewed, allowed, destination) ? Save.SAVED : Save.BLOCKED;
        } catch (IOException | RuntimeException e) {
            // Opening, writing or closing can fail even after the provider
            // has created a document or received all of its contents.
            return Save.UNCERTAIN;
        }
    }

    // The provider may block while opening. Check again before releasing bytes.
    private boolean export(String reviewed, BooleanSupplier allowed, Destination destination) throws IOException {
        if (reviewed == null || !reviewed.equals(json())) throw new IOException("Preview changed");
        if (!allowed.getAsBoolean()) return false;
        try (OutputStream out = destination.open()) {
            if (out == null) throw new IOException("Destination unavailable");
            if (!allowed.getAsBoolean()) return false;
            out.write(reviewed.getBytes(StandardCharsets.UTF_8));
            return true;
        }
    }

    boolean contains(Instant time) {
        return !time.isBefore(start) && time.isBefore(end);
    }

    void weigh(Instant time, double kg) {
        if (!selection.contains(READ_WEIGHT) || !contains(time)) return;
        // Choose the latest instant before checking the value. Otherwise a
        // bad sample could make an earlier weight appear to be the latest.
        boolean invalid = !(kg > 0 && kg <= 1000);
        if (latest == null || time.isAfter(latest)) {
            latest = time;
            invalidWeight = invalid;
            weight = invalid ? null : kg;
        } else if (latest.equals(time)) {
            invalidWeight |= invalid;
            if (invalidWeight || weight == null || kg != weight) weight = null;
        }
    }

    void countSteps(Long total) {
        if (!selection.contains(READ_STEPS)) return;
        invalidSteps = total != null && (total < 0 || total > 1000000);
        steps = invalidSteps ? null : total;
    }

    void night(Instant wake, Duration asleep) {
        if (!selection.contains(READ_SLEEP) || !contains(wake)) return;
        if (asleep == null || asleep.isNegative() || asleep.compareTo(Duration.ofDays(1)) > 0) {
            invalidSleep++;
        } else if (asleep.toMinutes() == 0) {
            shortSleep++;
        } else {
            usableSleep++;
            // Compare whole minutes, exactly as exported. Do not break ties
            // using provider order or seconds that the transfer discards.
            long whole = asleep.toMinutes();
            if (whole > minutes) {
                minutes = whole;
                sleepEnd = wake;
            } else if (whole == minutes && !wake.equals(sleepEnd)) {
                sleepEnd = null;
            }
        }
    }

    private String window(boolean de) {
        StringBuilder text = new StringBuilder(date + " · " + zone);
        // Use the frozen query boundaries, not today's offset or a fixed 24 hours.
        text.append(de ? "\nTagesbeginn: " : "\nDay starts: ")
            .append(start.atZone(zone).toOffsetDateTime())
            .append(de ? "\nBis (exklusiv): " : "\nUntil (exclusive): ")
            .append(end.atZone(zone).toOffsetDateTime());
        return text.toString();
    }

    String saveMessage(Save outcome, boolean de) {
        if (outcome != Save.SAVED) return outcome.message(de);
        return outcome.message(de) + "\n" + window(de) + (de
            ? "\nMit dem Tagebuchtag vergleichen. Die Datei enthält keine Zeitzone."
            : "\nCompare with the diary day. The file has no time zone.");
    }

    String preview(boolean de) {
        StringBuilder text = new StringBuilder(window(de));
        if (selection.contains(READ_SLEEP)) text.append(de
            ? "\nFür Schlaf zählt das Aufwachen, nicht der Beginn."
            : "\nSleep counts by wake time, not bedtime.");
        String missing = de ? "kein Wert – nicht gespeichert" : "no value – not exported";
        if (selection.contains(READ_WEIGHT)) {
            text.append(de ? "\nGewicht: " : "\nWeight: ");
            if (weight != null) text.append(weight).append(" kg");
            else if (invalidWeight) text.append(de
                ? "ungültige letzte Messung – nicht gespeichert"
                : "invalid latest reading – not exported");
            else if (latest != null) text.append(de
                ? "widersprüchliche letzte Messungen – nicht gespeichert"
                : "conflicting latest readings – not exported");
            else text.append(missing);
            // Even when weight is omitted, show which instant needs review.
            if (latest != null) text.append(de ? "\nLetzter Gewichtseintrag: " : "\nLatest weight record: ")
                .append(latest.atZone(zone).toOffsetDateTime());
        }
        if (selection.contains(READ_STEPS)) {
            text.append(de ? "\nSchritte: " : "\nSteps: ");
            if (invalidSteps) text.append(de
                ? "ungültige Schrittzahl – nicht gespeichert"
                : "invalid step count – not exported");
            else if (steps == null) text.append(missing);
            else text.append(steps);
        }
        if (selection.contains(READ_SLEEP)) {
            text.append(de ? "\nSchlaf: " : "\nSleep: ");
            if (minutes > 0) {
                text.append(minutes).append(" min");
                text.append(de ? "\nEnde des Schlafeintrags: " : "\nSession end: ");
                if (sleepEnd != null) text.append(sleepEnd.atZone(zone).toOffsetDateTime());
                else text.append(de ? "unterschiedliche Endzeiten bei gleicher Minutenzahl"
                                    : "different end times for the same number of minutes");
            } else text.append(de ? "keine nutzbaren Schlafminuten – nicht gespeichert"
                                  : "no usable staged minutes – not exported");
            text.append(de ? "\nNutzbare Schlafeinträge: " : "\nUsable sleep records: ").append(usableSleep);
            if (usableSleep > 1) text.append(de ? "\nNur die längste Schlafdauer zählt."
                                                : "\nOnly the longest sleep duration counts.");
            if (shortSleep > 0) text.append(de ? "\nÜbersprungen (weniger als 1 Min. erfasster Schlaf): "
                                               : "\nSkipped (under one minute of staged sleep): ").append(shortSleep);
            if (invalidSleep > 0) text.append(de ? "\nÜbersprungen (ungültige Zeiten oder Dauer): "
                                                 : "\nSkipped (invalid times or duration): ").append(invalidSleep);
        }
        return text.toString();
    }

    String json() {
        if (steps == null && weight == null && minutes == 0) return null;
        return "{\"format\":\"fuel.day.1\",\"date\":\"" + date + "\""
            + (weight == null ? "" : ",\"weight\":" + weight)
            + (steps == null ? "" : ",\"steps\":" + steps)
            + (minutes == 0 ? "" : ",\"minutes\":" + minutes) + "}";
    }
}
