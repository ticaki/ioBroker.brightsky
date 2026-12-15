import * as utils from '@iobroker/adapter-core';
import { Library } from './lib/library';
import type {
    BrightskyCurrently,
    BrightskyHourly,
    BrightskyRadarResponse,
    BrightskyRadarData,
    BrightskyRadarItem,
} from './lib/definition';
import {
    genericStateObjects,
    type BrightskyDailyData,
    type BrightskyDayNightData,
    type BrightskyWeather,
} from './lib/definition';
import * as suncalc from 'suncalc';
import { ZonedTime } from './lib/zonedTime';
import { calculateAstronomyData, getUtcOffsetMinutes } from './lib/astronomy';

// Load your modules here, e.g.:
// import * as fs from "node:fs";

// HTTP status codes that indicate a temporary problem on the Bright Sky side (or in between).
// Requests are retried for these and they are logged as warnings instead of errors.
const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
// Network level errors that are worth a retry as well
const RETRYABLE_NETWORK_CODES = new Set([
    'ECONNRESET',
    'ECONNREFUSED',
    'ETIMEDOUT',
    'EAI_AGAIN',
    'ENOTFOUND',
    'EPIPE',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_SOCKET',
]);
// Number of attempts per request (1 initial attempt + 2 retries)
const FETCH_MAX_ATTEMPTS = 3;
// If the daily update fails, retry after these delays (last one repeats) instead of waiting for the
// next regular slot (5:00 / 18:00 / midnight) - otherwise a short API outage at midnight leaves the
// forecast on the previous day until the evening.
const DAILY_RETRY_DELAYS_MS = [15 * 60_000, 30 * 60_000, 60 * 60_000];

class Brightsky extends utils.Adapter {
    library: Library;
    unload: boolean = false;
    posId: string = '';
    // Coordinates of the configured DWD/WMO station, resolved lazily for current weather
    // queries (see weatherCurrentlyUpdate). null = not (yet) resolved.
    stationCoords: { lat: number; lon: number } | null = null;
    // Set once the use of fallback stations for the current weather of a configured station was logged
    stationFallbackLogged: boolean = false;
    weatherTimeout: (ioBroker.Timeout | null | undefined)[] = [];
    controller: AbortController | null = null;
    timeoutId: ioBroker.Timeout | undefined = undefined;
    groupArray: Panel[][] = [];
    wrArray: number[] = [];
    radarData: BrightskyRadarData[] = [];
    // Stores unprocessed radar data (before unit conversion) specifically for cumulative calculations.
    // This is distinct from the processed radarData array, which contains converted/processed values.
    rawRadarData: BrightskyRadarItem[] = [];
    radarRotationTimeout: ioBroker.Timeout | null | undefined = undefined;
    // Calendar calculations (day boundaries, labels, schedules) in the configured or host time zone
    zonedTime: ZonedTime = new ZonedTime();
    // Number of consecutive failed daily updates, drives the retry delay
    dailyFailureCount: number = 0;
    // Base URL of the Bright Sky API. Overridable via the hidden native config value
    // `apiBaseUrl` (not shown in the admin UI) - used by the integration tests to point at a
    // local mock server (so no real requests hit api.brightsky.dev), and usable in production
    // against a self-hosted instance. Set in onReady() once the config is available.
    apiBaseUrl: string = 'https://api.brightsky.dev';

