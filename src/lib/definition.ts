export type ChangeTypeOfKeysForState<Obj, N> = Obj extends object
    ? customChannelType & { [K in keyof Obj]: ChangeTypeOfKeysForState<Obj[K], N> }
    : N;
export type customChannelType = {
    _channel?: ioBroker.ChannelObject | ioBroker.DeviceObject | ioBroker.FolderObject;
    _array?: ioBroker.ChannelObject | ioBroker.DeviceObject | ioBroker.FolderObject;
};

/*
 * Names (common.name) and descriptions (common.desc) are English texts. They are used as keys for
 * admin/i18n/<lang>/translations.json and translated into all languages when the objects are written.
 */

/**
 * State with a numeric value.
 *
 * @param name English name (translation key)
 * @param role ioBroker role
 * @param unit Unit
 * @param desc English description (translation key)
 */
function numberState(name: string, role = 'value', unit?: string, desc?: string): ioBroker.StateObject {
    return {
        _id: '',
        type: 'state',
        common: {
            name,
            type: 'number',
            role,
            read: true,
            write: false,
            ...(unit ? { unit } : {}),
            ...(desc ? { desc } : {}),
        },
        native: {},
    };
}

/**
 * State with a point in time in milliseconds.
 *
 * @param name English name (translation key)
 * @param role ioBroker role, default 'date'
 * @param desc English description (translation key)
 */
function dateState(name: string, role = 'date', desc?: string): ioBroker.StateObject {
    return numberState(name, role, undefined, desc);
}

/**
 * State with a text value.
 *
 * @param name English name (translation key)
 * @param role ioBroker role
 * @param desc English description (translation key)
 */
function textState(name: string, role = 'text', desc?: string): ioBroker.StateObject {
    return {
        _id: '',
        type: 'state',
        common: {
            name,
            type: 'string',
            role,
            read: true,
            write: false,
            ...(desc ? { desc } : {}),
        },
        native: {},
    };
}

/**
 * Folder.
 *
 * @param name English name (translation key)
 */
function folder(name: string): ioBroker.FolderObject {
    return {
        _id: '',
        type: 'folder',
        common: {
            name,
        },
        native: {},
    };
}

const DESC = {
    dayTimestamp: 'Time of the middle hour of the day.',
    dayNightTimestamp: 'Time of the first hour of the period.',
    sourceId: 'ID of the data source, see the sources folder.',
    precipitationHour: 'Precipitation in the hour before the given time.',
    sunshineHour: 'Minutes of sunshine in the hour before the given time.',
    solarHour: 'Global radiation in the hour before the given time.',
    windSpeedHour: 'Mean wind speed in the hour before the given time, measured at 10 m height.',
    windGustHour: 'Strongest gust in the hour before the given time.',
    windBearingText: 'Wind direction as compass point (16-point compass rose).',
    condition:
        'Weather condition from Bright Sky: dry, fog, rain, sleet, snow, hail or thunderstorm. Empty if unknown.',
    conditionUI: 'Weather condition translated into the language selected in the adapter settings.',
    icon: 'Icon name delivered by Bright Sky, e.g. clear-day, partly-cloudy-night, rain.',
    iconSpecial: 'Name of a Material Design Icon (mdi) chosen by the adapter from condition, wind and cloud cover.',
    iconUrl: 'Path to the matching icon file of the adapter.',
    precipitationProbability: 'Probability of more than 0.1 mm of precipitation in the hour before the given time.',
    precipitationProbability6h:
        'Probability of more than 0.2 mm of precipitation in the 6 hours before the given time.',
    solarEstimate:
        'Estimated electrical energy of the solar panels configured in the adapter, calculated from the global radiation.',
    apparentTemperature:
        'Felt temperature calculated by the adapter: wind chill below 10 °C, heat index above 26.7 °C, otherwise the air temperature.',
    average: 'Average of the hourly values in this period. Empty if there are too few hourly values.',
    median: 'Median of the hourly values in this period: half of the values are lower, half are higher.',
    precipitationTotal: 'Sum of the hourly precipitation in this period.',
    sunshineTotal: 'Sum of the sunshine minutes in this period.',
    solarTotal: 'Sum of the hourly global radiation in this period.',
    dayName: 'Weekday in the language selected in the adapter settings.',
    civilTwilight: 'Sun 6° below the horizon. Empty if it does not occur on this day.',
    nauticalTwilight: 'Sun 12° below the horizon. Empty if it does not occur on this day.',
    astronomicalTwilight: 'Sun 18° below the horizon. Empty if it does not occur on this day (e.g. in summer).',
    solarNoon: 'Time at which the sun reaches its highest point.',
    dayLength: 'Time from sunrise to sunset; 24 hours on a polar day, 0 in the polar night.',
    nightLength: 'Time from sunset to the next sunrise; 0 on a polar day, 24 hours in the polar night.',
    moonriseSet: 'Empty if it does not occur on this day.',
    lunarTransit: 'Time at which the moon crosses the meridian and reaches its highest point.',
    moonVisibleDuration: 'Time the moon is above the horizon on this day.',
    moonPhase: 'Lunation at noon: 0 = new moon, 25 = first quarter, 50 = full moon, 75 = last quarter.',
    moonIllumination: 'Illuminated part of the moon at noon.',
    moonPhaseText:
        'Name of the moon phase in the language selected in the adapter settings. New moon, first quarter, full moon and last quarter are only shown on the day on which they occur.',
    fallbackSource:
        'The station does not measure this value. It was taken from the station with this ID (see sources).',
    observationType: 'Type of data: historical, current, synop or forecast.',
    stationDistance: 'Distance between the configured position and the station.',
    stationHeight: 'Height of the station above sea level.',
    current10: 'Value of the last 10 minutes.',
    current30: 'Value of the last 30 minutes.',
    current60: 'Value of the last 60 minutes.',
    windForce: 'Wind force on the Beaufort scale (0–12), calculated from the wind speed of the last 10 minutes.',
    radarAverage: 'Average precipitation of all radar cells in the configured radar area for this 5-minute interval.',
    radarMin: 'Lowest precipitation of a single radar cell in the radar area for this 5-minute interval.',
    radarMax: 'Highest precipitation of a single radar cell in the radar area for this 5-minute interval.',
    radarMedian: 'Median precipitation of the radar cells in the radar area for this 5-minute interval.',
    radarForecastTime: 'Time at which the radar data was fetched.',
    maxPrecipitation:
        'Highest precipitation that a single radar cell in the radar area reaches in one 5-minute interval during this period.',
    maxCumulativePrecipitation:
        'Precipitation summed up per radar cell over this period; the value of the wettest cell in the radar area.',
} as const;

