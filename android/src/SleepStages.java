package org.fueltracker.bridge;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

import static android.health.connect.datatypes.SleepSessionRecord.StageType.*;

// The Android constants are inlined at compile time. The same calculation runs
// in the app and JVM fixtures, without an Android runtime or provider access.
final class SleepStages {
    private static final class Interval {
        final Instant start, end;
        final int type;

        Interval(Instant start, Instant end, int type) {
            this.start = start;
            this.end = end;
            this.type = type;
        }
    }

    private final Instant start, wake;
    private final List<Interval> intervals = new ArrayList<>();

    SleepStages(Instant start, Instant wake) {
        this.start = start;
        this.wake = wake;
    }

    void add(Instant from, Instant to, int type) {
        intervals.add(new Interval(from, to, type));
    }

    void record(Day day) {
        if (day.contains(wake)) day.night(wake, stagedSleep());
    }

    // Null marks an invalid session. Zero is a valid timeline without
    // any recognized sleeping stages, not evidence of a sleepless night.
    private Duration stagedSleep() {
        if (!start.isBefore(wake)) return null;
        intervals.sort(Comparator.comparing(stage -> stage.start));
        Instant previous = start;
        Duration asleep = Duration.ZERO;
        for (Interval stage : intervals) {
            // Validate even excluded stages: an awake interval overlapping a
            // sleeping one is ambiguous. Never count a partial invalid session.
            if (stage.start.isBefore(previous) || !stage.start.isBefore(stage.end)
                    || stage.end.isAfter(wake)) return null;
            previous = stage.end;
            switch (stage.type) {
                case STAGE_TYPE_SLEEPING:
                case STAGE_TYPE_SLEEPING_LIGHT:
                case STAGE_TYPE_SLEEPING_DEEP:
                case STAGE_TYPE_SLEEPING_REM:
                    asleep = asleep.plus(Duration.between(stage.start, stage.end));
                    break;
                default:
                    break;
            }
        }
        return asleep;
    }
}
