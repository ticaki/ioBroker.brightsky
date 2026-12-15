import * as SunCalc from 'suncalc';
import type { BrightskyAstronomyData } from './definition';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Convert milliseconds to human-readable format HH:MM:SS
 *
 * @param milliseconds Duration in milliseconds
 * @returns Formatted string in HH:MM:SS format
 */
export function formatDuration(milliseconds: number): string {
    const totalSeconds = Math.round(milliseconds / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * UTC offset in minutes (positive east of UTC) of an IANA time zone at a given instant.
 * Without a time zone the offset of the time zone of the ioBroker host is returned.
 * Returns undefined if the time zone is unknown.
 *
 * @param timeZone IANA time zone, e.g. 'Europe/Berlin'; empty = host time zone
 * @param date Instant for which the offset applies (daylight saving time)
 */
export function getUtcOffsetMinutes(timeZone: string | undefined, date: Date): number | undefined {
    if (!timeZone) {
        return -date.getTimezoneOffset();
    }
    try {
        const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
            .formatToParts(date)
            .find(p => p.type === 'timeZoneName')?.value;
        if (name === 'GMT') {
            return 0;
        }
        const m = name && /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(name);
        if (!m) {
            return undefined;
        }
        return (m[1] === '-' ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3] ?? '0', 10));
    } catch {
        return undefined;
    }
}

/**
 * English names of the moon phases. They are translation keys (admin/i18n), the adapter writes the
 * translation into moon_phase_text.
 */
export const MOON_PHASE_NAMES = [
    'New moon',
    'Waxing crescent',
    'First quarter',
    'Waxing gibbous',
    'Full moon',
    'Waning gibbous',
    'Last quarter',
    'Waning crescent',
] as const;

export type MoonPhaseName = (typeof MOON_PHASE_NAMES)[number];

/**
 * Name of the moon phase of a calendar day. The principal phases (new moon, first quarter, full moon,
 * last quarter) are instants: they are only returned for the day in which they occur. All other days
 * get the intermediate phase (waxing crescent, waxing gibbous, waning gibbous, waning crescent).
 *
 * @param phaseAtStart Lunation (0–1) at the start of the day
 * @param phaseAtEnd Lunation (0–1) at the end of the day
 */
export function getMoonPhaseName(phaseAtStart: number, phaseAtEnd: number): MoonPhaseName {
    // Lunation grows by about 0.034 per day; across new moon it wraps from ~1 to ~0
    const end = phaseAtEnd < phaseAtStart ? phaseAtEnd + 1 : phaseAtEnd;
    for (const [index, principal] of [0.25, 0.5, 0.75, 1].entries()) {
        if (phaseAtStart < principal && end >= principal) {
            return MOON_PHASE_NAMES[((index + 1) * 2) % 8];
        }
    }
    // Intermediate phase: 0–0.25 waxing crescent, 0.25–0.5 waxing gibbous, ...
    return MOON_PHASE_NAMES[Math.floor(phaseAtStart * 4) * 2 + 1];
}

const ms = (d: Date | null | undefined): number | null => (d ? d.getTime() : null);

/**
 * Calculate astronomy data for the local calendar day containing `date`.
 * Events that do not happen on that day (e.g. no astronomical night in summer, polar day,
 * no moonrise) are returned as null.
 *
 * @param date A point in time within the requested day (preferably around noon)
 * @param latitude The latitude of the location
 * @param longitude The longitude of the location
 * @param utcOffset UTC offset of the location in minutes (positive east of UTC). Default: runtime time zone
 * @returns Object with astronomy data in milliseconds; moon_phase_text is the untranslated English name
 */
export function calculateAstronomyData(
    date: Date,
    latitude: number,
    longitude: number,
    utcOffset: number = -date.getTimezoneOffset(),
): BrightskyAstronomyData {
    const sunTimes = SunCalc.getTimes(date, latitude, longitude, 0, utcOffset);
    const nextSunTimes = SunCalc.getTimes(new Date(date.getTime() + DAY), latitude, longitude, 0, utcOffset);
    const moonTimes = SunCalc.getMoonTimes(date, latitude, longitude, utcOffset);

    // Start/end of the local calendar day
    const dayStart = Math.floor((date.getTime() + utcOffset * 60_000) / DAY) * DAY - utcOffset * 60_000;
    const dayEnd = dayStart + DAY;

    // Day length: sunrise to sunset; polar day = 24 h, polar night = 0
    let dayLength: number | null = null;
    if (sunTimes.sunrise && sunTimes.sunset) {
        dayLength = sunTimes.sunset.getTime() - sunTimes.sunrise.getTime();
    } else if (sunTimes.alwaysUp) {
        dayLength = DAY;
    } else if (sunTimes.alwaysDown) {
        dayLength = 0;
    }

    // Night length: sunset to next sunrise; polar day = 0, polar night = 24 h
    let nightLength: number | null = null;
    if (sunTimes.sunset && nextSunTimes.sunrise) {
        nightLength = nextSunTimes.sunrise.getTime() - sunTimes.sunset.getTime();
    } else if (sunTimes.alwaysUp) {
        nightLength = 0;
    } else if (sunTimes.alwaysDown) {
        nightLength = DAY;
    }

    // Time the moon is above the horizon during this day
    const rise = ms(moonTimes.rise);
    const set = ms(moonTimes.set);
    let moonVisibleDuration: number | null = null;
    if (moonTimes.alwaysUp) {
        moonVisibleDuration = DAY;
    } else if (moonTimes.alwaysDown) {
        moonVisibleDuration = 0;
    } else if (rise !== null && set !== null) {
        // set before rise: visible from start of day to moonset and from moonrise to end of day
        moonVisibleDuration = set > rise ? set - rise : set - dayStart + (dayEnd - rise);
    } else if (rise !== null) {
        moonVisibleDuration = dayEnd - rise;
    } else if (set !== null) {
        moonVisibleDuration = set - dayStart;
    }

    // Moon phase at local noon, phase name over the whole day
    const illumination = SunCalc.getMoonIllumination(new Date(dayStart + DAY / 2));
    const phaseAtStart = SunCalc.getMoonIllumination(new Date(dayStart)).phase;
    const phaseAtEnd = SunCalc.getMoonIllumination(new Date(dayEnd)).phase;

    return {
        civil_dawn: ms(sunTimes.dawn),
        civil_dusk: ms(sunTimes.dusk),
        nautical_dawn: ms(sunTimes.nauticalDawn),
        nautical_dusk: ms(sunTimes.nauticalDusk),
        astronomical_dawn: ms(sunTimes.nightEnd),
        astronomical_dusk: ms(sunTimes.night),
        solar_noon: sunTimes.solarNoon.getTime(),
        day_length: dayLength,
        day_length_formatted: dayLength !== null ? formatDuration(dayLength) : null,
        night_length: nightLength,
        night_length_formatted: nightLength !== null ? formatDuration(nightLength) : null,
        moonrise: rise,
        moonset: set,
        lunar_transit: ms(moonTimes.transit),
        moon_visible_duration: moonVisibleDuration,
        moon_visible_duration_formatted: moonVisibleDuration !== null ? formatDuration(moonVisibleDuration) : null,
        moon_phase: Math.round(illumination.phase * 100) % 100,
        moon_illumination: Math.round(illumination.fraction * 100),
        moon_phase_text: getMoonPhaseName(phaseAtStart, phaseAtEnd),
    };
}