const fallbackSource = numberState('Station ID of the substitute value', 'value', undefined, DESC.fallbackSource);

const BrightskyCurrentlyFallback: ChangeTypeOfKeysForState<BrightskyCurrentlyFallback, ioBroker.StateObject> = {
    cloud_cover: numberState('Cloud cover', 'value.clouds', '%'),
    condition: textState('Weather condition', 'text', DESC.condition),
    solar_10: numberState('Solar radiation (last 10 min)', 'value.power', 'kWh/m²', DESC.current10),
    solar_30: numberState('Solar radiation (last 30 min)', 'value.power', 'kWh/m²', DESC.current30),
    solar_60: numberState('Solar radiation (last 60 min)', 'value.power', 'kWh/m²', DESC.current60),
    precipitation_10: numberState('Precipitation (last 10 min)', 'value', 'mm'),
    precipitation_30: numberState('Precipitation (last 30 min)', 'value', 'mm'),
    precipitation_60: numberState('Precipitation (last 60 min)', 'value.precipitation.hour', 'mm'),
    relative_humidity: numberState('Relative humidity', 'value.humidity', '%'),
    visibility: numberState('Visibility', 'value.distance', 'm'),
    wind_gust_direction_10: numberState('Wind gust direction (last 10 min)', 'value', '°', DESC.current10),
    wind_gust_direction_30: numberState('Wind gust direction (last 30 min)', 'value', '°', DESC.current30),
    wind_gust_direction_60: numberState(
        'Wind gust direction (last 60 min)',
        'value.direction.max.wind',
        '°',
        DESC.current60,
    ),
    wind_gust_speed_10: numberState('Strongest wind gust (last 10 min)', 'value', 'km/h'),
    wind_gust_speed_30: numberState('Strongest wind gust (last 30 min)', 'value', 'km/h'),
    wind_gust_speed_60: numberState('Strongest wind gust (last 60 min)', 'value.speed.wind.gust', 'km/h'),
    sunshine_30: numberState('Sunshine (last 30 min)', 'value', undefined, DESC.current30),
    sunshine_60: numberState('Sunshine (last 60 min)', 'value', undefined, DESC.current60),
};

/** Measured values of current_weather that Bright Sky can take from another station */
export const CURRENT_MEASURED_KEYS = [
    ...(Object.keys(BrightskyCurrentlyFallback) as (keyof BrightskyCurrentlyFallback)[]),
    'dew_point',
    'pressure_msl',
    'temperature',
    'wind_direction_10',
    'wind_direction_30',
    'wind_direction_60',
    'wind_speed_10',
    'wind_speed_30',
    'wind_speed_60',
    'icon',
] as const;

