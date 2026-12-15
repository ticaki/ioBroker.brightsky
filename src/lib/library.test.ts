import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { MOON_PHASE_NAMES } from './astronomy';
import { genericStateObjects } from './definition';
import { Library, type AdapterClassDefinition } from './library';

const LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];
const I18N = path.join(__dirname, '..', '..', 'admin', 'i18n');

/**
 * Deep merge like extendObject of js-controller (node.extend(true, …)): objects are merged recursively,
 * all other values (incl. null and arrays) replace the old value.
 *
 * @param target old object
 * @param source new object
 */
function extend(target: Record<string, any>, source: Record<string, any>): Record<string, any> {
    for (const [key, value] of Object.entries(source)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            const old = target[key];
            target[key] = extend(old && typeof old === 'object' && !Array.isArray(old) ? old : {}, value);
        } else if (value !== undefined) {
            target[key] = value;
        }
    }
    return target;
}

type Call = { method: string; id: string; obj?: any };

/**
 * Minimal adapter mock with an in-memory object database
 *
 * @param objects initial objects (full ids)
 */
function createAdapter(objects: Record<string, any> = {}): {
    adapter: AdapterClassDefinition;
    objects: Record<string, any>;
    calls: Call[];
} {
    const calls: Call[] = [];
    const ns = 'brightsky.0';
    const full = (id: string): string => (id.startsWith(`${ns}.`) ? id : `${ns}.${id}`);
    const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
    const adapter = {
        name: 'brightsky',
        instance: 0,
        namespace: ns,
        language: 'de',
        config: {},
        FORBIDDEN_CHARS: /[\][*,;'"`<>\\?]/g,
        log,
        getObjectAsync: async (id: string) => {
            const obj = objects[full(id)];
            return obj ? JSON.parse(JSON.stringify(obj)) : null;
        },
        setObjectAsync: async (id: string, obj: any) => {
            calls.push({ method: 'setObject', id, obj });
            objects[full(id)] = JSON.parse(JSON.stringify(obj));
        },
        extendObjectAsync: async (id: string, obj: any) => {
            calls.push({ method: 'extendObject', id, obj: JSON.parse(JSON.stringify(obj)) });
            objects[full(id)] = extend(objects[full(id)] || {}, JSON.parse(JSON.stringify(obj)));
        },
        setStateAsync: async (id: string, state: any) => {
            calls.push({ method: 'setState', id, obj: state });
        },
    } as unknown as AdapterClassDefinition;
    return { adapter, objects, calls };
}

/**
 * Collects all English names and descriptions of the state definitions
 *
 * @param def definition
 * @param texts result
 */
function collectTexts(def: any, texts = new Set<string>()): Set<string> {
    if (!def || typeof def !== 'object') {
        return texts;
    }
    if (def.common && typeof def.common.name === 'string') {
        texts.add(def.common.name);
        if (typeof def.common.desc === 'string') {
            texts.add(def.common.desc);
        }
    }
    for (const [key, value] of Object.entries(def)) {
        if (key !== 'common' && key !== 'native') {
            collectTexts(value, texts);
        }
    }
    return texts;
}

describe('library', () => {
    describe('translations', () => {
        it('has a translation in all languages for every name and description of the states and the moon phases', () => {
            const texts = [
                ...collectTexts(genericStateObjects.weather),
                ...collectTexts(genericStateObjects.max_precipitation_forecast),
                ...MOON_PHASE_NAMES,
            ];
            const missing: string[] = [];
            for (const lang of LANGUAGES) {
                const translations = JSON.parse(fs.readFileSync(path.join(I18N, lang, 'translations.json'), 'utf8'));
                for (const text of texts) {
                    if (typeof translations[text] !== 'string' || !translations[text]) {
                        missing.push(`${lang}: ${text}`);
                    }
                }
            }
            expect(missing).to.deep.equal([]);
        });

        it('translates common.name and common.desc into all languages', async () => {
            const { adapter } = createAdapter();
            const library = new Library(adapter);
            const obj = JSON.parse(JSON.stringify(genericStateObjects.weather.daily.moon_phase));
            await library.translateObjectTexts(obj);
            expect(Object.keys(obj.common.name)).to.have.members(LANGUAGES);
            expect(obj.common.name.en).to.equal('Moon phase');
            expect(obj.common.name.de).to.equal('Mondphase');
            expect(Object.keys(obj.common.desc)).to.have.members(LANGUAGES);
            expect(obj.common.desc.de).to.match(/^Lunation um 12 Uhr/);
        });

        it('keeps texts without translation', async () => {
            const { adapter } = createAdapter();
            const library = new Library(adapter);
            const obj: any = { type: 'state', common: { name: 'unknownKey' }, native: {} };
            await library.translateObjectTexts(obj);
            expect(obj.common.name).to.equal('unknownKey');
        });

        it('loads the translations of the configured language for state values', async () => {
            const { adapter } = createAdapter();
            const library = new Library(adapter);
            await library.checkLanguage();
            expect(library.getTranslation('Full moon')).to.equal('Vollmond');
            expect(library.getTranslation('unknownKey')).to.equal('unknownKey');
        });
    });

    describe('writedp', () => {
        it('overwrites name and desc of existing objects with extendObject and keeps user attributes', async () => {
            const id = 'brightsky.0.current.wind_force';
            const { adapter, objects, calls } = createAdapter({
                [id]: {
                    _id: id,
                    type: 'state',
                    common: {
                        name: 'Wind Force (Beaufort)',
                        type: 'number',
                        role: 'value',
                        custom: { 'history.0': { enabled: true } },
                    },
                    native: {},
                },
            });
            const library = new Library(adapter);
            const def = JSON.parse(JSON.stringify(genericStateObjects.weather.current.wind_force));
            await library.writedp('current.wind_force', 4, def);

            expect(calls.filter(c => c.method === 'setObject')).to.deep.equal([]);
            expect(objects[id].common.name.en).to.equal('Wind force (Beaufort)');
            expect(objects[id].common.name.de).to.equal('Windstärke (Beaufort)');
            expect(objects[id].common.desc.en).to.match(/^Wind force on the Beaufort scale/);
            // attributes set by the user are kept
            expect(objects[id].common.custom).to.deep.equal({ 'history.0': { enabled: true } });
        });

        it('creates new objects with translated names', async () => {
            const { adapter, objects } = createAdapter();
            const library = new Library(adapter);
            const def = JSON.parse(JSON.stringify(genericStateObjects.weather.daily.civil_dawn));
            await library.writedp('daily.00.civil_dawn', 1750477980000, def);
            expect(objects['brightsky.0.daily.00.civil_dawn'].common.name.de).to.equal('Bürgerliche Morgendämmerung');
        });
    });
});
