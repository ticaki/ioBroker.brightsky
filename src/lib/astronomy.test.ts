import { expect } from 'chai';
import { calculateAstronomyData, formatDuration, getMoonPhaseName, getUtcOffsetMinutes } from './astronomy';
import type { BrightskyAstronomyData } from './definition';

type AstronomyData = BrightskyAstronomyData;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** Referenzwerte sind auf ganze Minuten gerundet */
const TOLERANCE = 2 * MINUTE;

const BERLIN = { lat: 52.52, lon: 13.405 };
const TROMSO = { lat: 69.65, lon: 18.96 };

/**
 * Unabhängige Referenzwerte (UTC, abgerufen 2026-12-15):
 * - U.S. Naval Observatory: https://aa.usno.navy.mil/api/rstt/oneday?date=<Datum>&coords=<lat,lon>&tz=<offset>
 *   (bürgerliche Dämmerung, Sonnenhöchststand, Mondaufgang, Mondtransit, Monduntergang)
 * - timeanddate.com: https://www.timeanddate.com/sun/germany/berlin?month=<m>&year=2025
 *   (nautische und astronomische Dämmerung, Tageslänge; dort in Ortszeit, hier nach UTC umgerechnet)
 * null = Ereignis findet an diesem Tag nicht statt.
 */
type Reference = Partial<Record<keyof AstronomyData, string | null>> & { dayLengthExact?: string };

const BERLIN_UTC_DAYS: Record<string, Reference> = {
    // Sommersonnenwende: keine astronomische Nacht, Monduntergang vor Mondaufgang
    '2025-06-21': {
        astronomical_dawn: null,
        astronomical_dusk: null,
        nautical_dawn: '00:29',
        civil_dawn: '01:53',
        solar_noon: '11:08',
        civil_dusk: '20:24',
        nautical_dusk: '21:47',
        lunar_transit: '07:07',
        moonset: '15:00',
        moonrise: '23:54',
        dayLengthExact: '16:50:03',
    },
    // Wintersonnenwende: alle Dämmerungsphasen, Mondaufgang vor Monduntergang
    '2025-12-21': {
        astronomical_dawn: '05:07',
        nautical_dawn: '05:49',
        civil_dawn: '06:33',
        solar_noon: '11:05',
        civil_dusk: '15:36',
        nautical_dusk: '16:20',
        astronomical_dusk: '17:02',
        moonrise: '08:56',
        lunar_transit: '12:16',
        moonset: '15:42',
        dayLengthExact: '07:39:06',
    },
    // Tagundnachtgleiche: kein Mondaufgang an diesem Tag
    '2025-03-20': {
        astronomical_dawn: '03:12',
        nautical_dawn: '03:54',
        civil_dawn: '04:35',
        solar_noon: '11:14',
        civil_dusk: '17:54',
        nautical_dusk: '18:34',
        astronomical_dusk: '19:16',
        lunar_transit: '03:16',
        moonset: '06:45',
        moonrise: null,
        dayLengthExact: '12:11:09',
    },
};

function at(day: string, time: string): number {
    return new Date(`${day}T${time}:00Z`).getTime();
}

function durationMs(hms: string): number {
    const [h, m, s] = hms.split(':').map(Number);
    return (h * 3600 + m * 60 + (s || 0)) * 1000;
}

function noonUtc(day: string): Date {
    return new Date(`${day}T12:00:00Z`);
}