/** current.fallback_source_ids: the ID of the station that supplied each substituted value */
const BrightskyCurrentlyFallbackSources = Object.fromEntries(
    CURRENT_MEASURED_KEYS.map(key => [key, fallbackSource]),
) as ChangeTypeOfKeysForState<BrightskyCurrentlyFallbackIds, ioBroker.StateObject>;

const hourly: ChangeTypeOfKeysForState<BrightskyWeather, ioBroker.StateObject> = {
    timestamp: textState('Time', 'date'),
    source_id: numberState('Source ID', 'value', undefined, DESC.sourceId),
    precipitation: numberState('Precipitation', 'value.precipitation.hour', 'mm/h', DESC.precipitationHour),
    pressure_msl: numberState('Air pressure (sea level)', 'value.pressure', 'hPa'),
    sunshine: numberState('Sunshine duration', 'value', 'min', DESC.sunshineHour),
    temperature: numberState('Temperature', 'value.temperature', '°C'),
    wind_direction: numberState('Wind direction', 'value.direction.wind', '°'),
    wind_bearing_text: textState('Wind direction (compass point)', 'weather.direction.wind', DESC.windBearingText),
    wind_speed: numberState('Wind speed', 'value.speed.wind', 'km/h', DESC.windSpeedHour),
    cloud_cover: numberState('Cloud cover', 'value.clouds', '%'),
    dew_point: numberState('Dew point', 'value.temperature.dewpoint', '°C'),
    relative_humidity: numberState('Relative humidity', 'value.humidity', '%'),
    visibility: numberState('Visibility', 'value.distance', 'm'),
    wind_gust_direction: numberState('Wind gust direction', 'value', '°'),
    wind_gust_speed: numberState('Strongest wind gust', 'value.speed.wind.gust', 'km/h', DESC.windGustHour),
    condition: textState('Weather condition', 'text', DESC.condition),
    conditionUI: textState('Weather condition (translated)', 'weather.state', DESC.conditionUI),
    precipitation_probability: numberState('Precipitation probability', 'value', '%', DESC.precipitationProbability),
    precipitation_probability_6h: numberState(
        'Precipitation probability (6 hours)',
        'value',
        '%',
        DESC.precipitationProbability6h,
    ),
    solar: numberState('Solar radiation', 'value.power', 'kWh/m²', DESC.solarHour),
    solar_estimate: numberState('Solar yield estimate', 'value.power', 'kWh', DESC.solarEstimate),
    apparent_temperature: numberState(
        'Apparent temperature',
        'value.temperature.feelslike',
        '°C',
        DESC.apparentTemperature,
    ),
    icon: textState('Weather icon (Bright Sky)', 'text', DESC.icon),
    icon_special: textState('Weather icon (mdi)', 'weather.icon.name', DESC.iconSpecial),
    iconUrl: textState('Weather icon URL', 'weather.icon', DESC.iconUrl),
};

/** Values aggregated from the hourly values of a day or of the day/night period */
const aggregated: Omit<
    ChangeTypeOfKeysForState<BrightskyDailyData, ioBroker.StateObject>,
    | keyof BrightskyAstronomyData
    | 'sunrise'
    | 'sunset'
    | 'day'
    | 'night'
    | 'hourly'
    | 'dayName_short'
    | 'dayName_long'
    | 'pressure_msl_min'
    | 'pressure_msl_max'
    | 'wind_gust_speed_max'