    /**
     * Creates a new instance of the Brightsky adapter
     *
     * @param options Adapter configuration options
     */
    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: 'brightsky',
            useFormatDate: true,
        });
        this.on('ready', this.onReady.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.library = new Library(this, 'Brightsky');
    }

    /**
     * Is called when databases are connected and adapter received configuration.
     */
    private async onReady(): Promise<void> {
        // Create the connection state object if it doesn't exist
        await this.setObjectNotExistsAsync('info.connection', {
            type: 'state',
            common: {
                name: 'Connection status',
                type: 'boolean',
                role: 'indicator.connected',
                read: true,
                write: false,
            },
            native: {},
        });

        await this.setState('info.connection', false, true);

        const configuredApiBaseUrl =
            typeof this.config.apiBaseUrl === 'string' ? this.config.apiBaseUrl.trim().replace(/\/+$/, '') : '';
        if (configuredApiBaseUrl) {
            this.apiBaseUrl = configuredApiBaseUrl;
            this.log.info(`Using custom Bright Sky API base URL: ${this.apiBaseUrl}`);
        }

        const timeZone = (this.config.timeZone ?? '').trim();
        if (timeZone && !ZonedTime.isValidTimeZone(timeZone)) {
            this.log.warn(`Invalid time zone '${timeZone}' - using the time zone of the system instead.`);
            this.zonedTime = new ZonedTime();
        } else {
            this.zonedTime = new ZonedTime(timeZone);
        }

        await this.library.init();

        if (!this.config.createDaily) {
            await this.delObjectAsync('daily', { recursive: true });
        } else {
            // Create the daily data folder
            await this.library.writedp('daily', null, genericStateObjects.weather.daily._channel);
            for (let day = 0; day < 10; day++) {
                if (this.library.readdb(`daily.0${day}.solar_estimateForHomoran`) != null) {
                    await this.delObjectAsync(`daily.0${day}.solar_estimateForHomoran`);
                }
            }
        }
        if (!this.config.createCurrently) {
            await this.delObjectAsync('current', { recursive: true });
        } else {
            // Create the currently data folder
            await this.library.writedp('current', null, genericStateObjects.weather.current._channel);
        }
        if (!this.config.createHourly) {
            await this.delObjectAsync('hourly', { recursive: true });
        } else {
            // Create the hourly data folder
            await this.library.writedp('hourly', null, genericStateObjects.weather.hourly._channel);
            await this.library.writedp('hourly.sources', undefined, genericStateObjects.weather.sources._channel);
        }
        await this.removeLegacyFallbackSourceIds('daily');
        await this.removeLegacyFallbackSourceIds('hourly');
        if (!this.config.createRadar) {
            await this.delObjectAsync('radar', { recursive: true });
        } else {
            // Create the radar data folder
            await this.library.writedp('radar', null, genericStateObjects.weather.radar._channel);
            await this.library.writedp(
                `radar.max_precipitation_forecast`,
                null,
                genericStateObjects.max_precipitation_forecast._channel,
            );
            // Create radar.data folder only if createRadarData is enabled
            if (!this.config.createRadarData) {
                await this.delObjectAsync('radar.data', { recursive: true });
            } else {
                await this.library.writedp(`radar.data`, null, {
                    _id: '',
                    type: 'channel',
                    common: { name: 'Radar data (5-minute intervals)' },
                    native: {},
                });
            }
        }

        if (
            !this.config.createCurrently &&
            !this.config.createHourly &&
            !this.config.createDaily &&
            !this.config.createRadar
        ) {
            this.log.error(
                'No data creation is enabled in the adapter configuration. Please enable at least one of the options: Currently, Hourly, Daily, or Radar.',
            );
            return;
        }
        if (this.config.wmo_station == undefined || typeof this.config.wmo_station !== 'string') {
            this.log.warn(`Invalid WMO station ID. Using default value of "".`);
            this.config.wmo_station = ''; // Default to 0 if invalid
        }
        if (this.config.dwd_station_id == undefined || typeof this.config.dwd_station_id !== 'string') {
            this.log.warn(`Invalid DWD station ID. Using default value of "".`);
            this.config.dwd_station_id = ''; // Default to 0 if invalid
        }

        this.wrArray.push(this.config.wr1 ?? 0);
        this.wrArray.push(this.config.wr2 ?? 0);
        this.wrArray.push(this.config.wr3 ?? 0);
        this.wrArray.push(this.config.wr4 ?? 0);
        this.wrArray.forEach(() => {
            this.groupArray.push([]);
        });
        if (this.config.panels) {
            for (const p of this.config.panels) {
                const wr = (p.wr ?? 0) | 0; // default 0; ensure int
                if (wr >= 0 && wr < this.wrArray.length) {
                    this.groupArray[wr].push(p);
                }
            }
        }

        if (this.config.wmo_station !== '' && this.config.dwd_station_id !== '') {
            this.log.warn(
                'Both WMO station ID and DWD station ID are set. Using DWD station ID for location identification.',
            );
            this.config.wmo_station = ''; // Clear WMO station ID if DWD station ID is set
        }
        this.posId = this.config.dwd_station_id
            ? `dwd_station_id=${this.config.dwd_station_id}`
            : this.config.wmo_station == ''
              ? `lat=${this.config.position.split(',')[0]}&lon=${this.config.position.split(',')[1]}&`
              : `wmo_station_id=${this.config.wmo_station}`;
        if (
            !this.config.position ||
            typeof this.config.position !== 'string' ||
            this.config.position.split(',').length !== 2 ||
            !this.config.position.split(',').every(coord => !isNaN(parseFloat(coord)))
        ) {
            // A valid "latitude,longitude" position is required even when a station ID is used:
            // suncalc needs the coordinates for sunrise/sunset (day/night aggregation, PV estimate).
            // Without two parseable coordinates suncalc returns Invalid Date, which previously left
            // all daily.XX.day.* states null/0 instead of failing visibly.
            this.log.error(
                'Position must be set as "latitude,longitude" (e.g. "52.52,13.40") in the adapter settings.',
            );
            return;
        }
        if (this.config.panels == undefined || !Array.isArray(this.config.panels)) {
            this.config.panels = [];
        }
        if (this.config.hours == undefined || this.config.hours < 0 || this.config.hours > 48) {
            this.log.warn(`Invalid hours to display: ${this.config.hours}. Using default value of 24 hours.`);
            this.config.hours = 24; // Default to 24 hours if invalid
        }
        if (this.config.forecastDays == undefined || this.config.forecastDays < 1 || this.config.forecastDays > 10) {
            this.config.forecastDays = 7;
        }
        // Ensure hourlyForecastDays is between 0 and forecastDays
        this.config.hourlyForecastDays = Math.max(
            Math.min(this.config.hourlyForecastDays ?? 0, this.config.forecastDays ?? 0),
            0,
        );

        // Remove surplus daily.XX subfolders if forecastDays was reduced, and
        // remove surplus daily.XX.hourly subfolders if hourlyForecastDays was reduced
        if (this.config.createDaily) {
            for (let day = 0; day < 10; day++) {
                const dayKey = day.toString().padStart(2, '0');
                if (day >= this.config.forecastDays) {
                    // Entire day folder is surplus
                    if (await this.getObjectAsync(`daily.${dayKey}`)) {
                        await this.delObjectAsync(`daily.${dayKey}`, { recursive: true });
                    }
                } else if (day >= this.config.hourlyForecastDays) {
                    // Day folder stays, but nested hourly subfolder must be removed
                    if (await this.getObjectAsync(`daily.${dayKey}.hourly`)) {
                        await this.delObjectAsync(`daily.${dayKey}.hourly`, { recursive: true });
                    }
                }
            }
        }

        if (
            this.config.pollInterval == undefined ||
            this.config.pollInterval < 1 ||
            this.config.pollInterval >= 2 ** 31 / (60000 * 60)
        ) {
            this.log.warn(`Invalid poll interval: ${this.config.pollInterval}. Using default value of 12 hour.`);
            this.config.pollInterval = 12; // Default to 1 hour if invalid
        }
        if (
            this.config.pollIntervalCurrently == undefined ||
            this.config.pollIntervalCurrently < 10 ||
            this.config.pollIntervalCurrently >= 2 ** 31 / 60000
        ) {
            this.log.warn(
                `Invalid poll interval currently: ${this.config.pollIntervalCurrently}. Using default value of 30 minute.`,
            );
            this.config.pollIntervalCurrently = 60; // Default to 1 minute if invalid
        }

        if (this.config.maxDistance == undefined || this.config.maxDistance < 1000) {
            this.log.warn(`Invalid max distance: ${this.config.maxDistance}. Using default value of 50000 meters.`);
            this.config.maxDistance = 50000; // Default to 50 km if invalid
        }

        if (
            this.config.pollIntervalRadar == undefined ||
            this.config.pollIntervalRadar < 5 ||
            this.config.pollIntervalRadar >= 2 ** 31 / 60000
        ) {
            this.log.warn(
                `Invalid poll interval radar: ${this.config.pollIntervalRadar}. Using default value of 10 minutes.`,
            );
            this.config.pollIntervalRadar = 10; // Default to 10 minutes if invalid
        }

        // Ensure radar interval is divisible by 5
        if (this.config.pollIntervalRadar % 5 !== 0) {
            const adjusted = Math.round(this.config.pollIntervalRadar / 5) * 5;
            this.log.warn(
                `Radar poll interval must be divisible by 5. Adjusting from ${this.config.pollIntervalRadar} to ${adjusted} minutes.`,
            );
            this.config.pollIntervalRadar = adjusted;
        }

        // Validate radar distance (max 50km)
        if (
            this.config.radarDistance == undefined ||
            this.config.radarDistance < 400 ||
            this.config.radarDistance > 50000
        ) {
            this.log.warn(
                `Invalid radar distance: ${this.config.radarDistance}. Using default value of 2000 meters (2 km).`,
            );
            this.config.radarDistance = 2000; // Default to 2 km if invalid
        }

        if (this.config.createCurrently) {
            await this.delay(3000); // Wait for 1 second to ensure the adapter is ready
            await this.weatherCurrentlyLoop();
        }
        if (this.config.createHourly) {
            await this.delay(3000);
            await this.weatherHourlyLoop();
        }
        if (this.config.createDaily) {
            await this.delay(3000);
            await this.weatherDailyLoop();
        }
        if (this.config.createRadar) {
            await this.delay(3000);
            await this.weatherRadarLoop();
        }
        this.log.info(
            `Adapter started with configuration: Position: ${this.config.position}, WMO Station ID: ${this.config.wmo_station}, DWD Station ID: ${this.config.dwd_station_id}, ${this.config.createCurrently ? `Currently data enabled. Poll interval: ${this.config.pollIntervalCurrently} minutes` : 'Currently data disabled'} - ${this.config.createHourly ? `Hourly data enabled. Poll interval: ${this.config.pollInterval} hours, ${this.config.hours} hours ahead` : 'Hourly data disabled'} - ${this.config.createDaily ? `Daily forecast: ${this.config.forecastDays} days, nested hourly for ${this.config.hourlyForecastDays} days` : 'Daily forecast disabled'} - ${this.config.createDaily ? (this.config.createDailyCustomInterval ? `Daily data enabled. Custom interval: every ${this.config.createDailyCustomInterval}h` : 'Daily data enabled. Scheduled at 05:00, 18:00 and 00:00') : 'Daily data disabled'} - ${this.config.createRadar ? `Radar data enabled. Poll interval: ${this.config.pollIntervalRadar} minutes` : 'Radar data disabled'}. Max distance: ${this.config.maxDistance} meters.`,
        );
        this.log.info(
            `Using ${this.config.dwd_station_id ? `DWD Station ID: ${this.config.dwd_station_id}` : `${this.config.wmo_station ? `WMO Station ID: ${this.config.wmo_station}` : `Position: ${this.config.position} with max distance: ${this.config.maxDistance} meters`}`}`,
        );
    }

    /**
     * Manages the daily weather data update loop
     * Schedules updates at specific times: 5:00, 18:00, and midnight with random delay
     */
    async weatherDailyLoop(): Promise<void> {
        if (this.weatherTimeout[2]) {
            this.clearTimeout(this.weatherTimeout[2]);
        }
        const success = await this.weatherDailyUpdate();
        let loopTime: number;
        if (success) {
            this.dailyFailureCount = 0;
            loopTime = this.getNextDailyUpdateTime(Date.now()) + 30000 + Math.ceil(Math.random() * 30000) - Date.now();
            loopTime = Math.max(loopTime, 15 * 60000); // Ensure minimum interval of 15 minutes
        } else {
            loopTime =
                DAILY_RETRY_DELAYS_MS[Math.min(this.dailyFailureCount, DAILY_RETRY_DELAYS_MS.length - 1)] +
                Math.ceil(Math.random() * 30000);
            this.dailyFailureCount++;
            this.log.info(`Daily weather update failed, retrying in ${Math.round(loopTime / 60000)} minutes.`);
        }
        this.weatherTimeout[2] = this.setTimeout(() => {
            void this.weatherDailyLoop();
        }, loopTime);
    }

    /**
     * Returns the next regular slot for the daily update after `now`:
     * 5:00, 18:00 and midnight - or every createDailyCustomInterval hours (aligned to full hours,
     * capped at midnight) if configured.
     *
     * @param now current time in epoch milliseconds
     * @returns epoch milliseconds of the next slot
     */
    getNextDailyUpdateTime(now: number): number {
        const hour = this.zonedTime.parts(now).hour;
        if (this.config.createDailyCustomInterval) {
            return this.zonedTime.atHour(now, Math.min(hour + this.config.createDailyCustomInterval, 24));
        }
        if (hour < 5) {
            return this.zonedTime.atHour(now, 5);
        }
        if (hour < 18) {
            return this.zonedTime.atHour(now, 18);
        }
        return this.zonedTime.startOfDay(now, 1);
    }

    /**
     * Fetches and processes daily weather forecast data from BrightSky API
     * Retrieves weather data for the configured number of forecast days (see forecastDays config)
     * and creates aggregated daily values. For the first hourlyForecastDays days, also stores
     * raw hourly data nested under daily.XX.hourly.
     */
    async weatherDailyUpdate(): Promise<boolean> {
        const now = Date.now();
        const startTime = new Date(this.zonedTime.startOfDay(now)).toISOString();
        // Ensure the date range covers exactly forecastDays days including today
        const forecastDaysCount = this.config.forecastDays || 0;
        const daysToAdd = Math.max(0, forecastDaysCount - 1);
        const endTime = new Date(this.zonedTime.startOfDay(now, daysToAdd + 1) - 1).toISOString();
        try {
            const response = await this.fetch(
                `${this.apiBaseUrl}/weather?${this.posId}&max_dist=${this.config.maxDistance}&date=${startTime}&last_date=${endTime}`,
            );
            this.log.debug(
                `${this.apiBaseUrl}/weather?lat=${this.config.position.split(',')[0]}&lon=${this.config.position.split(',')[1]}&max_dist=${this.config.maxDistance}&date=${startTime}&last_date=${endTime}`,
            );
            if (response.status !== 200) {
                throw this.createHttpError('daily weather data', response);
            }
            const result = { data: await response.json() } as {
                data: { weather: BrightskyWeather[]; sources: any[] } | null;
            };
            if (result.data) {
                this.log.debug(`Daily weather data fetched successfully: ${JSON.stringify(result.data)}`);
                if (result.data.weather && Array.isArray(result.data.weather)) {
                    const weatherArr: Record<string, (string | number | null)[]>[] = [];
                    const resultArr: Partial<BrightskyDailyData>[] = [];
                    const rawHourlyByDay: BrightskyWeather[][] = [];
                    for (const item of result.data.weather as BrightskyWeather[]) {
                        if (!item) {
                            continue; // Skip if item is null or undefined
                        }

                        // Calculate apparent temperature for each hourly item
                        item.apparent_temperature = this.calculateApparentTemperature(
                            item.temperature,
                            item.wind_speed,
                            item.relative_humidity,
                        );

                        // Calendar day relative to today - not a 24 h division, days with a DST switch
                        // have 23 or 25 hours
                        const day = this.zonedTime.dayIndex(item.timestamp, now);
                        if (day < 0 || day > daysToAdd) {
                            continue; // outside of the requested days
                        }
                        if (weatherArr[day] === undefined) {
                            weatherArr[day] = {};
                        }
                        if (day < this.config.hourlyForecastDays) {
                            if (rawHourlyByDay[day] === undefined) {
                                rawHourlyByDay[day] = [];
                            }
                            // Strip the API metadata field before storing hourly items
                            const { fallback_source_ids: _ignored, ...itemFiltered } = item;
                            // Add time label (HH:MM) in the configured (or system) time zone
                            let timeLabel: string | undefined;
                            if (item.timestamp) {
                                timeLabel = this.zonedTime.timeLabel(item.timestamp);
                            }
                            const hourlyItem = {
                                _label: timeLabel,
                                ...itemFiltered,
                            } as BrightskyWeather;
                            rawHourlyByDay[day].push(hourlyItem);
                        }
                        for (const key of Object.keys(item)) {
                            if (key === 'fallback_source_ids') {
                                continue; // skip API metadata field, not a weather data point
                            }
                            if (weatherArr[day][key] === undefined) {
                                weatherArr[day][key] = [];
                            }
                            const k = key as keyof BrightskyWeather;
                            weatherArr[day][key].push((item[k] as string | number | null | undefined) ?? null);
                        }
                    }
                    for (let i = 0; i < weatherArr.length; i++) {
                        if (weatherArr[i] === undefined) {
                            break; // a gap in the data - stop here so daily.XX stays aligned with the day index
                        }
                        this.log.debug(`Processing daily data for day ${i}: ${JSON.stringify(weatherArr[i])}`);
                        const dailyData: Partial<BrightskyDailyData> = this.aggregateWeatherValues(weatherArr[i], {
                            timestamp: 'middle',
                            avgMinCount: 6,
                            integerRoundKeys: new Set([
                                'relative_humidity',
                                'cloud_cover',
                                'visibility',
                                'wind_direction',
                                'wind_gust_direction',
                                'pressure_msl',
                            ]),
                            computeSolarEstimate: true,
                            emitConditionUI: true,
                        }) as Partial<BrightskyDailyData>;

                        // Calculate sunrise/sunset based on day index, not timestamp, to avoid timezone issues
                        const targetDate = new Date(this.zonedTime.atHour(now, 12, i));
                        const times = this.getSunTimes(
                            targetDate,
                            parseFloat(this.config.position.split(',')[0]),
                            parseFloat(this.config.position.split(',')[1]),
                        );
                        // On polar days there is no sunrise/sunset, so leave the states untouched
                        // instead of persisting substitute timestamps.
                        if (times.hasSunTimes) {
                            dailyData.sunset = times.sunset.getTime();
                            dailyData.sunrise = times.sunrise.getTime();
                        }

                        // Twilight, day/night length, moon times and moon phase for the local calendar day
                        const astronomy = calculateAstronomyData(
                            targetDate,
                            parseFloat(this.config.position.split(',')[0]),
                            parseFloat(this.config.position.split(',')[1]),
                            getUtcOffsetMinutes(this.zonedTime.timeZone, targetDate),
                        );
                        Object.assign(dailyData, astronomy, {
                            moon_phase_text: this.library.getTranslation(astronomy.moon_phase_text),
                        });

                        // Add weekday names in system language
                        const date = new Date(dailyData.timestamp as string);
                        const systemLanguage = this.library.getLocalLanguage();
                        dailyData.dayName_short = this.zonedTime.format(date, systemLanguage, { weekday: 'short' });
                        dailyData.dayName_long = this.zonedTime.format(date, systemLanguage, { weekday: 'long' });

                        // Calculate day and night data
                        const { dayData, nightData } = this.calculateDayNightData(
                            weatherArr[i],
                            times.sunrise,
                            times.sunset,
                        );
                        dailyData.day = dayData;
                        dailyData.night = nightData;

                        if (i < this.config.hourlyForecastDays && rawHourlyByDay[i] !== undefined) {
                            dailyData.hourly = rawHourlyByDay[i];
                        }
                        resultArr.push(dailyData);
                    }

                    await this.library.writeFromJson('daily.r', 'weather.daily', genericStateObjects, resultArr, true);

                    await this.setState('info.connection', true, true);
                    return true;
                }
            }
            this.log.warn('Daily weather data response contained no weather data.');
            return false;
        } catch (error: any) {
            this.handleFetchError(error);
            await this.setState('info.connection', false, true);
            return false;
        }
    }

    /**
     * Returns sunrise and sunset for the solar day of the given date and position.
     * suncalc returns `null` for both on days where the sun never crosses the horizon
     * (polar day/night). In that case substitute values that keep the day/night logic
     * working: a polar day counts as daytime from start to end, a polar night never
     * counts as daytime.
     *
     * @param date Date to calculate for
     * @param lat Latitude
     * @param lon Longitude
     * @returns sunrise/sunset and whether the sun actually rises and sets on that day
     */
    getSunTimes(date: Date, lat: number, lon: number): { sunrise: Date; sunset: Date; hasSunTimes: boolean } {
        const times = suncalc.getTimes(date, lat, lon);
        if (times.sunrise && times.sunset && !isNaN(times.sunrise.getTime()) && !isNaN(times.sunset.getTime())) {
            return { sunrise: times.sunrise, sunset: times.sunset, hasSunTimes: true };
        }
        const dayStart = new Date(this.zonedTime.startOfDay(date));
        const dayEnd = new Date(this.zonedTime.startOfDay(date, 1) - 1);
        // Polar day: the whole day is daytime. Polar night: sunrise after sunset, so no hour matches.
        return times.alwaysUp
            ? { sunrise: dayStart, sunset: dayEnd, hasSunTimes: false }
            : { sunrise: dayEnd, sunset: dayStart, hasSunTimes: false };
    }

    /**
     * Creates an Error that carries the HTTP status of a failed API response.
     * The status property marks it as an HTTP error for handleFetchError, which then logs
     * it without a stack trace - and only as a warning if the status is a temporary one.
     *
     * @param context Description of the failed request, e.g. 'current weather data'
     * @param response The failed response
     * @returns Error carrying the HTTP status
     */
    createHttpError(context: string, response: Response): Error & { status: number } {
        const error = new Error(`Error fetching ${context}: ${response.status} ${response.statusText}`) as Error & {
            status: number;
        };
        error.status = response.status;
        return error;
    }

    /**
     * Extracts the underlying network error code from an error.
     * undici wraps connection problems into a plain `TypeError: fetch failed` and puts the
     * real reason into `cause` - which in turn can be an AggregateError holding one error
     * per resolved address, so the code has to be searched for recursively.
     *
     * @param error The caught error
     * @param depth Recursion guard
     * @returns The first network error code found, if any
     */
    getErrorCode(error: any, depth: number = 0): string | undefined {
        if (!error || typeof error !== 'object' || depth > 3) {
            return undefined;
        }
        if (typeof error.code === 'string') {
            return error.code;
        }
        if (Array.isArray(error.errors)) {
            for (const inner of error.errors) {
                const code = this.getErrorCode(inner, depth + 1);
                if (code) {
                    return code;
                }
            }
        }
        return this.getErrorCode(error.cause, depth + 1);
    }

    /**
     * Checks whether an error is a temporary problem (server side HTTP error or network hiccup)
     * that will most likely be gone at the next poll and therefore does not deserve an error log.
     *
     * @param error The caught error
     * @returns true if the error is considered temporary
     */
    isTransientError(error: any): boolean {
        if (error && typeof error.status === 'number' && RETRYABLE_HTTP_STATUS.has(error.status)) {
            return true;
        }
        const code = this.getErrorCode(error);
        return code !== undefined && RETRYABLE_NETWORK_CODES.has(code);
    }

    handleFetchError(error: any): void {
        if (error.name !== 'AbortError') {
            // Temporary upstream problems are logged as warnings - they are not adapter bugs
            const log = this.isTransientError(error) ? this.log.warn.bind(this.log) : this.log.error.bind(this.log);
            // Detailed error logging
            const errorDetails: string[] = [];
            if (error instanceof Error) {
                let isHttpError = typeof (error as any).status === 'number';
                errorDetails.push(`  Name: ${error.name}`);
                if ((error as any).status) {
                    errorDetails.push(`  HTTP Status: ${(error as any).status}`);
                }
                const code = this.getErrorCode(error);
                if (code !== undefined) {
                    isHttpError = true;
                    errorDetails.push(`  code: ${code}`);
                }
                errorDetails.push(`  Message: ${error.message}`);

                // Nur Stack-Trace bei Code-Fehlern ausgeben, nicht bei HTTP-Fehlern
                isHttpError =
                    isHttpError || error.message.includes('HTTP') || (error as any).status || (error as any).url;
                if (error.stack && !isHttpError) {
                    errorDetails.push(`  Stack: ${error.stack}`);
                }
            } else if (typeof error === 'object' && error !== null) {
                errorDetails.push(`  Type: ${error.constructor?.name || 'Object'}`);
                if (error.status) {
                    errorDetails.push(`  HTTP Status: ${error.status}`);
                }
                if (error.statusText) {
                    errorDetails.push(`  Status Text: ${error.statusText}`);
                }
                if (error.code) {
                    errorDetails.push(`  Error Code: ${error.code}`);
                }
                errorDetails.push(`  Full Error: ${JSON.stringify(error, null, 2)}`);
            } else {
                errorDetails.push(`  Raw Error: ${String(error)}`);
            }

            log(errorDetails.join('\n'));
        }
    }

    /**
     * Manages the hourly weather data update loop
     * Schedules updates based on configured poll interval with random delay
     */
    async weatherHourlyLoop(): Promise<void> {
        if (this.weatherTimeout[1]) {
            this.clearTimeout(this.weatherTimeout[1]);
        }
        await this.weatherHourlyUpdate();
        const loopTime =
            new Date().setHours(new Date().getHours() + this.config.pollInterval, 0, 0) +
            3000 +
            Math.ceil(Math.random() * 5000); // Add a random delay of up to 5 seconds
        this.weatherTimeout[1] = this.setTimeout(
            () => {
                void this.weatherHourlyLoop();
            },
            Math.max(loopTime - Date.now(), 5 * 60_000),
        );
    }

    /**
     * Fetches and processes hourly weather forecast data from BrightSky API
     * Retrieves weather data for the configured number of hours ahead (see hours config)
     */
    async weatherHourlyUpdate(): Promise<void> {
        const startTime = new Date(new Date().setMinutes(0, 0, 0)).toISOString();
        const endTime = new Date(new Date().setHours(new Date().getHours() + this.config.hours, 0, 0, 0)).toISOString();
        try {
            const response = await this.fetch(
                `${this.apiBaseUrl}/weather?${this.posId}&max_dist=${this.config.maxDistance}&date=${startTime}&last_date=${endTime}`,
            );
            if (response.status !== 200) {
                throw this.createHttpError('hourly weather data', response);
            }
            const result = { data: await response.json() } as {
                data: BrightskyHourly | null;
            };
            if (result.data) {
                this.log.debug(`Hourly weather data fetched successfully: ${JSON.stringify(result.data)}`);

                if (result.data.weather && Array.isArray(result.data.weather)) {
                    const coords = this.config.position.split(',').map(parseFloat);
                    for (const item of result.data.weather) {
                        if (!item) {
                            continue; // Skip if item is null or undefined
                        }
                        item.solar_estimate = 0;
                        item.wind_bearing_text = this.getWindBearingText(item.wind_direction ?? undefined);
                        // Determine day/night for this hour
                        const t = new Date(item.timestamp);
                        const { sunrise, sunset } = this.getSunTimes(t, coords[0], coords[1]);
                        const isDayTime = t >= sunrise && t <= sunset;
                        // Icons for hourly
                        const iconsHour = this.pickHourlyWeatherIcon({
                            condition: item.condition,
                            wind_speed: item.wind_speed,
                            cloud_cover: item.cloud_cover,
                            day: isDayTime,
                            precipitation_probability: item.precipitation_probability,
                        });
                        (item as any).icon_special = iconsHour.mdi;
                        (item as any).iconUrl = iconsHour.url;

                        // Calculate apparent temperature (feels like)
                        item.apparent_temperature = this.calculateApparentTemperature(
                            item.temperature,
                            item.wind_speed,
                            item.relative_humidity,
                        );

                        // Translated condition text (German/system language), same mapping as daily
                        item.conditionUI = this.translateCondition(item.condition);

                        if (
                            this.config.position.split(',').length === 2 &&
                            this.config.panels.length > 0 &&
                            item.solar
                        ) {
                            item.solar_estimate = this.estimatePVEnergyForHour(
                                item.solar ?? 0,
                                item.timestamp,
                                {
                                    lat: parseFloat(this.config.position.split(',')[0]),
                                    lon: parseFloat(this.config.position.split(',')[1]),
                                },
                                this.config.panels,
                            );
                            if (item.solar_estimate) {
                                item.solar_estimate = Math.round(item.solar_estimate * 1000) / 1000;
                            }
                        }
                    }
                    // Strip fallback_source_ids (API metadata, not relevant for home automation)
                    const weatherData = result.data.weather.map(({ fallback_source_ids: _ignored, ...item }) => item);
                    await this.library.writeFromJson(
                        'hourly.r',
                        'weather.hourly',
                        genericStateObjects,
                        weatherData,
                        true,
                    );
                    await this.library.writedp(
                        'hourly.sources',
                        undefined,
                        genericStateObjects.weather.sources._channel,
                    );
                    await this.library.writeFromJson(
                        'hourly.sources.r',
                        'weather.sources',
                        genericStateObjects,
                        result.data.sources,
                        true,
                    );
                    await this.setState('info.connection', true, true);
                }
            }
        } catch (error) {
            this.handleFetchError(error);
            await this.setState('info.connection', false, true);
        }
    }

    /**
     * Manages the current weather data update loop
     * Automatically adjusts polling interval around sunrise/sunset times
     */
    async weatherCurrentlyLoop(): Promise<void> {
        if (this.weatherTimeout[0]) {
            this.clearTimeout(this.weatherTimeout[0]);
        }
        await this.weatherCurrentlyUpdate();

        let nextInterval = this.config.pollIntervalCurrently * 60000 + Math.ceil(Math.random() * 8000);

        const coords = this.config.position.split(',').map(parseFloat);
        const { sunrise, sunset, hasSunTimes } = this.getSunTimes(new Date(), coords[0], coords[1]);

        const now = Date.now();
        // Without a real sunrise/sunset (polar day/night) there is nothing to align the poll to
        if (hasSunTimes) {
            const testTime = now > sunset.getTime() ? sunrise : now > sunrise.getTime() ? sunset : sunrise;

            if (now + nextInterval > testTime.getTime() && testTime.getTime() > now) {
                nextInterval = testTime.getTime() - now + 30000 + Math.ceil(Math.random() * 5000);
            }
        }
        nextInterval = Math.max(nextInterval, 60000); // Ensure minimum interval of 1 minute

        this.weatherTimeout[0] = this.setTimeout(() => {
            void this.weatherCurrentlyLoop();
        }, nextInterval);
    }

    /**
     * Fetches the raw current_weather response from the BrightSky API.
     *
     * With a configured DWD/WMO station, Bright Sky does not fill parameters the station
     * does not measure (condition, cloud_cover, visibility, ...) from neighbouring stations
     * and defaults the icon to "clear-day" (issue #154). Querying by the station's own
     * coordinates keeps the station as primary source but lets Bright Sky fill missing
     * values via fallback stations. The coordinates are resolved once from the sources of
     * a station-id request and cached; if that fails, the station-id response is used as is.
     *
     * @returns parsed JSON response of the current_weather endpoint
     */
    async fetchCurrentWeatherData(): Promise<any> {
        // stationFallback: undefined (configurations from older versions) counts as enabled
        const useStationFallback =
            !!(this.config.dwd_station_id || this.config.wmo_station) && this.config.stationFallback !== false;
        if (useStationFallback && this.stationCoords) {
            const filled = await this.fetchCurrentWeatherByUrl(
                `${this.apiBaseUrl}/current_weather?lat=${this.stationCoords.lat}&lon=${this.stationCoords.lon}&max_dist=${this.config.maxDistance}`,
            );
            this.logStationFallbackOnce(filled);
            return filled;
        }
        const data = await this.fetchCurrentWeatherByUrl(
            `${this.apiBaseUrl}/current_weather?${this.posId}&max_dist=${this.config.maxDistance}`,
        );
        if (!useStationFallback) {
            return data;
        }
        const coords = this.getStationCoordsFromResponse(data);
        if (!coords) {
            this.log.debug(
                'Could not resolve station coordinates for current weather - using station ID query without fallback stations.',
            );
            return data;
        }
        this.stationCoords = coords;
        this.log.debug(
            `Resolved station coordinates for current weather: lat=${coords.lat}, lon=${coords.lon}. Using them to allow fallback stations for missing values.`,
        );
        try {
            const filled = await this.fetchCurrentWeatherByUrl(
                `${this.apiBaseUrl}/current_weather?lat=${coords.lat}&lon=${coords.lon}&max_dist=${this.config.maxDistance}`,
            );
            const primaryId = filled?.weather?.source_id;
            const stationIds = (data?.sources ?? []).map((source: any) => source?.id);
            if (primaryId != null && !stationIds.includes(primaryId)) {
                this.log.debug(
                    `Primary source ${primaryId} of the coordinate query is not the configured station (${stationIds.join(', ')}).`,
                );
            }
            this.logStationFallbackOnce(filled);
            return filled;
        } catch (error) {
            this.log.debug(
                `Current weather query by station coordinates failed, using station ID response: ${String(error)}`,
            );
            return data;
        }
    }

    /**
     * Logs once per adapter start (info level) which current weather values of the configured
     * station were filled from other stations, with name, ID and distance of those stations.
     * Users who configure a station should know that not every value is measured there.
     *
     * @param data parsed current_weather response of the coordinate query
     */
    logStationFallbackOnce(data: any): void {
        if (this.stationFallbackLogged) {
            return;
        }
        const fallback: Record<string, unknown> = data?.weather?.fallback_source_ids ?? {};
        const keys = Object.keys(fallback);
        if (keys.length === 0) {
            return;
        }
        this.stationFallbackLogged = true;
        const sources: any[] = Array.isArray(data?.sources) ? data.sources : [];
        const fieldsBySource = new Map<unknown, string[]>();
        for (const key of keys.sort()) {
            const id = fallback[key];
            fieldsBySource.set(id, [...(fieldsBySource.get(id) ?? []), key]);
        }
        const primary = sources.find(source => source?.id === data?.weather?.source_id);
        const describe = (source: any, id: unknown, withDistance = true): string => {
            if (!source) {
                return `source ${String(id)}`;
            }
            const stationId = source.dwd_station_id || source.wmo_station_id || source.id;
            const distance =
                withDistance && typeof source.distance === 'number'
                    ? `, ${(source.distance / 1000).toFixed(1)} km away`
                    : '';
            return `${source.station_name ?? 'unknown'} (${stationId}${distance})`;
        };
        const parts = [...fieldsBySource.entries()].map(
            ([id, fields]) =>
                `${describe(
                    sources.find(source => source?.id === id),
                    id,
                )}: ${fields.join(', ')}`,
        );
        this.log.info(
            `Current weather: station ${describe(primary, data?.weather?.source_id, false)} does not provide all values. ` +
                `Missing values are taken from other stations within ${this.config.maxDistance / 1000} km - ${parts.join('; ')}. ` +
                `This message is logged once per adapter start.`,
        );
    }

    /**
     * Fetches a current_weather URL and returns the parsed JSON.
     *
     * @param url full request URL
     * @returns parsed JSON response
     */
    async fetchCurrentWeatherByUrl(url: string): Promise<any> {
        const response = await this.fetch(url);
        if (response.status !== 200) {
            throw this.createHttpError('current weather data', response);
        }
        return response.json();
    }

    /**
     * Extracts the coordinates of the primary source from a current_weather response.
     * Prefers the source matching weather.source_id, falls back to the first source.
     *
     * @param data parsed current_weather response
     * @returns coordinates or null if not available
     */
    getStationCoordsFromResponse(data: any): { lat: number; lon: number } | null {
        const sources: any[] = Array.isArray(data?.sources) ? data.sources : [];
        const source = sources.find(s => s?.id === data?.weather?.source_id) ?? sources[0];
        const lat = source?.lat;
        const lon = source?.lon;
        if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
            return null;
        }
        return { lat, lon };
    }

    /**
     * Fetches and processes current weather data from BrightSky API
     * Updates current weather states with latest observations
     */
    async weatherCurrentlyUpdate(): Promise<void> {
        try {
            const result = { data: await this.fetchCurrentWeatherData() } as any;
            if (result.data) {
                this.log.debug(`Currently weather data fetched successfully: ${JSON.stringify(result.data)}`);
                if (result.data.weather) {
                    const weather = result.data.weather as BrightskyCurrently;
                    weather.wind_bearing_text = this.getWindBearingText(weather.wind_direction_10 ?? undefined);
                    weather.wind_force = this.getBeaufortScale(weather.wind_speed_10);
                    weather.wind_force_desc = this.getBeaufortDescription(weather.wind_force);

                    const coords = this.config.position.split(',').map(parseFloat);
                    const { sunrise, sunset } = this.getSunTimes(new Date(), coords[0], coords[1]);
                    const now = new Date();
                    const isDayTime = now >= sunrise && now <= sunset;

                    const iconsNow = this.pickHourlyWeatherIcon({
                        condition: weather.condition,
                        wind_speed: weather.wind_speed_10,
                        cloud_cover: weather.cloud_cover,
                        day: isDayTime,
                    });
                    weather.icon_special = iconsNow.mdi;
                    weather.iconUrl = iconsNow.url;

                    // Calculate apparent temperature (feels like)
                    weather.apparent_temperature = this.calculateApparentTemperature(
                        weather.temperature,
                        weather.wind_speed_10,
                        weather.relative_humidity,
                    );

                    // Translated condition text (German/system language), same mapping as daily
                    weather.conditionUI = this.translateCondition(weather.condition);

                    await this.library.writeFromJson('current', 'weather.current', genericStateObjects, weather, true);
                    await this.library.writedp(
                        'current.sources',
                        undefined,
                        genericStateObjects.weather.sources._channel,
                    );
                    await this.library.writeFromJson(
                        'current.sources.r',
                        'weather.sources',
                        genericStateObjects,
                        result.data.sources,
                        true,
                    );
                    await this.setState('info.connection', true, true);
                }
            }
        } catch (error) {
            this.handleFetchError(error);
            await this.setState('info.connection', false, true);
        }
    }

    /**
     * Manages the radar data update loop
     * Schedules updates based on configured radar poll interval
     */
    async weatherRadarLoop(): Promise<void> {
        if (this.weatherTimeout[3]) {
            this.clearTimeout(this.weatherTimeout[3]);
        }
        await this.weatherRadarUpdate();

        // Calculate next interval: configured minutes + 10s + random 0-5s
        let nextInterval = this.config.pollIntervalRadar * 60000 + 10000 + Math.ceil(Math.random() * 5000);
        nextInterval = Math.max(nextInterval, 3 * 60000);
        this.weatherTimeout[3] = this.setTimeout(() => {
            void this.weatherRadarLoop();
        }, nextInterval);
    }

    /**
     * Fetches and processes radar precipitation data from BrightSky API
     * Updates radar states with precipitation measurements and forecasts
     *
     * API Documentation: https://brightsky.dev/docs/#/operations/getRadar
     * OpenAPI Spec: https://api.brightsky.dev/openapi.json
     *
     * The 'distance' parameter defines how far the data extends to each side of the center point.
     * For example, distance=10000 (10km) creates a square area of ~20km × 20km total.
     */
    async weatherRadarUpdate(): Promise<void> {
        try {
            const coords = this.config.position.split(',').map(parseFloat);
            const now = new Date();
            const twoHoursLater = new Date(now.getTime() + 2 * 60 * 60 * 1000);

            // Format date for API (ISO 8601)
            const dateParam = now.toISOString();

            const response = await this.fetch(
                `${this.apiBaseUrl}/radar?lat=${coords[0]}&lon=${coords[1]}&distance=${this.config.radarDistance}&date=${dateParam}&format=plain`,
            );

            if (response.status !== 200) {
                throw this.createHttpError('radar data', response);
            }

            const result = (await response.json()) as BrightskyRadarResponse;

            if (result && result.radar && Array.isArray(result.radar)) {
                this.log.debug(`Radar data fetched successfully: ${result.radar.length} items`);

                // Filter data for now to +2 hours
                const filteredRadar = result.radar.filter(item => {
                    const itemTime = new Date(item.timestamp);
                    return itemTime >= now && itemTime <= twoHoursLater;
                });

                // Store raw radar data for cumulative calculations
                this.rawRadarData = filteredRadar;

                // Store radar data with forecast metadata
                const fetchTime = now.toISOString();
                this.radarData = filteredRadar.map(item => {
                    // Collect all precipitation values from 2D array
                    // Precipitation values from the API (item.precipitation_5) are in 0.01mm per 5 minutes, convert to mm by dividing by 100
                    const values: number[] = [];

                    if (Array.isArray(item.precipitation_5)) {
                        for (const row of item.precipitation_5) {
                            if (Array.isArray(row)) {
                                for (const value of row) {
                                    if (typeof value === 'number') {
                                        const convertedValue = value / 100; // Convert from 0.01mm to mm
                                        values.push(convertedValue);
                                    }
                                }
                            }
                        }
                    }

                    // Calculate statistics
                    let avg = 0;
                    let min = 0;
                    let max = 0;
                    let median = 0;

                    if (values.length > 0) {
                        // Average
                        const sum = values.reduce((acc, val) => acc + val, 0);
                        avg = sum / values.length;

                        // Min and Max
                        min = Math.min(...values);
                        max = Math.max(...values);

                        // Median
                        const sorted = [...values].sort((a, b) => a - b);
                        const mid = Math.floor(sorted.length / 2);
                        median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
                    }

                    return {
                        timestamp: item.timestamp,
                        source: item.source,
                        precipitation_5: Math.round(avg * 100) / 100, // Round to 2 decimal places
                        precipitation_5_min: Math.round(min * 100) / 100,
                        precipitation_5_max: Math.round(max * 100) / 100,
                        precipitation_5_median: Math.round(median * 100) / 100,
                        forecast_time: fetchTime,
                    };
                });

                // Sort by timestamp to ensure correct order (index 0 = now, index 1 = +5min, etc.)
                this.radarData.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

                // Write initial data
                await this.writeRadarData();

                // Setup rotation if poll interval > 5 minutes
                if (this.config.pollIntervalRadar > 5) {
                    this.setupRadarRotation();
                }

                await this.setState('info.connection', true, true);
            }
        } catch (error) {
            this.handleFetchError(error);
            await this.setState('info.connection', false, true);
        }
    }

    /**
     * Sets up automatic rotation of radar data every 5 minutes
     * Used when poll interval is greater than 5 minutes to maintain continuous data
     */
    private setupRadarRotation(): void {
        // Clear any existing rotation timeout
        if (this.radarRotationTimeout) {
            this.clearTimeout(this.radarRotationTimeout);
        }

        // Set up rotation every 5 minutes
        const rotateRadarData = async (): Promise<void> => {
            if (this.radarData.length === 0) {
                return;
            }

            // Remove the first item (oldest)
            this.radarData.shift();

            // Add a placeholder at the end to clear outdated values
            // This ensures all time slots get updated properly
            if (this.radarData.length > 0) {
                const lastItem = this.radarData[this.radarData.length - 1];
                const lastTime = new Date(lastItem.timestamp);
                const nextTime = new Date(lastTime.getTime() + 5 * 60 * 1000); // +5 minutes

                this.radarData.push({
                    timestamp: nextTime.toISOString(),
                    source: lastItem.source,
                    precipitation_5: -1, // Placeholder value
                    precipitation_5_min: -1,
                    precipitation_5_max: -1,
                    precipitation_5_median: -1,
                    forecast_time: lastItem.forecast_time,
                });
            }

            // Write rotated data
            await this.writeRadarData();

            // Schedule next rotation
            if (this.radarData.length > 0) {
                this.radarRotationTimeout = this.setTimeout(
                    () => {
                        void rotateRadarData();
                    },
                    5 * 60 * 1000,
                ); // 5 minutes
            }
        };

        // Schedule first rotation in 5 minutes
        this.radarRotationTimeout = this.setTimeout(
            () => {
                void rotateRadarData();
            },
            5 * 60 * 1000,
        );
    }

    /**
     * Writes radar data to ioBroker states
     * Creates detailed time-based states if createRadarData is enabled
     */
    private async writeRadarData(): Promise<void> {
        // Only write detailed radar data if createRadarData is enabled
        if (this.config.createRadarData) {
            // Create folders named 0, 5, 10, 15, etc. for each 5-minute interval
            const dataToWrite: any[] = [];

            for (let i = 0; i < this.radarData.length; i++) {
                const item = this.radarData[i];
                const minutesOffset = i * 5;
                // Use a zero-padded label for nicer sorting/labels (e.g., "00", "05", "10", ...)
                const indexLabel = minutesOffset.toString().padStart(2, '0');

                dataToWrite.push({
                    _index: indexLabel,
                    ...item,
                });
            }

            if (dataToWrite.length > 0) {
                await this.library.writeFromJson(
                    'radar.data.r',
                    'weather.radar',
                    genericStateObjects,
                    dataToWrite,
                    true,
                );
            }
        }

        // Calculate and write max precipitation forecasts
        await this.writeMaxPrecipitationForecasts();
    }

    /**
     * Calculates and writes maximum precipitation forecasts for various time intervals
     * Analyzes radar data to determine max precipitation in 5, 10, 15, 30, 45, 60, and 90 minute windows
     */
    private async writeMaxPrecipitationForecasts(): Promise<void> {
        const intervals = [5, 10, 15, 30, 45, 60, 90]; // minutes
        const forecasts: { [key: string]: number | null } = {};
        const cumulativeForecasts: { [key: string]: number | null } = {};

        for (const interval of intervals) {
            const numIntervals = Math.ceil(interval / 5); // How many 5-minute intervals to check
            let maxPrecipitation: number | null = null;
            let maxCumulative: number | null = null;

            if (this.radarData.length > 0) {
                // Get maximum precipitation per 5-minute interval from the next N time intervals
                for (let i = 0; i < numIntervals && i < this.radarData.length; i++) {
                    const item = this.radarData[i];
                    if (
                        item.precipitation_5_max !== undefined &&
                        (maxPrecipitation === null || item.precipitation_5_max > maxPrecipitation)
                    ) {
                        maxPrecipitation = item.precipitation_5_max;
                    }
                }
            }

            // Calculate the maximum accumulated precipitation for a single grid cell across this time window.
            // Each radar item is one 5-minute frame; its precipitation_5 array is a purely spatial grid
            // (rows × cols of geographic pixels). We accumulate every cell over time and then take the
            // worst (maximum) cell, so the result is independent of the configured grid size (radarDistance).
            if (this.rawRadarData.length > 0) {
                // Per-cell sums keyed by "row,col"
                const cellSums = new Map<string, number>();

                for (let i = 0; i < numIntervals && i < this.rawRadarData.length; i++) {
                    const item = this.rawRadarData[i];
                    if (!Array.isArray(item.precipitation_5)) {
                        continue;
                    }
                    for (let row = 0; row < item.precipitation_5.length; row++) {
                        const cols = item.precipitation_5[row];
                        if (!Array.isArray(cols)) {
                            continue;
                        }
                        for (let col = 0; col < cols.length; col++) {
                            const value = cols[col];
                            if (typeof value === 'number') {
                                const key = `${row},${col}`;
                                cellSums.set(key, (cellSums.get(key) ?? 0) + value / 100); // Convert from 0.01mm to mm
                            }
                        }
                    }
                }

                if (cellSums.size > 0) {
                    // Find the maximum accumulated cell and round to 2 decimal places
                    maxCumulative = Math.round(Math.max(...cellSums.values()) * 100) / 100;
                }
            }
            const key = interval.toString().padStart(2, '0');
            forecasts[`next_${key}min`] = maxPrecipitation;
            cumulativeForecasts[`next_${key}min_sum`] = maxCumulative;
        }

        // Write forecasts to states
        for (const [key, value] of Object.entries(forecasts)) {
            await this.library.writedp(
                `radar.max_precipitation_forecast.${key}`,
                value,
                genericStateObjects.max_precipitation_forecast[
                    key as keyof typeof genericStateObjects.max_precipitation_forecast
                ],
            );
        }

        // Write cumulative forecasts to states
        for (const [key, value] of Object.entries(cumulativeForecasts)) {
            await this.library.writedp(
                `radar.max_precipitation_forecast.${key}`,
                value,
                genericStateObjects.max_precipitation_forecast[
                    key as keyof typeof genericStateObjects.max_precipitation_forecast
                ],
            );
        }
    }

    /**
     * Converts wind direction in degrees to compass direction text
     *
     * @param windBearing Wind direction in degrees (0-360)
     * @returns Compass direction abbreviation (e.g., "N", "NNE", "NE")
     */
    private getWindBearingText(windBearing: number | undefined): string {
        if (windBearing === undefined) {
            return '';
        }
        const directions = [
            'N',
            'NNE',
            'NE',
            'ENE',
            'E',
            'ESE',
            'SE',
            'SSE',
            'S',
            'SSW',
            'SW',
            'WSW',
            'W',
            'WNW',
            'NW',
            'NNW',
        ];
        const index = Math.round((windBearing % 360) / 22.5) % 16;
        return this.library.getTranslation(directions[index]);
    }

    /**
     * Translates a raw weather condition (e.g. "dry", "rain") into the system language
     * using the same translation logic as the daily forecast (`daily.NN.conditionUI`).
     * Keeps `current`, `hourly` and `daily` consistent by reusing one mapping.
     *
     * @param condition Raw condition value from the BrightSky API (may be null/undefined)
     * @returns Translated condition text; raw value if no translation exists, '' if no condition
     */
    private translateCondition(condition: string | null | undefined): string {
        const c = condition ?? 'unknown';
        return this.library.getTranslation(c.charAt(0).toUpperCase() + c.slice(1));
    }

    /**
     * Converts wind speed in km/h to Beaufort scale (0-12)
     * Based on DWD wind warning scale: https://www.wettergefahren.de/warnungen/windwarnskala.html
     *
     * @param windSpeed Wind speed in km/h
     * @returns Beaufort scale number (0-12)
     */
    private getBeaufortScale(windSpeed: number | undefined | null): number {
        if (windSpeed === undefined || windSpeed === null) {
            return 0;
        }
        // Beaufort scale thresholds in km/h
        if (windSpeed < 1) {
            return 0; // Calm
        }
        if (windSpeed < 6) {
            return 1; // Light air
        }
        if (windSpeed < 12) {
            return 2; // Light breeze
        }
        if (windSpeed < 20) {
            return 3; // Gentle breeze
        }
        if (windSpeed < 29) {
            return 4; // Moderate breeze
        }
        if (windSpeed < 39) {
            return 5; // Fresh breeze
        }
        if (windSpeed < 50) {
            return 6; // Strong breeze
        }
        if (windSpeed < 62) {
            return 7; // Near gale
        }
        if (windSpeed < 75) {
            return 8; // Gale
        }
        if (windSpeed < 89) {
            return 9; // Strong gale
        }
        if (windSpeed < 103) {
            return 10; // Storm
        }
        if (windSpeed < 118) {
            return 11; // Violent storm
        }
        return 12; // Hurricane
    }

    /**
     * Gets the translated description for a Beaufort scale value
     *
     * @param beaufortScale Beaufort scale number (0-12)
     * @returns Translated description of wind force
     */
    private getBeaufortDescription(beaufortScale: number): string {
        const descriptions = [
            'BF0', // Calm
            'BF1', // Light air
            'BF2', // Light breeze
            'BF3', // Gentle breeze
            'BF4', // Moderate breeze
            'BF5', // Fresh breeze
            'BF6', // Strong breeze
            'BF7', // Near gale
            'BF8', // Gale
            'BF9', // Strong gale
            'BF10', // Storm
            'BF11', // Violent storm
            'BF12', // Hurricane
        ];
        return this.library.getTranslation(descriptions[beaufortScale] || 'BF0');
    }

    /**
     * Calculates the apparent temperature (feels like) based on actual temperature, wind speed, and humidity
     * Uses windchill formula for cold conditions and heat index formula for hot conditions
     *
     * Windchill formula (US/Canada, UK):
     * - Applied when temperature < 10°C and wind speed 4.8-177 km/h
     * - Formula: 13.12 + 0.6215*T - 11.37*V^0.16 + 0.3965*T*V^0.16
     *
     * Heat index formula:
     * - Applied when temperature > 26.7°C and humidity > 40%
     * - Formula: -8.784695 + 1.61139411*T + 2.338549*RH - 0.14611605*T*RH - 0.012308094*T²
     *            - 0.016424828*RH² + 0.002211732*T²*RH + 0.00072546*T*RH² - 0.000003582*T²*RH²
     *
     * @param temperature Temperature in °C
     * @param windSpeed Wind speed in km/h
     * @param humidity Relative humidity in percent (0-100)
     * @returns Apparent temperature in °C, rounded to 1 decimal place, or null if parameters invalid
     */
    private calculateApparentTemperature(
        temperature: number | null | undefined,
        windSpeed: number | null | undefined,
        humidity: number | null | undefined,
    ): number | null {
        if (temperature === null || temperature === undefined) {
            return null;
        }

        // Windchill calculation for cold conditions
        if (temperature < 10 && windSpeed !== null && windSpeed !== undefined && windSpeed > 4.8 && windSpeed < 177) {
            const windchill =
                13.12 +
                0.6215 * temperature -
                11.37 * Math.pow(windSpeed, 0.16) +
                0.3965 * temperature * Math.pow(windSpeed, 0.16);
            return Math.round(windchill * 10) / 10;
        }

        // Heat index calculation for hot conditions
        if (temperature > 26.7 && humidity !== null && humidity !== undefined && humidity > 40) {
            // Limit humidity to valid range
            const h = Math.max(0, Math.min(100, humidity));
            const t = temperature;

            const heatIndex =
                -8.784695 +
                1.61139411 * t +
                2.338549 * h -
                0.14611605 * t * h -
                0.012308094 * (t * t) -
                0.016424828 * (h * h) +
                0.002211732 * (t * t) * h +
                0.00072546 * t * (h * h) -
                0.000003582 * (t * t) * (h * h);
            return Math.round(heatIndex * 10) / 10;
        }

        // For moderate conditions, apparent temperature equals actual temperature
        return Math.round(temperature * 10) / 10;
    }

    /**
     * Called when adapter shuts down - cleanup timers and connections
     *
     * @param callback Callback to invoke after cleanup
     */
    private onUnload(callback: () => void): void {
        this.unload = true;

        try {
            for (const timeout of this.weatherTimeout) {
                if (timeout) {
                    this.clearTimeout(timeout);
                }
            }
            if (this.radarRotationTimeout) {
                this.clearTimeout(this.radarRotationTimeout);
            }
            if (this.timeoutId) {
                this.clearTimeout(this.timeoutId);
            }
            if (this.controller) {
                this.controller.abort();
                this.controller = null;
            }
        } finally {
            callback();
        }
    }
    /**
     * Pick best fitting weather icon (MDI day variant only) for one aggregated daily bucket.
     * Works directly on hourly values (conditions, wind, precipitation, etc.).
     *
     * @param bucket Aggregated hourly data for one day
     * @param bucket.condition Hourly condition values
     * @param bucket.wind_speed Hourly wind speed values
     * @param bucket.cloud_cover Hourly cloud cover values
     * @param bucket.day If false, night icons will be used; defaults to true
     * @returns Weather icon string (MDI icon name, day variant only)
     */
    pickDailyWeatherIcon(bucket: {
        condition: (string | null | undefined)[];
        wind_speed: (number | null | undefined)[];
        cloud_cover?: (number | null | undefined)[];
        day?: boolean;
    }): { mdi: string; url: string } {
        // --- Konstanten (zentral konfigurierbar) ---
        const T = {
            wind: {
                dangerous: 118.8, // km/h Orkan
                strong: 61.2, // km/h Sturm
                breezy: 35, // km/h böig
            },
            rain: {
                heavy: 0.5, // Anteil für heavy rain
                light: 0.2, // Anteil für light rain
                possibleMin: 0.1, // Anteil für possible rain
                possibleMax: 0.35,
                minCount: 2, // min. Stunden für rain relevant
            },
            drizzle: {
                minCount: 2,
                possibleMin: 0.1,
                possibleMax: 0.35,
            },
            snow: {
                heavy: 0.3,
                possibleMin: 0.1,
                possibleMax: 0.35,
                minCount: 2,
            },
            sleet: {
                heavy: 0.3,
                possibleMin: 0.1,
                possibleMax: 0.35,
                minCount: 2,
            },
            hail: {
                possibleMin: 0.01,
                possibleMax: 0.35,
                minCount: 1,
            },
            fog: {
                present: 0.2,
                possibleMin: 0.1,
                possibleMax: 0.35,
                minCount: 4,
            },
            smoke: {
                present: 0.2,
                possibleMin: 0.1,
                possibleMax: 0.35,
                minCount: 3,
            },
            thunder: {
                partly: 0.1,
                solid: 0.35,
            },
            clouds: {
                cloudy: 70,
                partly: 30,
            },
            bucket: {
                minHours: 1,
                defaultHours: 24,
            },
            defaults: {
                iceDay: 'clear-day',
                iceNight: 'clear-night',
            },
        } as const;

        // --- Helpers ---
        /*const avg = (arr: (number | null | undefined)[]): number => {
            const xs = arr.filter((v): v is number => v != null);
            return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
        };*/
        const median = (arr: (number | null | undefined)[]): number => {
            const xs = arr.filter((v): v is number => v != null).sort((a, b) => a - b);
            if (!xs.length) {
                return 0;
            }
            const mid = Math.floor(xs.length / 2);
            return xs.length % 2 === 0 ? (xs[mid - 1] + xs[mid]) / 2 : xs[mid];
        };
        const maxN = (arr: (number | null | undefined)[]): number => {
            const xs = arr.filter((v): v is number => v != null);
            return xs.length ? Math.max(...xs) : 0;
        };
        const count = (arr: (string | null | undefined)[], labels: string[]): number =>
            arr.filter(v => v != null && labels.includes(v)).length;
        // Typ-spezifische possible-Range-Checks
        const inPossibleRange = (frac: number, min: number, max: number): boolean => frac >= min && frac < max;

        // --- Basiswerte aus dem Bucket ---
        const isDay = bucket.day !== false;
        const hours = Math.max(T.bucket.minHours, bucket.condition.length || T.bucket.defaultHours);
        const medianClouds = bucket.cloud_cover ? median(bucket.cloud_cover) : 0;
        const maxWind = maxN(bucket.wind_speed);

        const thunderCount = count(bucket.condition, ['thunderstorm']);
        const hailCount = count(bucket.condition, ['hail']);
        const snowCount = count(bucket.condition, ['snow']);
        const sleetCount = count(bucket.condition, ['sleet']);
        const drizzleCount = count(bucket.condition, ['drizzle']);
        const rainCount = count(bucket.condition, ['rain']);
        const fogCount = count(bucket.condition, ['fog', 'mist', 'haze']);
        const smokeCount = count(bucket.condition, ['smoke']);

        const rainFrac = (rainCount + drizzleCount) / hours;
        const snowFrac = snowCount / hours;
        const sleetFrac = sleetCount / hours;
        const thunderFrac = thunderCount / hours;
        const hailFrac = hailCount / hours;
        const fogFrac = fogCount / hours;
        const smokeFrac = smokeCount / hours;

        // --- Flags (Thunderstorm separat behandeln) ---
        const hasDangerousWind = maxWind >= T.wind.dangerous;
        const hasStrongWind = maxWind >= T.wind.strong;
        const hasBreezyWind = maxWind >= T.wind.breezy;

        const hasThunderSolid = thunderFrac >= T.thunder.solid;
        const hasThunderPartly = !hasThunderSolid && thunderFrac >= T.thunder.partly;

        const hasHeavyRain = rainFrac >= T.rain.heavy;
        const hasLightRain = !hasHeavyRain && rainFrac >= T.rain.light;
        const hasHeavySnow = snowFrac >= T.snow.heavy;
        const hasSleet = sleetCount >= T.sleet.minCount;
        const hasHail = hailCount >= T.hail.minCount;
        const hasFogPresent = fogFrac >= T.fog.present;
        const hasSmokePresent = smokeFrac >= T.smoke.present;

        // --- MDI Auswahl ---
        const selectMdi = (): string => {
            if (hasDangerousWind) {
                return 'weather-tornado';
            }
            if (hasThunderSolid) {
                return 'weather-lightning';
            }
            if (hasThunderPartly) {
                return 'weather-partly-lightning';
            }
            if (hasHail) {
                return 'weather-hail';
            }
            if (hasHeavySnow) {
                return 'weather-snowy-heavy';
            }
            if (hasSleet) {
                return 'weather-snowy-rainy';
            }
            if (hasHeavyRain) {
                return 'weather-pouring';
            }
            if (hasStrongWind) {
                return 'weather-windy';
            }

            if (hasFogPresent || hasSmokePresent) {
                return 'weather-fog';
            }
            if (hasLightRain) {
                return 'weather-rainy';
            }
            if (medianClouds > T.clouds.cloudy) {
                return 'weather-cloudy';
            }
            if (medianClouds > T.clouds.partly) {
                return isDay ? 'weather-partly-cloudy' : 'weather-night-partly-cloudy';
            }
            if (!isDay) {
                return 'weather-night';
            }

            return 'weather-sunny';
        };

        // --- Icebear Auswahl ---
        const selectIcebear = (): string => {
            const daySuffix = isDay ? 'day' : 'night';
            if (hasDangerousWind) {
                return 'dangerous-wind';
            }

            // Thunderstorm ist speziell: kein "possible"-Handling hier
            if (hasThunderSolid || hasThunderPartly) {
                return 'thunderstorm';
            }

            // Hail
            if (hailCount >= T.hail.minCount) {
                if (inPossibleRange(hailFrac, T.hail.possibleMin, T.hail.possibleMax)) {
                    return `possible-hail-${daySuffix}`;
                }
                return 'hail';
            }

            // Snow
            if (snowCount >= T.snow.minCount) {
                if (snowFrac >= T.snow.heavy) {
                    return 'snow';
                }
            }

            // Sleet
            if (sleetCount >= T.sleet.minCount) {
                if (sleetFrac >= T.sleet.heavy) {
                    return 'sleet';
                }
            }

            // Rain
            if (rainCount >= T.rain.minCount) {
                if (rainFrac >= T.rain.heavy) {
                    return 'rain';
                }
            }

            if (hasStrongWind) {
                return 'wind';
            }
            if (snowCount >= T.snow.minCount) {
                if (inPossibleRange(snowFrac, T.snow.possibleMin, T.snow.possibleMax)) {
                    return `possible-snow-${daySuffix}`;
                }
            }

            // Sleet
            if (sleetCount >= T.sleet.minCount) {
                if (inPossibleRange(sleetFrac, T.sleet.possibleMin, T.sleet.possibleMax)) {
                    return `possible-sleet-${daySuffix}`;
                }
            }
            if (rainCount >= T.rain.minCount) {
                if (inPossibleRange(rainFrac, T.rain.possibleMin, T.rain.possibleMax)) {
                    return `possible-rain-${daySuffix}`;
                }
            }

            // Drizzle
            if (drizzleCount >= T.drizzle.minCount) {
                return 'drizzle';
            }

            // Fog
            if (fogCount >= T.fog.minCount) {
                if (fogFrac >= T.fog.present) {
                    return 'fog';
                }
                if (inPossibleRange(fogFrac, T.fog.possibleMin, T.fog.possibleMax)) {
                    return `possible-fog-${daySuffix}`;
                }
            }

            // Smoke
            if (smokeCount >= T.smoke.minCount) {
                if (smokeFrac >= T.smoke.present) {
                    return 'smoke';
                }
                if (inPossibleRange(smokeFrac, T.smoke.possibleMin, T.smoke.possibleMax)) {
                    return `possible-smoke-${daySuffix}`;
                }
            }

            if (medianClouds > T.clouds.cloudy) {
                return 'cloudy';
            }
            if (medianClouds > T.clouds.partly) {
                return `partly-cloudy-${daySuffix}`;
            }

            if (hasBreezyWind) {
                return 'breezy';
            }
            return isDay ? T.defaults.iceDay : T.defaults.iceNight;
        };

        const mdi = selectMdi();
        const iceFile = selectIcebear();
        const icebear = `/adapter/${this.name}/icons/icebear/${iceFile}.svg`;
        return { mdi, url: icebear };
    }

    /**
     * Pick best fitting weather icon for a single hour, honoring day/night, for both MDI and Icebear.
     * Inputs are single values (not arrays) from one hourly datapoint.
     *
     * @param hour Inputs for one hour
     * @param hour.condition Condition string (e.g. rain, snow, fog, thunderstorm, ...)
     * @param hour.wind_speed Wind speed in km/h
     * @param hour.cloud_cover Cloud cover in %
     * @param hour.precipitation_probability Probability of precipitation in % (0..100)
     * @param hour.day Whether it is day (true) or night (false); default true
     */
    pickHourlyWeatherIcon(hour: {
        condition?: string | null;
        wind_speed?: number | null;
        cloud_cover?: number | null;
        precipitation_probability?: number | null; // percent 0..100
        day?: boolean;
    }): { mdi: string; url: string } {
        const T = {
            wind: { dangerous: 118.8, strong: 61.2, breezy: 35 }, // km/h
            clouds: { cloudy: 80, partly: 40 }, // %
            precip: {
                // possible rain via probability window (if no solid precip condition)
                possibleMinPct: 20,
                possibleMaxPct: 60,
            },
        } as const;

        const isDay = hour.day !== false;
        const cond = hour.condition ?? '';
        const wind = hour.wind_speed ?? 0;
        const clouds = hour.cloud_cover ?? 0;
        const prob = hour.precipitation_probability ?? null; // 0..100

        const hasDangerousWind = wind >= T.wind.dangerous;
        const hasStrongWind = wind >= T.wind.strong;
        const hasBreezyWind = wind >= T.wind.breezy;

        const isThunder = cond === 'thunderstorm';
        const isHail = cond === 'hail';
        const isSnow = cond === 'snow';
        const isSleet = cond === 'sleet';
        const isDrizzle = cond === 'drizzle';
        const isRain = cond === 'rain';
        const isFogLike = cond === 'fog' || cond === 'mist' || cond === 'haze';
        const isSmoke = cond === 'smoke';

        const selectMdi = (): string => {
            if (hasDangerousWind) {
                return 'weather-tornado';
            }
            if (isThunder) {
                return 'weather-lightning';
            }
            if (isHail) {
                return 'weather-hail';
            }
            if (isSnow) {
                return 'weather-snowy-heavy';
            }
            if (isSleet) {
                return 'weather-snowy-rainy';
            }
            if (isRain) {
                return 'weather-pouring';
            }
            if (isDrizzle) {
                return 'weather-rainy';
            }
            if (isFogLike || isSmoke) {
                return 'weather-fog';
            }
            if (hasStrongWind) {
                return 'weather-windy';
            }
            if (clouds > T.clouds.cloudy) {
                return 'weather-cloudy';
            }
            if (clouds > T.clouds.partly) {
                return isDay ? 'weather-partly-cloudy' : 'weather-night-partly-cloudy';
            }

            if (!isDay) {
                return 'weather-night';
            }
            return 'weather-sunny';
        };

        const selectIcebear = (): string => {
            const daySuffix = isDay ? 'day' : 'night';
            if (hasDangerousWind) {
                return 'dangerous-wind';
            }
            if (isThunder) {
                return 'thunderstorm';
            }
            if (isHail) {
                return 'hail';
            }
            if (isSnow) {
                return 'snow';
            }
            if (isSleet) {
                return 'sleet';
            }

            // possible rain via probability window when no solid precip condition
            if (!cond && prob != null && prob >= T.precip.possibleMinPct && prob < T.precip.possibleMaxPct) {
                return `possible-rain-${daySuffix}`;
            }

            if (isFogLike) {
                return 'fog';
            }
            if (isSmoke) {
                return 'smoke';
            }
            if (isRain) {
                return 'rain';
            }
            if (isDrizzle) {
                return 'drizzle';
            }

            if (hasStrongWind) {
                return 'wind';
            }
            if (clouds > T.clouds.cloudy) {
                return 'cloudy';
            }

            if (hasBreezyWind) {
                return 'breezy';
            }
            if (clouds > T.clouds.partly) {
                return `partly-cloudy-${daySuffix}`;
            }
            return isDay ? 'clear-day' : 'clear-night';
        };

        const mdi = selectMdi();
        const iceFile = selectIcebear();
        const icebear = `/adapter/${this.name}/icons/icebear/${iceFile}.svg`;
        return { mdi, url: icebear };
    }

    /**
     * Calculate day and night aggregated data from hourly data based on sunrise/sunset times
     *
     * @param dayWeatherArr Hourly weather data for one day
     * @param sunrise Sunrise time
     * @param sunset Sunset time
     * @returns Object containing aggregated day and night data
     */
    private calculateDayNightData(
        dayWeatherArr: Record<string, (string | number | null)[]>,
        sunrise: Date,
        sunset: Date,
    ): { dayData: Partial<BrightskyDayNightData>; nightData: Partial<BrightskyDayNightData> } {
        const dayValues: Record<string, (string | number | null)[]> & { day?: boolean } = {};
        const nightValues: Record<string, (string | number | null)[]> & { day?: boolean } = {};

        dayValues.day = true;
        nightValues.day = false;

        // Initialize arrays for each weather parameter
        for (const key of Object.keys(dayWeatherArr)) {
            dayValues[key] = [];
            nightValues[key] = [];
        }

        // Separate hourly data into day and night based on sunrise/sunset
        const timestamps = dayWeatherArr.timestamp as string[];
        for (let i = 0; i < timestamps.length; i++) {
            if (!timestamps[i]) {
                continue;
            }

            const hourTime = new Date(timestamps[i]);
            const isDayTime = hourTime >= sunrise && hourTime <= sunset;

            for (const key of Object.keys(dayWeatherArr)) {
                const value = dayWeatherArr[key][i];
                if (isDayTime) {
                    dayValues[key].push(value);
                } else {
                    nightValues[key].push(value);
                }
            }
        }

        // Process day data
        const dayData = this.processAggregatedWeatherData(dayValues);

        // Process night data
        const nightData = this.processAggregatedWeatherData(nightValues);

        return { dayData, nightData };
    }

    /**
     * Aggregates a bucket of hourly weather values (one array per parameter) into a single
     * set of daily / day / night values. Shared by weatherDailyUpdate (full day) and
     * calculateDayNightData (day & night halves), which previously held two near-identical
     * ~210-line copies of this switch. Only the genuine differences are passed via `options`.
     *
     * @param weatherValues Arrays of hourly values keyed by parameter name (may carry a `day` flag)
     * @param options Behavioural differences between the daily and the day/night aggregation
     * @param options.timestamp Which hourly timestamp represents the bucket ('middle' for the
     *        full day to dodge timezone edges, 'first' for the day/night halves)
     * @param options.avgMinCount Minimum number of non-null samples required to emit an average
     * @param options.integerRoundKeys Keys whose average is rounded to an integer (else 1 decimal)
     * @param options.computeSolarEstimate Whether to derive solar_estimate (PV yield) from solar
     * @param options.emitConditionUI Whether to add the translated conditionUI text
     * @param options.setMaxNullWhenEmpty Whether an empty min/max bucket also nulls `${k}_max`
     * @returns Aggregated values (superset of BrightskyDailyData / BrightskyDayNightData fields)
     */
    private aggregateWeatherValues(
        weatherValues: Record<string, (string | number | null)[]> & { day?: boolean },
        options: {
            timestamp: 'first' | 'middle';
            avgMinCount: number;
            integerRoundKeys?: ReadonlySet<string>;
            computeSolarEstimate?: boolean;
            emitConditionUI?: boolean;
            setMaxNullWhenEmpty?: boolean;
        },
    ): Record<string, any> {
        const result: Record<string, any> = {};
        const integerRoundKeys = options.integerRoundKeys ?? new Set<string>();

        const median = (values: (number | null)[]): number | null => {
            const xs = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
            if (xs.length === 0) {
                return null;
            }
            const mid = Math.floor(xs.length / 2);
            return xs.length % 2 === 0 ? (xs[mid - 1] + xs[mid]) / 2 : xs[mid];
        };

        for (const key of Object.keys(weatherValues)) {
            const k = key as keyof BrightskyWeather;

            switch (k) {
                case 'precipitation':
                case 'wind_gust_speed':
                case 'precipitation_probability':
                case 'precipitation_probability_6h':
                case 'wind_speed': {
                    const values = weatherValues[k] as (number | null)[];
                    if (values && values.length > 0) {
                        for (let j = 0; j < values.length; j++) {
                            if (values[j] === null) {
                                values[j] = 0; // Set null values to 0
                            }
                        }
                    }
                }
            }

            switch (k) {
                case 'timestamp': {
                    // Daily uses the middle timestamp to dodge timezone edges; day/night uses the first.
                    const idx = options.timestamp === 'middle' ? Math.floor(weatherValues.timestamp.length / 2) : 0;
                    result.timestamp = weatherValues.timestamp[idx] as string;
                    break;
                }
                case 'source_id': {
                    result.source_id = weatherValues.source_id[0] as number;
                    break;
                }
                case 'precipitation':
                case 'wind_speed':
                case 'solar':
                case 'temperature': {
                    const values = weatherValues[k] as (number | null)[];
                    if (values && values.length > 0) {
                        const nonNull = values.filter((v): v is number => v !== null);
                        const min = Math.min(...nonNull);
                        const max = Math.max(...nonNull);

                        if (k !== 'solar') {
                            result[`${k}_min`] = min !== Infinity ? min : null;
                        } else if (options.computeSolarEstimate) {
                            result.solar_estimate = 0;
                            if (this.config.position.split(',').length === 2 && this.config.panels.length > 0) {
                                result.solar_estimate = values.reduce((sum: number, value, index) => {
                                    if (value) {
                                        return (
                                            sum +
                                            this.estimatePVEnergyForHour(
                                                value,
                                                new Date(weatherValues.timestamp[index] as string),
                                                {
                                                    lat: parseFloat(this.config.position.split(',')[0]),
                                                    lon: parseFloat(this.config.position.split(',')[1]),
                                                },
                                                this.config.panels,
                                            )
                                        );
                                    }
                                    return sum;
                                }, 0);
                                result.solar_estimate = result.solar_estimate
                                    ? Math.round(result.solar_estimate * 1000) / 1000
                                    : result.solar_estimate;
                            }
                        }
                        result[`${k}_max`] = max !== -Infinity ? max : null;
                    } else {
                        if (k !== 'solar') {
                            result[`${k}_min`] = null;
                        }
                        if (options.setMaxNullWhenEmpty) {
                            result[`${k}_max`] = null;
                        }
                    }
                }
                // eslint-disable-next-line no-fallthrough
                case 'sunshine': {
                    if (k === 'precipitation' || k === 'sunshine' || k === 'solar') {
                        const t = weatherValues[k].reduce((sum, value) => {
                            if (typeof sum !== 'number') {
                                sum = 0; // Initialize sum to 0 if it's not a number
                            }
                            if (value != null && typeof value === 'number') {
                                return sum + value;
                            }
                            return sum;
                        }, 0);
                        result[k] = null;
                        if (t !== null && typeof t === 'number') {
                            result[k] = k !== 'solar' ? Math.round(t * 10) / 10 : Math.round(t * 1000) / 1000;
                        }
                        break;
                    }
                }
                // eslint-disable-next-line no-fallthrough
                case 'wind_direction':
                case 'cloud_cover':
                case 'dew_point':
                case 'relative_humidity':
                case 'pressure_msl':
                case 'visibility':
                case 'wind_gust_direction':
                case 'wind_gust_speed':
                case 'precipitation_probability':
                case 'precipitation_probability_6h':
                case 'apparent_temperature': {
                    const values = weatherValues[k] as (number | null)[];
                    if (values && values.length > 0) {
                        const med = median(values);
                        const nonNull = values.filter((v): v is number => v !== null);
                        const cnt = nonNull.length;
                        let avg: number | null = nonNull.reduce((sum, value) => sum + value, 0);
                        if (cnt > options.avgMinCount) {
                            avg = integerRoundKeys.has(k) ? Math.round(avg / cnt) : Math.round((avg / cnt) * 10) / 10;
                        } else {
                            avg = null;
                        }

                        // For apparent_temperature, also calculate min/max like temperature
                        if (k === 'apparent_temperature') {
                            const min = Math.min(...nonNull);
                            const max = Math.max(...nonNull);
                            result.apparent_temperature_min = min !== Infinity ? Math.round(min * 10) / 10 : null;
                            result.apparent_temperature_max = max !== -Infinity ? Math.round(max * 10) / 10 : null;
                            result.apparent_temperature_median = med !== null ? Math.round(med * 10) / 10 : null;
                            result.apparent_temperature = avg; // Add average value
                        } else {
                            result[`${k}_median`] = med;
                            result[k] = avg;
                        }
                    } else {
                        if (k === 'apparent_temperature') {
                            result.apparent_temperature_min = null;
                            result.apparent_temperature_max = null;
                            result.apparent_temperature_median = null;
                            result.apparent_temperature = null; // Add average value
                        } else {
                            result[k] = null;
                            result[`${k}_median`] = null;
                        }
                    }
                    break;
                }
                case 'icon':
                case 'condition': {
                    const tempArr: { value: string | number; count: number }[] = [];
                    for (const value of weatherValues[k]) {
                        if (value) {
                            const index = tempArr.findIndex(el => el.value === value);
                            if (index !== -1) {
                                tempArr[index].count++;
                            } else {
                                tempArr.push({ value, count: 1 });
                            }
                        }
                    }
                    tempArr.sort((a, b) => b.count - a.count);
                    if (tempArr.length > 0) {
                        if (k === 'icon' && weatherValues.day !== false) {
                            tempArr[0].value = (tempArr[0].value as string).replace('-night', '-day');
                        }
                        result[k] = tempArr[0].value as string;
                    } else {
                        result[k] = null;
                    }
                    const icons = this.pickDailyWeatherIcon({
                        condition: weatherValues.condition as (string | null | undefined)[],
                        wind_speed: weatherValues.wind_speed as (number | null | undefined)[],
                        cloud_cover: weatherValues.cloud_cover as (number | null | undefined)[],
                        day: weatherValues.day,
                    });
                    result.icon_special = icons.mdi;
                    result.iconUrl = icons.url;
                    if (options.emitConditionUI) {
                        result.conditionUI = this.translateCondition(result.condition);
                    }
                    break;
                }
            }
        }

        return result;
    }

    /**
     * Removes legacy `*.fallback_source_ids` objects left over from older adapter versions
     * from the given subtree. These are API metadata, not weather datapoints.
     *
     * @param subtree State subtree to clean up (e.g. 'daily' or 'hourly')
     */
    private async removeLegacyFallbackSourceIds(subtree: string): Promise<void> {
        const objects = await this.getObjectListAsync({
            startkey: `${this.namespace}.${subtree}.`,
            endkey: `${this.namespace}.${subtree}.\u9999`,
        });
        for (const row of objects.rows ?? []) {
            if (row.id.includes('.fallback_source_ids')) {
                await this.delObjectAsync(row.id.replace(`${this.namespace}.`, ''), { recursive: true });
            }
        }
    }

    /**
     * Process aggregated weather data (common logic for both day and night)
     *
     * @param weatherValues Weather data arrays
     * @returns Processed weather data
     */
    private processAggregatedWeatherData(
        weatherValues: Record<string, (string | number | null)[]> & { day?: boolean },
    ): Partial<BrightskyDayNightData> {
        return this.aggregateWeatherValues(weatherValues, {
            timestamp: 'first',
            avgMinCount: 2,
            setMaxNullWhenEmpty: true,
        }) as Partial<BrightskyDayNightData>;
    }

    /**
     * Estimates generated electrical energy (Wh) for the upcoming hour
     * Samples four 15-minute intervals to calculate average hourly production
     *
     * @param valueWhPerM2 GHI for the hour (Wh/m²) on horizontal plane
     * @param time Timestamp for this hour (Date | number | string)
     * @param coords Coordinates { lat, lon }
     * @param panels Array of panels (azimuth, tilt, area, efficiency in %)
     * @returns Wh (electrical) for all panels combined
     */
    estimatePVEnergyForHour(
        valueWhPerM2: number,
        time: Date | number | string,
        coords: Coords,
        panels: Panel[],
    ): number {
        let quarterHoursValueSum = 0;
        for (let i = 0; i < 4; i++) {
            const quarterHourTime =
                time instanceof Date
                    ? new Date(time.getTime() + i * 15 * 60000)
                    : typeof time === 'number'
                      ? new Date(time + i * 15 * 60000)
                      : new Date(new Date(time).getTime() + i * 15 * 60000);
            quarterHoursValueSum += this.estimatePvEnergy(valueWhPerM2, quarterHourTime, coords, panels, this.wrArray);
        }
        return quarterHoursValueSum / 4;
    }

    /**
     * Calculates photovoltaic energy production for a specific time
     * Uses sun position, panel orientation, and inverter limits to estimate output
     *
     * @param valueWhPerM2 Global Horizontal Irradiance (Wh/m²)
     * @param time Timestamp for calculation
     * @param coords Geographic coordinates { lat, lon }
     * @param panels Array of solar panel configurations
     * @param wrArray Array of inverter power limits (Wh)
     * @returns Estimated electrical energy production (Wh)
     */
    estimatePvEnergy(
        valueWhPerM2: number,
        time: Date | number | string,
        coords: Coords,
        panels: Panel[],
        wrArray: number[],
    ): number {
        // ===== Helpers (funktion-lokal) =====
        const toRad = (d: number): number => (d * Math.PI) / 180;
        const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
        const normEff = (pct: number): number => clamp01(pct / 100); // 0..100% → 0..1

        // Konstanten (einfaches, robustes Modell)
        const ALBEDO = 0.2; // Bodenreflexionsfaktor

        // Sonnenstand holen
        const date = time instanceof Date ? time : new Date(time);
        const pos = suncalc.getPosition(date, coords.lat, coords.lon);
        // SunCalc >= 2 liefert Grad statt Radiant, Azimut bereits nordbasiert (0 = N, 90 = O)
        const sunEl = toRad(pos.altitude); // Elevation in rad
        const sunAzDeg = ((pos.azimuth % 360) + 360) % 360;
        const sunAz = toRad(sunAzDeg);

        if (sunEl <= 0 || valueWhPerM2 <= 0 || panels.length === 0) {
            return 0;
        }

        // Grobe Aufteilung in Direkt/Diffus aus Elevation (ohne externe Daten):
        const beamFraction = clamp01(Math.sin(sunEl) * 1.1);
        const diffuseFraction = 1 - beamFraction;

        let totalWh = 0;
        for (let w = 0; w < wrArray.length; w++) {
            const maxPower = wrArray[w];
            let totalGroupPower = 0;

            for (const p of this.groupArray[w]) {
                p.wr = p.wr ?? 0;
                if (p.wr !== w) {
                    continue;
                }
                const eff = normEff(p.efficiency);
                if (eff <= 0 || p.area <= 0) {
                    continue;
                }

                const tilt = toRad(p.tilt);
                const az = toRad(((p.azimuth % 360) + 360) % 360);

                // Modulnormalen-Vektor
                const nx = Math.sin(tilt) * Math.sin(az);
                const ny = Math.sin(tilt) * Math.cos(az);
                const nz = Math.cos(tilt);

                // Sonnenvektor
                const sx = Math.cos(sunEl) * Math.sin(sunAz);
                const sy = Math.cos(sunEl) * Math.cos(sunAz);
                const sz = Math.sin(sunEl);

                // Einfallswinkel
                const cosTheta = Math.max(0, nx * sx + ny * sy + nz * sz);

                // Direktanteil von horizontal → Modulfläche
                const dirGain = cosTheta / Math.max(1e-6, Math.sin(sunEl));

                // Diffus isotrop + Bodenreflexion
                const skyDiffuseGain = (1 + Math.cos(tilt)) / 2;
                const groundRefGain = (ALBEDO * (1 - Math.cos(tilt))) / 2;

                // POA-Energie (Wh/m²) auf dem Modul für die Stunde
                const poaWhPerM2 =
                    valueWhPerM2 * (beamFraction * dirGain + diffuseFraction * skyDiffuseGain + groundRefGain);

                // Elektrische Energie
                const elecWh = Math.max(0, poaWhPerM2) * p.area * eff;
                totalGroupPower += elecWh; // max. Wechselrichter-Leistung beachten
            }
            totalWh += maxPower > 0 ? Math.min(maxPower, totalGroupPower) : totalGroupPower;
        }

        return totalWh;
    }

    /**
     * Wrapper for fetch with automatic 30-second timeout, abort controller and retries
     * Temporary problems (5xx/429 from Bright Sky, network hiccups) are retried with a
     * short backoff, so a single failing request does not leave the states stale until
     * the next poll interval.
     *
     * @param url URL to fetch
     * @param init Optional fetch initialization options
     * @returns Promise resolving to Response object
     * @throws {Error} if request fails or times out
     */
    async fetch(url: string, init?: RequestInit): Promise<Response> {
        for (let attempt = 1; ; attempt++) {
            const isLastAttempt = attempt >= FETCH_MAX_ATTEMPTS;
            try {
                const response = await this.fetchOnce(url, init);
                if (isLastAttempt || !RETRYABLE_HTTP_STATUS.has(response.status)) {
                    return response;
                }
                this.log.debug(
                    `Request failed with ${response.status} ${response.statusText}, retrying (attempt ${attempt}/${FETCH_MAX_ATTEMPTS}): ${url}`,
                );
            } catch (error: any) {
                // Aborts (adapter shutdown or the 30s timeout) and non temporary errors are passed on
                if (isLastAttempt || error?.name === 'AbortError' || !this.isTransientError(error)) {
                    throw error;
                }
                this.log.debug(
                    `Request failed with ${error?.message ?? String(error)}, retrying (attempt ${attempt}/${FETCH_MAX_ATTEMPTS}): ${url}`,
                );
            }
            // Backoff: 3s, 6s, ... plus a bit of jitter
            await this.delay(attempt * 3000 + Math.ceil(Math.random() * 1000));
            if (this.unload) {
                throw new Error('Adapter is shutting down');
            }
        }
    }

    /**
     * Performs a single fetch with automatic 30-second timeout and abort controller
     * Ensures API requests don't hang indefinitely
     *
     * @param url URL to fetch
     * @param init Optional fetch initialization options
     * @returns Promise resolving to Response object
     * @throws {Error} if request fails or times out
     */
    async fetchOnce(url: string, init?: RequestInit): Promise<Response> {
        this.controller = new AbortController();
        const currentController = this.controller;
        this.timeoutId = this.setTimeout(() => {
            if (this.controller === currentController && this.controller) {
                this.controller.abort();
                this.controller = null;
            }
        }, 30000); // 30 seconds timeout

        try {
            const response = await globalThis.fetch(url, {
                ...init,
                method: init?.method ?? 'GET',
                signal: this.controller.signal,
            });

            // Clear the timeout since the request completed
            this.clearTimeout(this.timeoutId);
            this.timeoutId = undefined;
            this.controller = null;
            return response;
        } catch (error) {
            this.clearTimeout(this.timeoutId);
            this.timeoutId = undefined;
            this.controller = null;
            throw error;
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Brightsky(options);
} else {
    // otherwise start the instance directly
    (() => new Brightsky())();
}