describe('astronomy', () => {
    describe('formatDuration', () => {
        it('formats milliseconds as HH:MM:SS', () => {
            expect(formatDuration(0)).to.equal('00:00:00');
            expect(formatDuration(3_661_000)).to.equal('01:01:01');
            expect(formatDuration(24 * HOUR)).to.equal('24:00:00');
        });

        it('rounds to full seconds', () => {
            expect(formatDuration(59_500)).to.equal('00:01:00');
            expect(formatDuration(59_499)).to.equal('00:00:59');
        });
    });

    describe('getUtcOffsetMinutes', () => {
        it('returns the offset including daylight saving time', () => {
            expect(getUtcOffsetMinutes('Europe/Berlin', new Date('2025-06-21T12:00:00Z'))).to.equal(120);
            expect(getUtcOffsetMinutes('Europe/Berlin', new Date('2025-12-21T12:00:00Z'))).to.equal(60);
            expect(getUtcOffsetMinutes('America/New_York', new Date('2025-12-21T12:00:00Z'))).to.equal(-300);
        });

        it('handles non-full-hour offsets and UTC', () => {
            expect(getUtcOffsetMinutes('Asia/Kolkata', new Date('2025-06-21T12:00:00Z'))).to.equal(330);
            expect(getUtcOffsetMinutes('America/St_Johns', new Date('2025-12-21T12:00:00Z'))).to.equal(-210);
            expect(getUtcOffsetMinutes('UTC', new Date('2025-06-21T12:00:00Z'))).to.equal(0);
        });

        it('returns undefined for unknown time zones', () => {
            expect(getUtcOffsetMinutes('Not/AZone', new Date())).to.equal(undefined);
        });

        it('uses the time zone of the ioBroker host without a configured time zone', () => {
            const date = new Date('2025-06-21T12:00:00Z');
            expect(getUtcOffsetMinutes(undefined, date)).to.equal(-date.getTimezoneOffset());
            expect(getUtcOffsetMinutes('', date)).to.equal(-date.getTimezoneOffset());
        });
    });

    for (const [day, ref] of Object.entries(BERLIN_UTC_DAYS)) {
        describe(`calculateAstronomyData: Berlin ${day} (UTC day) against USNO/timeanddate`, () => {
            let result: AstronomyData;
            before(() => {
                result = calculateAstronomyData(noonUtc(day), BERLIN.lat, BERLIN.lon, 0);
            });

            for (const [key, expected] of Object.entries(ref)) {
                if (key === 'dayLengthExact') {
                    continue;
                }
                it(`${key} = ${expected === null ? 'null' : `${expected} UTC`}`, () => {
                    const actual = result[key as keyof AstronomyData];
                    if (expected === null) {
                        expect(actual).to.equal(null);
                    } else {
                        expect(actual).to.be.a('number');
                        expect(actual).to.be.closeTo(at(day, expected), TOLERANCE);
                    }
                });
            }

            it(`day_length = ${ref.dayLengthExact}`, () => {
                expect(result.day_length).to.be.closeTo(durationMs(ref.dayLengthExact!), MINUTE);
                expect(result.day_length_formatted).to.equal(formatDuration(result.day_length!));
            });

            it('night_length = sunset until next sunrise', () => {
                expect(result.night_length).to.be.closeTo(24 * HOUR - result.day_length!, 10 * MINUTE);
                expect(result.night_length_formatted).to.equal(formatDuration(result.night_length!));
            });
        });
    }

    describe('calculateAstronomyData: moon visible duration', () => {
        it('moonrise before moonset: rise until set (Berlin 2025-12-21)', () => {
            const r = calculateAstronomyData(noonUtc('2025-12-21'), BERLIN.lat, BERLIN.lon, 0);
            // 08:56 - 15:42
            expect(r.moon_visible_duration).to.be.closeTo(6 * HOUR + 46 * MINUTE, TOLERANCE);
            expect(r.moon_visible_duration_formatted).to.equal(formatDuration(r.moon_visible_duration!));
        });

        it('moonset before moonrise: start of day until set plus rise until end of day (Berlin 2025-06-21)', () => {
            const r = calculateAstronomyData(noonUtc('2025-06-21'), BERLIN.lat, BERLIN.lon, 0);
            // 00:00 - 15:00 and 23:54 - 24:00
            expect(r.moon_visible_duration).to.be.closeTo(15 * HOUR + 6 * MINUTE, TOLERANCE);
        });

        it('only moonset: start of day until set (Berlin 2025-03-20)', () => {
            const r = calculateAstronomyData(noonUtc('2025-03-20'), BERLIN.lat, BERLIN.lon, 0);
            // 00:00 - 06:45
            expect(r.moon_visible_duration).to.be.closeTo(6 * HOUR + 45 * MINUTE, TOLERANCE);
        });
    });

    describe('calculateAstronomyData: local calendar day', () => {
        // USNO mit tz=2: Berlin 21.06.2025 (MESZ) Mondaufgang 01:37, Transit 09:07, Untergang 17:00 Ortszeit
        it('uses the local day of the given UTC offset (Berlin, CEST)', () => {
            const r = calculateAstronomyData(new Date('2025-06-21T10:00:00Z'), BERLIN.lat, BERLIN.lon, 120);
            expect(r.moonrise).to.be.closeTo(at('2025-06-20', '23:37'), TOLERANCE);
            expect(r.lunar_transit).to.be.closeTo(at('2025-06-21', '07:07'), TOLERANCE);
            expect(r.moonset).to.be.closeTo(at('2025-06-21', '15:00'), TOLERANCE);
            expect(r.civil_dawn).to.be.closeTo(at('2025-06-21', '01:53'), TOLERANCE);
            // 01:37 - 17:00 Ortszeit
            expect(r.moon_visible_duration).to.be.closeTo(15 * HOUR + 23 * MINUTE, TOLERANCE);
        });

        it('does not depend on the time zone of the ioBroker host when an offset is given', () => {
            const original = process.env.TZ;
            const results: AstronomyData[] = [];
            try {
                for (const tz of ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati']) {
                    process.env.TZ = tz;
                    results.push(calculateAstronomyData(new Date('2025-06-21T10:00:00Z'), BERLIN.lat, BERLIN.lon, 120));
                }
            } finally {
                if (original === undefined) {
                    delete process.env.TZ;
                } else {
                    process.env.TZ = original;
                }
            }
            expect(results[1]).to.deep.equal(results[0]);
            expect(results[2]).to.deep.equal(results[0]);
        });
    });

    describe('calculateAstronomyData: polar regions (Tromsø)', () => {
        it('polar day: 24 h day, no night, no twilight (2025-06-21)', () => {
            const r = calculateAstronomyData(noonUtc('2025-06-21'), TROMSO.lat, TROMSO.lon, 0);
            expect(r.day_length).to.equal(24 * HOUR);
            expect(r.day_length_formatted).to.equal('24:00:00');
            expect(r.night_length).to.equal(0);
            expect(r.civil_dawn).to.equal(null);
            expect(r.civil_dusk).to.equal(null);
            // USNO: Monduntergang 17:08, Mondaufgang 20:49 UTC
            expect(r.moonset).to.be.closeTo(at('2025-06-21', '17:08'), TOLERANCE);
            expect(r.moonrise).to.be.closeTo(at('2025-06-21', '20:49'), TOLERANCE);
            expect(r.lunar_transit).to.be.closeTo(at('2025-06-21', '06:43'), TOLERANCE);
        });

        it('polar night: no day, 24 h night (2025-12-21)', () => {
            const r = calculateAstronomyData(noonUtc('2025-12-21'), TROMSO.lat, TROMSO.lon, 0);
            expect(r.day_length).to.equal(0);
            expect(r.night_length).to.equal(24 * HOUR);
        });
    });

    /**
     * Reference (U.S. Naval Observatory, phases of the moon 2025, UTC):
     * first quarter 2025-06-03 03:41, full moon 2025-06-11 07:44, last quarter 2025-06-18 19:19,
     * new moon 2025-06-25 10:31, full moon 2025-12-04 23:14
     */
    describe('moon phase', () => {
        const phaseOn = (day: string, utcOffset = 0): AstronomyData =>
            calculateAstronomyData(new Date(`${day}T12:00:00Z`), BERLIN.lat, BERLIN.lon, utcOffset);

        it('names the principal phase only on the day on which it occurs (UTC days)', () => {
            expect(phaseOn('2025-06-03').moon_phase_text).to.equal('First quarter');
            expect(phaseOn('2025-06-11').moon_phase_text).to.equal('Full moon');
            expect(phaseOn('2025-06-18').moon_phase_text).to.equal('Last quarter');
            expect(phaseOn('2025-06-25').moon_phase_text).to.equal('New moon');
        });

        it('names the intermediate phases on the days in between', () => {
            expect(phaseOn('2025-06-02').moon_phase_text).to.equal('Waxing crescent');
            expect(phaseOn('2025-06-04').moon_phase_text).to.equal('Waxing gibbous');
            expect(phaseOn('2025-06-10').moon_phase_text).to.equal('Waxing gibbous');
            expect(phaseOn('2025-06-12').moon_phase_text).to.equal('Waning gibbous');
            expect(phaseOn('2025-06-19').moon_phase_text).to.equal('Waning crescent');
            expect(phaseOn('2025-06-24').moon_phase_text).to.equal('Waning crescent');
            expect(phaseOn('2025-06-26').moon_phase_text).to.equal('Waxing crescent');
        });

        it('uses the local calendar day (full moon 2025-12-04 23:14 UTC is 2025-12-05 in Berlin)', () => {
            expect(phaseOn('2025-12-04', 0).moon_phase_text).to.equal('Full moon');
            expect(phaseOn('2025-12-05', 0).moon_phase_text).to.equal('Waning gibbous');
            expect(phaseOn('2025-12-04', 60).moon_phase_text).to.equal('Waxing gibbous');
            expect(phaseOn('2025-12-05', 60).moon_phase_text).to.equal('Full moon');
        });

        it('gives the lunation and the illuminated part at local noon in percent', () => {
            const fullMoon = phaseOn('2025-06-11');
            expect(fullMoon.moon_phase).to.be.closeTo(50, 2);
            expect(fullMoon.moon_illumination).to.be.at.least(99);
            const newMoon = phaseOn('2025-06-25');
            expect([0, 1, 99]).to.include(newMoon.moon_phase);
            expect(newMoon.moon_illumination).to.be.at.most(1);
            const firstQuarter = phaseOn('2025-06-03');
            expect(firstQuarter.moon_phase).to.be.closeTo(25, 2);
            expect(firstQuarter.moon_illumination).to.be.closeTo(50, 5);
        });

        it('getMoonPhaseName handles the wrap-around at new moon', () => {
            expect(getMoonPhaseName(0.98, 0.01)).to.equal('New moon');
            expect(getMoonPhaseName(0.01, 0.04)).to.equal('Waxing crescent');
            expect(getMoonPhaseName(0.95, 0.99)).to.equal('Waning crescent');
            expect(getMoonPhaseName(0.24, 0.27)).to.equal('First quarter');
            expect(getMoonPhaseName(0.49, 0.52)).to.equal('Full moon');
            expect(getMoonPhaseName(0.74, 0.77)).to.equal('Last quarter');
        });
    });
});