> = {
    ...hourly,
    timestamp: textState('Time', 'date', DESC.dayTimestamp),
    pressure_msl: numberState('Air pressure (sea level, average)', 'value.pressure', 'hPa', DESC.average),
    temperature: numberState('Temperature (average)', 'value.temperature', '°C', DESC.average),
    wind_direction: numberState('Wind direction (average)', 'value.direction.wind', '°', DESC.average),
    wind_speed: numberState('Wind speed (average)', 'value.speed.wind', 'km/h', DESC.average),
    cloud_cover: numberState('Cloud cover (average)', 'value.clouds', '%', DESC.average),
    dew_point: numberState('Dew point (average)', 'value.temperature.dewpoint', '°C', DESC.average),
    relative_humidity: numberState('Relative humidity (average)', 'value.humidity', '%', DESC.average),
    visibility: numberState('Visibility (average)', 'value.distance', 'm', DESC.average),
    wind_gust_direction: numberState('Wind gust direction (average)', 'value', '°', DESC.average),
    wind_gust_speed: numberState('Wind gust (average)', 'value.speed.wind.gust', 'km/h', DESC.average),
    condition: textState('Weather condition (most frequent)', 'text', DESC.condition),
    icon: textState('Weather icon (Bright Sky)', 'weather.icon.name', DESC.icon),
    precipitation_probability: numberState('Precipitation probability (average)', 'value', '%', DESC.average),
    precipitation_probability_6h: numberState(
        'Precipitation probability (6 hours, average)',
        'value',
        '%',
        DESC.average,
    ),
    apparent_temperature: numberState(
        'Apparent temperature (average)',
        'value.temperature.feelslike',
        '°C',
        DESC.average,
    ),
    precipitation: numberState('Precipitation (total)', 'value.precipitation', 'mm', DESC.precipitationTotal),
    sunshine: numberState('Sunshine duration (total)', 'value', 'min', DESC.sunshineTotal),
    solar: numberState('Solar radiation (total)', 'value.power', 'kWh/m²', DESC.solarTotal),
    solar_estimate: numberState('Solar yield estimate (total)', 'value.power', 'kWh', DESC.solarEstimate),
    solar_max: numberState('Solar radiation (strongest hour)', 'value.power.max', 'kWh/m²'),
    solar_median: numberState('Solar radiation (median)', 'value.power.median', 'kWh/m²', DESC.median),
    wind_direction_median: numberState('Wind direction (median)', 'value.direction.median.wind', '°', DESC.median),
    wind_speed_median: numberState('Wind speed (median)', 'value.speed.median.wind', 'km/h', DESC.median),
    cloud_cover_median: numberState('Cloud cover (median)', 'value.clouds.median', '%', DESC.median),
    relative_humidity_median: numberState('Relative humidity (median)', 'value.humidity.median', '%', DESC.median),
    visibility_median: numberState('Visibility (median)', 'value.distance.median', 'm', DESC.median),
    dew_point_median: numberState('Dew point (median)', 'value.temperature.dewpoint.median', '°C', DESC.median),
    temperature_median: numberState('Temperature (median)', 'value.temperature.median', '°C', DESC.median),
    wind_gust_direction_median: numberState('Wind gust direction (median)', 'value', '°', DESC.median),
    wind_gust_speed_median: numberState('Wind gust (median)', 'value', 'km/h', DESC.median),
    precipitation_probability_median: numberState('Precipitation probability (median)', 'value', '%', DESC.median),
    precipitation_probability_6h_median: numberState(
        'Precipitation probability (6 hours, median)',
        'value',
        '%',
        DESC.median,
    ),
    pressure_msl_median: numberState('Air pressure (sea level, median)', 'value.pressure.median', 'hPa', DESC.median),
    precipitation_min: numberState('Precipitation (driest hour)', 'value', 'mm/h'),
    precipitation_max: numberState('Precipitation (wettest hour)', 'value', 'mm/h'),
    wind_speed_min: numberState('Wind speed (min)', 'value.speed.min.wind', 'km/h'),
    wind_speed_max: numberState('Wind speed (max)', 'value', 'km/h'),
    temperature_min: numberState('Temperature (min)', 'value.temperature.min', '°C'),
    temperature_max: numberState('Temperature (max)', 'value.temperature.max', '°C'),
    apparent_temperature_min: numberState('Apparent temperature (min)', 'value.temperature.feelslike.min', '°C'),
    apparent_temperature_max: numberState('Apparent temperature (max)', 'value.temperature.feelslike.max', '°C'),
    apparent_temperature_median: numberState(
        'Apparent temperature (median)',
        'value.temperature.feelslike.median',
        '°C',
        DESC.median,
    ),
};

