package org.fueltracker.bridge;

import java.time.*;

// One device-local calendar date. No identifiers, raw samples or health notes in the file.
final class Day {
    final LocalDate date;
    final Instant start, end;
    Long steps;
    private Instant latest;
    Double weight;
    long minutes;

    Day(LocalDate date, ZoneId zone) {
        this.date = date;
        start = date.atStartOfDay(zone).toInstant();
        end = date.plusDays(1).atStartOfDay(zone).toInstant();
    }

    boolean contains(Instant time) {
        return !time.isBefore(start) && time.isBefore(end);
    }

    void weigh(Instant time, double kg) {
        if (!contains(time) || !(kg > 0 && kg <= 1000)) return;
        if (latest == null || time.isAfter(latest)) {
            latest = time;
            weight = kg;
        } else if (latest.equals(time) && (weight == null || kg != weight)) {
            weight = null; // Conflicting latest samples: don't choose by provider order.
        }
    }

    void night(Instant wake, Duration asleep) {
        if (contains(wake) && asleep.compareTo(Duration.ofDays(1)) <= 0)
            minutes = Math.max(minutes, asleep.toMinutes());
    }

    String json() {
        if (steps != null && (steps < 0 || steps > 1000000)) throw new IllegalArgumentException();
        if (steps == null && weight == null && minutes == 0) return null;
        return "{\"format\":\"fuel.day.1\",\"date\":\"" + date + "\""
            + (weight == null ? "" : ",\"weight\":" + weight)
            + (steps == null ? "" : ",\"steps\":" + steps)
            + (minutes == 0 ? "" : ",\"minutes\":" + minutes) + "}";
    }
}
