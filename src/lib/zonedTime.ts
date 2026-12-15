/**
 * Calendar calculations in a configurable time zone.
 *
 * Without a time zone (default) everything runs in the time zone of the host system, exactly like
 * the plain Date getters/setters did before. With an IANA time zone (e.g. 'Europe/Berlin') the
 * calendar values are taken from Intl, so day boundaries are correct even when the host runs in UTC
 * (typical for Docker containers).
 *
 * Days are always derived from the calendar date, never from a fixed 24 h step, because days with a
 * daylight saving time switch have 23 or 25 hours.
 */

/** Calendar parts of a point in time (month is 1-based). */
export interface ZonedParts {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export class ZonedTime {
    /** The configured IANA time zone, undefined = host time zone */
    readonly timeZone: string | undefined;
    private readonly formatter: Intl.DateTimeFormat | undefined;

    /**
     * @param timeZone IANA time zone; empty/undefined uses the host time zone. Must be valid, see isValidTimeZone.
     */
    constructor(timeZone?: string) {
        this.timeZone = timeZone || undefined;
        this.formatter = this.timeZone
            ? new Intl.DateTimeFormat('en-US', {
                  timeZone: this.timeZone,
                  hourCycle: 'h23',
                  year: 'numeric',
                  month: 'numeric',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: 'numeric',
                  second: 'numeric',
              })
            : undefined;
    }

    /**
     * Checks whether the runtime knows the given IANA time zone.
     *
     * @param timeZone time zone to check
     * @returns true if usable
     */
    static isValidTimeZone(timeZone: string): boolean {
        try {
            new Intl.DateTimeFormat('en-US', { timeZone });
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Calendar parts of the given point in time in the configured time zone.
     *
     * @param time point in time
     * @returns calendar parts
     */
    parts(time: Date | number | string): ZonedParts {
        const date = time instanceof Date ? time : new Date(time);
        if (!this.formatter) {
            return {
                year: date.getFullYear(),
                month: date.getMonth() + 1,
                day: date.getDate(),
                hour: date.getHours(),
                minute: date.getMinutes(),
                second: date.getSeconds(),
            };
        }
        const result: Record<string, number> = {};
        for (const part of this.formatter.formatToParts(date)) {
            if (part.type !== 'literal') {
                result[part.type] = parseInt(part.value, 10);
            }
        }
        return {
            year: result.year,
            month: result.month,
            day: result.day,
            hour: result.hour,
            minute: result.minute,
            second: result.second,
        };
    }

    /**
     * Epoch milliseconds of a local wall clock time. Values may overflow (day 32, hour 24, ...)
     * and are normalized like Date does. In a DST gap the time is shifted forward.
     *
     * @param year full year
     * @param month month, 1-based
     * @param day day of month
     * @param hour hour
     * @param minute minute
     * @param second second
     * @param ms millisecond
     * @returns epoch milliseconds
     */
    toEpoch(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, ms = 0): number {
        if (!this.timeZone) {
            return new Date(year, month - 1, day, hour, minute, second, ms).getTime();
        }
        // Treat the wall clock as UTC, then correct by the zone offset (twice to settle around DST switches)
        const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
        let result = wallAsUtc - this.offset(wallAsUtc);
        result = wallAsUtc - this.offset(result);
        return result;
    }

    /**
     * Offset of the configured zone to UTC in ms at the given point in time.
     *
     * @param time epoch milliseconds
     * @returns offset in ms (positive east of Greenwich)
     */
    private offset(time: number): number {
        const p = this.parts(time);
        const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
        return wallAsUtc - (time - (((time % 1000) + 1000) % 1000));
    }

    /**
     * Start (00:00) of the calendar day of `time`, shifted by `addDays` calendar days.
     *
     * @param time reference point in time
     * @param addDays calendar days to add
     * @returns epoch milliseconds
     */
    startOfDay(time: Date | number | string, addDays = 0): number {
        const p = this.parts(time);
        return this.toEpoch(p.year, p.month, p.day + addDays);
    }

    /**
     * Wall clock time on the calendar day of `time` (shifted by `addDays`), e.g. 18:00 today.
     *
     * @param time reference point in time
     * @param hour hour (may be 24 for the end of the day)
     * @param addDays calendar days to add
     * @param minute minute
     * @returns epoch milliseconds
     */
    atHour(time: Date | number | string, hour: number, addDays = 0, minute = 0): number {
        const p = this.parts(time);
        return this.toEpoch(p.year, p.month, p.day + addDays, hour, minute);
    }

    /**
     * Number of calendar days from `reference` to `time` (0 = same day, 1 = next day, -1 = previous day).
     * Correct across DST switches, unlike dividing a millisecond difference by 24 h.
     *
     * @param time point in time to classify
     * @param reference reference point in time, e.g. now
     * @returns calendar day difference
     */
    dayIndex(time: Date | number | string, reference: Date | number | string): number {
        const a = this.parts(time);
        const b = this.parts(reference);
        return Math.round((Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / DAY_MS);
    }

    /**
     * Local time label HH:MM.
     *
     * @param time point in time
     * @returns label
     */
    timeLabel(time: Date | number | string): string {
        const p = this.parts(time);
        return `${p.hour.toString().padStart(2, '0')}:${p.minute.toString().padStart(2, '0')}`;
    }

    /**
     * Formats a date with toLocaleString in the configured time zone.
     *
     * @param time point in time
     * @param locale locale
     * @param options format options
     * @returns formatted string
     */
    format(time: Date | number | string, locale: string, options: Intl.DateTimeFormatOptions): string {
        const date = time instanceof Date ? time : new Date(time);
        return date.toLocaleString(locale, this.timeZone ? { ...options, timeZone: this.timeZone } : options);
    }
}