/** Sun and moon data, calculated by the adapter for the configured position */
const astronomy: ChangeTypeOfKeysForState<BrightskyAstronomyData, ioBroker.StateObject> = {
    civil_dawn: dateState('Civil dawn', 'date', DESC.civilTwilight),
    civil_dusk: dateState('Civil dusk', 'date', DESC.civilTwilight),
    nautical_dawn: dateState('Nautical dawn', 'date', DESC.nauticalTwilight),
    nautical_dusk: dateState('Nautical dusk', 'date', DESC.nauticalTwilight),
    astronomical_dawn: dateState('Astronomical dawn', 'date', DESC.astronomicalTwilight),
    astronomical_dusk: dateState('Astronomical dusk', 'date', DESC.astronomicalTwilight),
    solar_noon: dateState('Solar noon', 'date', DESC.solarNoon),
    day_length: numberState('Day length', 'value', 'ms', DESC.dayLength),
    day_length_formatted: textState('Day length (hh:mm:ss)', 'text', DESC.dayLength),
    night_length: numberState('Night length', 'value', 'ms', DESC.nightLength),
    night_length_formatted: textState('Night length (hh:mm:ss)', 'text', DESC.nightLength),
    moonrise: dateState('Moonrise', 'date', DESC.moonriseSet),
    moonset: dateState('Moonset', 'date', DESC.moonriseSet),
    lunar_transit: dateState('Lunar transit', 'date', DESC.lunarTransit),
    moon_visible_duration: numberState('Moon visibility duration', 'value', 'ms', DESC.moonVisibleDuration),
    moon_visible_duration_formatted: textState('Moon visibility duration (hh:mm:ss)', 'text', DESC.moonVisibleDuration),
    moon_phase: numberState('Moon phase', 'value', '%', DESC.moonPhase),
    moon_illumination: numberState('Moon illumination', 'value', '%', DESC.moonIllumination),
    moon_phase_text: textState('Moon phase (name)', 'text', DESC.moonPhaseText),
};

const daily: customChannelType &
    Omit<ChangeTypeOfKeysForState<BrightskyDailyData, ioBroker.StateObject>, 'day' | 'night' | 'hourly'> = {
    _channel: folder('Daily forecast'),
    _array: folder('Day'),
    ...aggregated,
    ...astronomy,
    precipitation: numberState('Precipitation (daily total)', 'value.precipitation', 'mm', DESC.precipitationTotal),
    sunshine: numberState('Sunshine duration (daily total)', 'value', 'min', DESC.sunshineTotal),
    solar: numberState('Solar radiation (daily total)', 'value.power', 'kWh/m²', DESC.solarTotal),
    solar_estimate: numberState('Solar yield estimate (daily total)', 'value.power', 'kWh', DESC.solarEstimate),
    sunrise: dateState('Sunrise', 'date.sunrise'),
    sunset: dateState('Sunset', 'date.sunset'),
    wind_gust_speed_max: numberState('Strongest wind gust', 'value.speed.max.wind', 'km/h'),
    pressure_msl_min: numberState('Air pressure (sea level, min)', 'value.pressure.min', 'hPa'),
    pressure_msl_max: numberState('Air pressure (sea level, max)', 'value.pressure.max', 'hPa'),
    dayName_short: textState('Weekday (short)', 'text', DESC.dayName),
    dayName_long: textState('Weekday', 'text', DESC.dayName),
};

/**
 * Day (sunrise to sunset) and night (rest of the calendar day) of a forecast day
 *
 * @param name English folder name (translation key)
 */
const dayNight = (name: string): customChannelType & typeof aggregated => ({
    _channel: folder(name),
    ...aggregated,
    timestamp: textState('Time', 'date', DESC.dayNightTimestamp),
});

export const defaultChannel: ioBroker.ChannelObject = {
    _id: '',
    type: 'channel',
    common: {
        name: 'Hey no description... ',
    },
    native: {},
};

