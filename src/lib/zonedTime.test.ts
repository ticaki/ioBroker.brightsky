import { expect } from 'chai';
import { ZonedTime } from './zonedTime';

const HOUR = 3600_000;

/**
 * Groups every hour of `days` days starting at local midnight of `start` by its day index,
 * like weatherDailyUpdate does, and returns the local labels of first/last hour per day.
 *
 * @param zt ZonedTime instance
 * @param start reference time (today)
 * @param days number of days
 * @returns first/last label and hour count per day index
 */
function groupHours(zt: ZonedTime, start: string, days: number): { first: string; last: string; count: number }[] {
    const begin = zt.startOfDay(start);
    const end = zt.startOfDay(start, days);
    const result: { first: string; last: string; count: number }[] = [];
    for (let t = begin; t < end; t += HOUR) {
        const day = zt.dayIndex(t, start);
        const p = zt.parts(t);
        const label = `${p.day}.${p.month}. ${zt.timeLabel(t)}`;
        if (!result[day]) {
            result[day] = { first: label, last: label, count: 0 };
        }
        result[day].last = label;
        result[day].count++;
    }
    return result;
}

describe('ZonedTime', () => {
    const berlin = new ZonedTime('Europe/Berlin');

    it('validates time zones', () => {
        expect(ZonedTime.isValidTimeZone('Europe/Berlin')).to.equal(true);
        expect(ZonedTime.isValidTimeZone('UTC')).to.equal(true);
        expect(ZonedTime.isValidTimeZone('Mars/Olympus')).to.equal(false);
    });

    it('returns local midnight in the configured zone', () => {
        // 15.12.2026 09:00 CET = 08:00 UTC
        expect(new Date(berlin.startOfDay('2026-12-15T08:00:00Z')).toISOString()).to.equal('2026-12-14T23:00:00.000Z');
        // 00:30 local is still the same local day even though UTC is the previous day
        expect(new Date(berlin.startOfDay('2026-12-14T23:30:00Z')).toISOString()).to.equal('2026-12-14T23:00:00.000Z');
        // summer time
        expect(new Date(berlin.startOfDay('2026-07-01T12:00:00Z')).toISOString()).to.equal('2026-06-30T22:00:00.000Z');
    });

    it('handles days with a DST switch (23 and 25 hours)', () => {
        expect(berlin.startOfDay('2027-03-28T12:00:00Z', 1) - berlin.startOfDay('2027-03-28T12:00:00Z')).to.equal(
            23 * HOUR,
        );
        expect(berlin.startOfDay('2027-10-31T12:00:00Z', 1) - berlin.startOfDay('2027-10-31T12:00:00Z')).to.equal(
            25 * HOUR,
        );
    });

    it('groups hours by calendar day across the spring DST switch', () => {
        const days = groupHours(berlin, '2027-03-26T09:00:00Z', 5);
        expect(days.map(d => d.count)).to.deep.equal([24, 24, 23, 24, 24]);
        for (const d of days) {
            expect(d.first).to.match(/ 00:00$/);
            expect(d.last).to.match(/ 23:00$/);
        }
    });

    it('groups hours by calendar day across the autumn DST switch', () => {
        const days = groupHours(berlin, '2027-10-29T09:00:00Z', 5);
        expect(days.map(d => d.count)).to.deep.equal([24, 24, 25, 24, 24]);
        for (const d of days) {
            expect(d.first).to.match(/ 00:00$/);
            expect(d.last).to.match(/ 23:00$/);
        }
    });

    it('uses the configured zone independent of the host zone', () => {
        const utc = new ZonedTime('UTC');
        // 23:30 UTC is already the next day in Berlin
        expect(berlin.dayIndex('2026-12-14T23:30:00Z', '2026-12-14T12:00:00Z')).to.equal(1);
        expect(utc.dayIndex('2026-12-14T23:30:00Z', '2026-12-14T12:00:00Z')).to.equal(0);
        expect(berlin.timeLabel('2026-12-14T23:30:00Z')).to.equal('00:30');
        expect(utc.timeLabel('2026-12-14T23:30:00Z')).to.equal('23:30');
    });

    it('formats weekdays in the configured zone', () => {
        // Monday 23:30 UTC = Tuesday 00:30 in Berlin
        expect(berlin.format('2026-12-14T23:30:00Z', 'en', { weekday: 'long' })).to.equal('Tuesday');
        expect(new ZonedTime('UTC').format('2026-12-14T23:30:00Z', 'en', { weekday: 'long' })).to.equal('Monday');
    });

    it('computes wall clock times like 18:00 and the next midnight', () => {
        expect(new Date(berlin.atHour('2026-12-15T08:00:00Z', 18)).toISOString()).to.equal('2026-12-15T17:00:00.000Z');
        expect(new Date(berlin.atHour('2026-12-15T08:00:00Z', 24)).toISOString()).to.equal('2026-12-15T23:00:00.000Z');
        expect(new Date(berlin.atHour('2026-12-15T08:00:00Z', 12, 2)).toISOString()).to.equal(
            '2026-12-17T11:00:00.000Z',
        );
    });

    it('groups hours by calendar day in the host time zone (default) across DST switches', () => {
        const host = new ZonedTime();
        for (const start of ['2027-03-26T09:00:00Z', '2027-10-29T09:00:00Z']) {
            for (const d of groupHours(host, start, 5)) {
                expect(d.first, `first hour of a day (${start})`).to.match(/ 00:00$/);
                expect(d.last, `last hour of a day (${start})`).to.match(/ 23:00$/);
            }
        }
    });

    it('falls back to the host time zone without configuration', () => {
        const host = new ZonedTime('');
        expect(host.timeZone).to.equal(undefined);
        const now = new Date('2026-12-15T08:12:00Z');
        expect(host.startOfDay(now)).to.equal(new Date(now).setHours(0, 0, 0, 0));
        expect(host.atHour(now, 18)).to.equal(new Date(now).setHours(18, 0, 0, 0));
        expect(host.timeLabel(now)).to.equal(
            `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`,
        );
    });
});
