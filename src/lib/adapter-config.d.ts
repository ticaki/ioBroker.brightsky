// This file extends the AdapterConfig type from "@types/iobroker"

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
    interface Panel {
        azimuth: number;
        tilt: number;
        area: number;
        efficiency: number;
        wr: 0 | 1 | 2 | 3;
    }

    interface Coords {
        lat: number;
        lon: number;
    }

    namespace ioBroker {
        interface AdapterConfig {
            /**
             * Position for the BrightSky adapter.
             * This can be a city name, coordinates, or an empty string for default location.
             */
            position: string;

            /**
             * Language used for all texts the adapter produces itself
             * (translated state values like conditionUI, weekday/date formatting).
             * Empty string = use the current ioBroker system language (dynamic).
             */
            language: ioBroker.Languages | '';

            /**
             * IANA time zone (e.g. 'Europe/Berlin') used for day boundaries, time labels and the
             * daily update schedule. Empty string = time zone of the host system.
             */
            timeZone: string;

            /**
             * Polling interval in minutes.
             * Default is 1 minute.
             */
            pollInterval: number;

            hours: number;
            forecastDays: number;
            hourlyForecastDays: number;
            /**
             * Maximum distance in meters for location-based queries.
             * Default is 50000 meters (50 km).
             */
            maxDistance: number;

            /**
             * Base URL of the Bright Sky API. Not shown in the admin UI.
             * Empty string = default https://api.brightsky.dev.
             * Used by the integration tests to point at a local mock server.
             */
            apiBaseUrl: string;

            pollIntervalCurrently: number;

            createCurrently: boolean;
            createHourly: boolean;
            createDailyCustomInterval: number;
            createDaily: boolean;
            createRadar: boolean;
            createRadarData: boolean;
            pollIntervalRadar: number;
            radarDistance: number;
            wmo_station: string;
            dwd_station_id: string;
            /**
             * Only with a configured DWD/WMO station: fill values the station does not measure
             * (e.g. condition, cloud_cover, wind) in the current weather from other stations within
             * maxDistance. Default true; undefined (older configurations) counts as true.
             */
            stationFallback?: boolean;


            panels: Array<{
                /** Azimut des Panels in Grad, 0 = Norden, 90 = Osten, 180 = Süden, 270 = Westen */
                azimuth: number;
                /** Neigung in Grad, 0 = horizontal, 90 = senkrecht */
                tilt: number;
                /** Fläche in m² */
                area: number;
                /** Wirkungsgrad 0..1 */
                efficiency: number;
                wr: 0 | 1 | 2 | 3;
            }>;

            wr1: number
            wr2: number
            wr3: number
            wr4: number
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export { };