export const genericStateObjects: {
    default: ioBroker.StateObject;
    customString: ioBroker.StateObject;
    weather: customChannelType & {
        hourly: customChannelType & ChangeTypeOfKeysForState<BrightskyWeather, ioBroker.StateObject>;
        daily: customChannelType &
            Omit<ChangeTypeOfKeysForState<BrightskyDailyData, ioBroker.StateObject>, 'hourly' | 'day' | 'night'> & {
                /** Nested hourly channel definition; typed separately to allow the channel object shape */
                hourly?: customChannelType & ChangeTypeOfKeysForState<BrightskyWeather, ioBroker.StateObject>;
                day: customChannelType & typeof aggregated;
                night: customChannelType & typeof aggregated;
            };

        sources: customChannelType & ChangeTypeOfKeysForState<BrightskySource, ioBroker.StateObject>;
        current: customChannelType & ChangeTypeOfKeysForState<BrightskyCurrently, ioBroker.StateObject>;
        radar: customChannelType & ChangeTypeOfKeysForState<BrightskyRadarData, ioBroker.StateObject>;
    };
    max_precipitation_forecast: customChannelType & {
        next_05min: ioBroker.StateObject;
        next_10min: ioBroker.StateObject;
        next_15min: ioBroker.StateObject;
        next_30min: ioBroker.StateObject;
        next_45min: ioBroker.StateObject;
        next_60min: ioBroker.StateObject;
        next_90min: ioBroker.StateObject;
        next_05min_sum: ioBroker.StateObject;
        next_10min_sum: ioBroker.StateObject;
        next_15min_sum: ioBroker.StateObject;
        next_30min_sum: ioBroker.StateObject;
        next_45min_sum: ioBroker.StateObject;
        next_60min_sum: ioBroker.StateObject;
        next_90min_sum: ioBroker.StateObject;
    };
} = {
    default: {
        _id: 'No_definition',
        type: 'state',
        common: {
            name: 'StateObjects.state',
            type: 'string',
            role: 'text',
            read: true,
            write: false,
        },
        native: {},
    },

    customString: {
        _id: 'User_State',
        type: 'state',
        common: {
            name: 'StateObjects.customString',
            type: 'string',
            role: 'text',
            read: true,
            write: false,
        },
        native: {},
    },
    weather: {
        _channel: folder('Weather'),
        hourly: {
            _channel: folder('Hourly forecast'),
            _array: folder('Hour'),
            ...hourly,
        },
        daily: {
            ...daily,
            hourly: {
                _channel: folder('Hourly forecast'),
                _array: folder('Hour'),
                ...hourly,
            },
            day: dayNight('Day (sunrise to sunset)'),
            night: dayNight('Night (before sunrise and after sunset)'),
        },
        sources: {
            _channel: folder('Weather stations'),
            id: numberState('Source ID', 'value', undefined, DESC.sourceId),
            dwd_station_id: textState('DWD station ID'),
            observation_type: textState('Observation type', 'text', DESC.observationType),
            lat: numberState('Latitude', 'value.gps.latitude'),
            lon: numberState('Longitude', 'value.gps.longitude'),
            height: numberState('Station height', 'value', undefined, DESC.stationHeight),
            station_name: textState('Station name'),
            wmo_station_id: textState('WMO station ID'),
            first_record: textState('First record', 'date'),
            last_record: textState('Last record', 'date'),
            distance: numberState('Distance', 'value.distance', undefined, DESC.stationDistance),
        },
        current: {
            _channel: folder('Current weather'),
            ...BrightskyCurrentlyFallback,
            apparent_temperature: numberState(
                'Apparent temperature',
                'value.temperature.feelslike',
                '°C',
                DESC.apparentTemperature,
            ),
            conditionUI: textState('Weather condition (translated)', 'weather.state', DESC.conditionUI),
            timestamp: textState('Time of measurement', 'date'),
            icon: textState('Weather icon (Bright Sky)', 'weather.icon.name', DESC.icon),
            icon_special: textState('Weather icon (mdi)', 'weather.icon.name', DESC.iconSpecial),
            iconUrl: textState('Weather icon URL', 'weather.icon', DESC.iconUrl),
            wind_bearing_text: textState(
                'Wind direction (compass point)',
                'weather.direction.wind',
                DESC.windBearingText,
            ),
            wind_force: numberState('Wind force (Beaufort)', 'value', undefined, DESC.windForce),
            wind_force_desc: textState('Wind force (description)'),
            source_id: numberState('Source ID', 'value', undefined, DESC.sourceId),
            dew_point: numberState('Dew point', 'value.temperature.dewpoint', '°C'),
            pressure_msl: numberState('Air pressure (sea level)', 'value', 'hPa'),
            wind_direction_10: numberState('Wind direction (last 10 min)', 'value', '°', DESC.current10),
            wind_direction_30: numberState('Wind direction (last 30 min)', 'value', '°', DESC.current30),
            wind_direction_60: numberState('Wind direction (last 60 min)', 'value.direction.wind', '°', DESC.current60),
            wind_speed_10: numberState('Wind speed (last 10 min)', 'value', 'km/h', DESC.current10),
            wind_speed_30: numberState('Wind speed (last 30 min)', 'value', 'km/h', DESC.current30),
            wind_speed_60: numberState('Wind speed (last 60 min)', 'value.speed.wind', 'km/h', DESC.current60),
            temperature: numberState('Temperature', 'value.temperature', '°C'),
            fallback_source_ids: {
                _channel: folder('Stations of substitute values'),
                ...BrightskyCurrentlyFallbackSources,
            },
        },
        radar: {
            _channel: folder('Weather radar'),
            _array: folder('5-minute interval'),
            timestamp: textState('Time', 'date'),
            source: textState('Radar source'),
            precipitation_5: numberState(
                'Precipitation (5 min, average)',
                'value.precipitation',
                'mm',
                DESC.radarAverage,
            ),
            precipitation_5_min: numberState('Precipitation (5 min, min)', 'value.precipitation', 'mm', DESC.radarMin),
            precipitation_5_max: numberState('Precipitation (5 min, max)', 'value.precipitation', 'mm', DESC.radarMax),
            precipitation_5_median: numberState(
                'Precipitation (5 min, median)',
                'value.precipitation',
                'mm',
                DESC.radarMedian,
            ),
            forecast_time: textState('Time of the radar data', 'date', DESC.radarForecastTime),
        },
    },
    max_precipitation_forecast: {
        _channel: folder('Precipitation forecast (radar)'),
        next_05min: numberState(
            'Max. precipitation in the next 5 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxPrecipitation,
        ),
        next_10min: numberState(
            'Max. precipitation in the next 10 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxPrecipitation,
        ),
        next_15min: numberState(
            'Max. precipitation in the next 15 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxPrecipitation,
        ),
        next_30min: numberState(
            'Max. precipitation in the next 30 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxPrecipitation,
        ),
        next_45min: numberState(
            'Max. precipitation in the next 45 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxPrecipitation,
        ),
        next_60min: numberState(
            'Max. precipitation in the next 60 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxPrecipitation,
        ),
        next_90min: numberState(
            'Max. precipitation in the next 90 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxPrecipitation,
        ),
        next_05min_sum: numberState(
            'Max. precipitation total in the next 5 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxCumulativePrecipitation,
        ),
        next_10min_sum: numberState(
            'Max. precipitation total in the next 10 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxCumulativePrecipitation,
        ),
        next_15min_sum: numberState(
            'Max. precipitation total in the next 15 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxCumulativePrecipitation,
        ),
        next_30min_sum: numberState(
            'Max. precipitation total in the next 30 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxCumulativePrecipitation,
        ),
        next_45min_sum: numberState(
            'Max. precipitation total in the next 45 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxCumulativePrecipitation,
        ),
        next_60min_sum: numberState(
            'Max. precipitation total in the next 60 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxCumulativePrecipitation,
        ),
        next_90min_sum: numberState(
            'Max. precipitation total in the next 90 minutes',
            'value.precipitation.forecast',
            'mm',
            DESC.maxCumulativePrecipitation,
        ),
    },
};

