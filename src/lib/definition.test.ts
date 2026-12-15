import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CURRENT_MEASURED_KEYS, genericStateObjects } from './definition';

const DATA = path.join(__dirname, '..', '..', 'test', 'data');
const read = (file: string): any => JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8'));

/** Keys of the API response that the adapter does not write as states */
const NOT_WRITTEN = ['fallback_source_ids'];

/**
 * All keys of a list of objects
 *
 * @param items objects
 */
function keysOf(items: Record<string, unknown>[]): string[] {
    return [...new Set(items.flatMap(item => Object.keys(item)))];
}

/**
 * Keys without a state definition
 *
 * @param keys keys of the API response
 * @param definitions definitions of the folder
 */
function undefinedKeys(keys: string[], definitions: Record<string, any>): string[] {
    return keys.filter(key => !NOT_WRITTEN.includes(key) && !definitions[key]?.common);
}

/**
 * The fixtures in test/data have the structure of real Bright Sky responses (checked against
 * api.brightsky.dev). Every field has to have a definition, otherwise the adapter writes it as
 * an untranslated text state "No definition".
 */
describe('definition: every field of the Bright Sky responses has a state definition', () => {
    const hourly = read('hourly_weather.json');
    const daily = read('daily_weather.json');
    const current = read('current_weather.json');

    it('weather (hourly and daily.XX.hourly)', () => {
        const keys = keysOf([...hourly.weather, ...daily.weather]);
        expect(undefinedKeys(keys, genericStateObjects.weather.hourly)).to.deep.equal([]);
        expect(undefinedKeys(keys, genericStateObjects.weather.daily.hourly!)).to.deep.equal([]);
    });

    it('weather aggregated per day, day and night', () => {
        const keys = keysOf(daily.weather);
        expect(undefinedKeys(keys, genericStateObjects.weather.daily)).to.deep.equal([]);
        expect(undefinedKeys(keys, genericStateObjects.weather.daily.day)).to.deep.equal([]);
        expect(undefinedKeys(keys, genericStateObjects.weather.daily.night)).to.deep.equal([]);
    });

    it('current_weather', () => {
        expect(undefinedKeys(Object.keys(current.weather), genericStateObjects.weather.current)).to.deep.equal([]);
    });

    it('sources', () => {
        const keys = keysOf([...current.sources, ...hourly.sources, ...daily.sources]);
        expect(undefinedKeys(keys, genericStateObjects.weather.sources)).to.deep.equal([]);
    });

    it('current_weather.fallback_source_ids: every measured value can be substituted', () => {
        const measured = Object.keys(current.weather).filter(
            key => !['source_id', 'timestamp', 'fallback_source_ids'].includes(key),
        );
        expect([...CURRENT_MEASURED_KEYS]).to.have.members(measured);
        const fallback = genericStateObjects.weather.current.fallback_source_ids as Record<string, any>;
        expect(undefinedKeys(measured, fallback)).to.deep.equal([]);
        expect(undefinedKeys(Object.keys(current.weather.fallback_source_ids), fallback)).to.deep.equal([]);
    });
});
