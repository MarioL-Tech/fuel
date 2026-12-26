package org.fueltracker.bridge;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.*;
import java.util.*;

public final class DayTest {
    public static void main(String[] args) throws IOException {
        ZoneId zone = ZoneId.of("Europe/Vienna");
        Set<String> fields = new HashSet<>(Arrays.asList("weight", "steps", "sleep"));
        Day day = new Day(LocalDate.parse("2026-03-29"), zone, fields);
        assert Duration.between(day.start, day.end).toHours() == 23;
        Day autumn = new Day(LocalDate.parse("2026-10-25"), zone, fields);
        assert Duration.between(autumn.start, autumn.end).toHours() == 25;
        Clock next = Clock.fixed(day.end, zone);
        assert day.authorized(next, day.date, fields, key -> true);
        assert !day.authorized(next, day.date, fields, key -> !key.equals("steps"));
        assert !day.authorized(next, day.date.minusDays(1), fields, key -> true);
        assert !day.authorized(next.withZone(ZoneId.of("Europe/Paris")), day.date, fields, key -> true);
        assert !day.eligible(Clock.fixed(day.end.minusMillis(1), zone));
        assert day.eligible(Clock.fixed(day.date.plusDays(28).atStartOfDay(zone).toInstant(), zone));
        assert !day.eligible(Clock.fixed(day.date.plusDays(29).atStartOfDay(zone).toInstant(), zone));
        assert !new Day(day.date, zone, Collections.emptySet()).eligible(next);
        fields.remove("sleep");
        assert day.selection.contains("sleep");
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
        day.night(day.start.plusSeconds(25000), Duration.ofMinutes(421));
        day.night(day.start.plusSeconds(36000), Duration.ofMinutes(42));
        day.night(day.start.plusSeconds(38000), Duration.ofMinutes(421));
        day.steps = 0L;
        assert day.json().contains("\"steps\":0");
        day.steps = 7354L;
        assert day.json().equals("{\"format\":\"fuel.day.1\",\"date\":\"2026-03-29\",\"weight\":71.5,\"steps\":7354,\"minutes\":421}");
        String preview = day.json();
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        fields.add("sleep");
        assert day.export(preview, () -> day.authorized(next, day.date, fields, fields::contains), () -> output);
        assert output.toString("UTF-8").equals(preview);
        output.reset();
        // Revocation while the picker was open must not open the destination.
        assert !day.export(preview, () -> day.authorized(next, day.date, fields, k -> !k.equals("steps")),
            () -> { throw new AssertionError("Opened after revocation"); });
        // A permission can also disappear during the provider call.
        Set<String> granted = new HashSet<>(fields);
        assert !day.export(preview, () -> day.authorized(next, day.date, fields, granted::contains),
            () -> { granted.remove("sleep"); return output; });
        assert output.size() == 0;
        assert !day.export(preview, () -> day.authorized(next.withZone(ZoneOffset.UTC), day.date, fields, k -> true),
            () -> { throw new AssertionError("Opened after time zone change"); });
        day.steps = 10L;
        try {
            day.export(preview, () -> true, () -> output);
            throw new AssertionError("Stale preview accepted");
        } catch (IOException expected) {
            assert output.size() == 0;
        }
        day.steps = 7354L;
        System.out.println(day.json());
    }
}