export const Defaults = {
    state: {
        _id: 'No_definition',
        type: 'state',
        common: {
            name: 'No definition',

            type: 'string',
            role: 'text',
            read: true,
            write: false,
        },
        native: {},
    },
};

/** Sun and moon data of a forecast day, see astronomy.ts */
export type BrightskyAstronomyData = {
    civil_dawn: number | null;
    civil_dusk: number | null;
    nautical_dawn: number | null;
    nautical_dusk: number | null;
    astronomical_dawn: number | null;
    astronomical_dusk: number | null;
    solar_noon: number;
    day_length: number | null;
    day_length_formatted: string | null;
    night_length: number | null;
    night_length_formatted: string | null;
    moonrise: number | null;
    moonset: number | null;
    lunar_transit: number | null;
    moon_visible_duration: number | null;
    moon_visible_duration_formatted: string | null;
    moon_phase: number;
    moon_illumination: number;
    moon_phase_text: string;
};

export type BrightskyDailyData = BrightskyWeather &
    Partial<BrightskyAstronomyData> & {
        precipitation_min: number | null;
        precipitation_max: number | null;
        wind_speed_min: number | null;
        wind_speed_max: number | null;
        temperature_min: number | null;
        temperature_max: number | null;
        apparent_temperature_min?: number | null;
        apparent_temperature_max?: number | null;
        apparent_temperature_median?: number | null;
        solar_max: number | null;
        pressure_msl_median: number | null;
        pressure_msl_min: number | null;
        pressure_msl_max: number | null;
        temperature_median: number | null;
        wind_direction_median: number | null;
        wind_speed_median: number | null;
        cloud_cover_median: number | null;
        dew_point_median: number | null;
        relative_humidity_median: number | null;
        visibility_median: number | null;
        wind_gust_direction_median: number | null;
        wind_gust_speed_median: number | null;
        wind_gust_speed_max?: number | null;
        condition: string | null;
        precipitation_probability_median: number | null;
        precipitation_probability_6h_median: number | null;
        solar_median: number | null;
        solar_estimate?: number | null;
        sunset?: number | null;
        sunrise?: number | null;
        icon_special?: string | null;
        iconUrl?: string | null;
        day?: Partial<BrightskyDayNightData>;
        night?: Partial<BrightskyDayNightData>;
        dayName_short?: string | null;
        dayName_long?: string | null;
        hourly?: BrightskyWeather[];
    };

