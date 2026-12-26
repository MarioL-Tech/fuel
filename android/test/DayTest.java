package org.fueltracker.bridge;

import java.time.*;

public final class DayTest {
    public static void main(String[] args) {
        ZoneId zone = ZoneId.of("Europe/Vienna");
        Day day = new Day(LocalDate.parse("2026-03-29"), zone);
        assert Duration.between(day.start, day.end).toHours() == 23;
        Day autumn = new Day(LocalDate.parse("2026-10-25"), zone);
        assert Duration.between(autumn.start, autumn.end).toHours() == 25;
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
        System.out.println(day.json());
    }
}