export type BrightskyDayNightData = BrightskyWeather & {
    precipitation_min?: number | null;
    precipitation_max?: number | null;
    wind_speed_min?: number | null;
    wind_speed_max?: number | null;
    temperature_min?: number | null;
    temperature_max?: number | null;
    apparent_temperature_min?: number | null;
    apparent_temperature_max?: number | null;
    apparent_temperature_median?: number | null;
    solar_max?: number | null;
    pressure_msl_median?: number | null;
    temperature_median?: number | null;
    wind_direction_median?: number | null;
    wind_speed_median?: number | null;
    cloud_cover_median?: number | null;
    dew_point_median?: number | null;
    relative_humidity_median?: number | null;
    visibility_median?: number | null;
    wind_gust_direction_median?: number | null;
    wind_gust_speed_median?: number | null;
    precipitation_probability_median?: number | null;
    precipitation_probability_6h_median?: number | null;
    solar_median?: number | null;
    icon_special?: string | null;
    iconUrl?: string | null;
};

// Gemeinsame Typen für Wetterdaten
export type BrightskyWeather = {
    timestamp: string;
    source_id: number;
    precipitation: number | null;
    pressure_msl: number | null;
    sunshine: number | null;
    temperature: number | null;
    wind_direction: number | null;
    wind_bearing_text?: string;
    wind_speed: number | null;
    cloud_cover: number | null;
    dew_point: number | null;
    relative_humidity: number | null;
    visibility: number | null;
    wind_gust_direction: number | null;
    wind_gust_speed: number | null;
    condition: string | null;
    precipitation_probability: number | null;
    precipitation_probability_6h: number | null;
    solar: number | null;
    solar_estimate?: number | null;
    apparent_temperature?: number | null;
    /** API metadata field, present in /weather responses but not relevant for home automation */
    fallback_source_ids?: unknown;

    icon: string | null;
    icon_special?: string | null;
    iconUrl?: string | null;
    conditionUI?: string;
};

// Typ für ein einzelnes Source-Objekt in testdata.sources
export type BrightskySource = {
    id: number;
    dwd_station_id: string | null;
    observation_type: string;
    lat: number;
    lon: number;
    height: number;
    station_name: string;
    wmo_station_id: string;
    first_record: string;
    last_record: string;
    distance: number;
};

// Typ für das gesamte testdata-Objekt
export type BrightskyHourly = {
    weather: BrightskyWeather[];
    sources: BrightskySource[];
};

// Typen für testdata2.weather und testdata2.sources

export type BrightskyCurrentlyFallback = {
    cloud_cover: number;
    condition: string;
    solar_10: number;
    solar_30: number;
    solar_60: number;
    precipitation_10: number;
    precipitation_30: number;
    precipitation_60: number;
    relative_humidity: number;
    visibility: number;
    wind_gust_direction_10: number;
    wind_gust_direction_30: number;
    wind_gust_direction_60: number;
    wind_gust_speed_10: number;
    wind_gust_speed_30: number;
    wind_gust_speed_60: number;
    sunshine_30: number;
    sunshine_60: number;
};

export type BrightskyCurrently = {
    source_id: number;
    timestamp: string;

    dew_point: number;

    pressure_msl: number;
    wind_bearing_text?: string;
    wind_force?: number;
    wind_force_desc?: string;
    wind_direction_10: number;
    wind_direction_30: number;
    wind_direction_60: number;
    wind_speed_10: number;
    wind_speed_30: number;
    wind_speed_60: number;
    icon_special?: string;
    iconUrl?: string;
    temperature: number;
    apparent_temperature?: number | null;
    conditionUI?: string;
    fallback_source_ids: BrightskyCurrentlyFallbackIds;
    icon: string;
} & BrightskyCurrentlyFallback;

/** current_weather.fallback_source_ids: station (source) ID per substituted value */
export type BrightskyCurrentlyFallbackIds = Partial<Record<(typeof CURRENT_MEASURED_KEYS)[number], number>>;

export type BrightskyTestdata2 = {
    weather: BrightskyCurrently;
    sources: BrightskySource[];
};

// Weather Radar types
export type BrightskyRadarItem = {
    timestamp: string;
    source: string;
    precipitation_5: number[][]; // 2D array of precipitation values in mm when using format=plain
};

export type BrightskyRadarResponse = {
    radar: BrightskyRadarItem[];
};

export type BrightskyRadarData = {
    timestamp: string;
    source?: string;
    precipitation_5: number; // Average precipitation in mm per 5 minutes
    precipitation_5_min: number; // Minimum precipitation in mm per 5 minutes
    precipitation_5_max: number; // Maximum precipitation in mm per 5 minutes
    precipitation_5_median: number; // Median precipitation in mm per 5 minutes
    forecast_time: string; // When the forecast was issued
};
