"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var astronomy_exports = {};
__export(astronomy_exports, {
  MOON_PHASE_NAMES: () => MOON_PHASE_NAMES,
  calculateAstronomyData: () => calculateAstronomyData,
  formatDuration: () => formatDuration,
  getMoonPhaseName: () => getMoonPhaseName,
  getUtcOffsetMinutes: () => getUtcOffsetMinutes
});
module.exports = __toCommonJS(astronomy_exports);
var SunCalc = __toESM(require("suncalc"));
const DAY = 24 * 60 * 60 * 1e3;
function formatDuration(milliseconds) {
  const totalSeconds = Math.round(milliseconds / 1e3);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds % 3600 / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
function getUtcOffsetMinutes(timeZone, date) {
  var _a, _b;
  if (!timeZone) {
    return -date.getTimezoneOffset();
  }
  try {
    const name = (_a = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(date).find((p) => p.type === "timeZoneName")) == null ? void 0 : _a.value;
    if (name === "GMT") {
      return 0;
    }
    const m = name && /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(name);
    if (!m) {
      return void 0;
    }
    return (m[1] === "-" ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt((_b = m[3]) != null ? _b : "0", 10));
  } catch {
    return void 0;
  }
}
const MOON_PHASE_NAMES = [
  "New moon",
  "Waxing crescent",
  "First quarter",
  "Waxing gibbous",
  "Full moon",
  "Waning gibbous",
  "Last quarter",
  "Waning crescent"
];
function getMoonPhaseName(phaseAtStart, phaseAtEnd) {
  const end = phaseAtEnd < phaseAtStart ? phaseAtEnd + 1 : phaseAtEnd;
  for (const [index, principal] of [0.25, 0.5, 0.75, 1].entries()) {
    if (phaseAtStart < principal && end >= principal) {
      return MOON_PHASE_NAMES[(index + 1) * 2 % 8];
    }
  }
  return MOON_PHASE_NAMES[Math.floor(phaseAtStart * 4) * 2 + 1];
}
const ms = (d) => d ? d.getTime() : null;
function calculateAstronomyData(date, latitude, longitude, utcOffset = -date.getTimezoneOffset()) {
  const sunTimes = SunCalc.getTimes(date, latitude, longitude, 0, utcOffset);
  const nextSunTimes = SunCalc.getTimes(new Date(date.getTime() + DAY), latitude, longitude, 0, utcOffset);
  const moonTimes = SunCalc.getMoonTimes(date, latitude, longitude, utcOffset);
  const dayStart = Math.floor((date.getTime() + utcOffset * 6e4) / DAY) * DAY - utcOffset * 6e4;
  const dayEnd = dayStart + DAY;
  let dayLength = null;
  if (sunTimes.sunrise && sunTimes.sunset) {
    dayLength = sunTimes.sunset.getTime() - sunTimes.sunrise.getTime();
  } else if (sunTimes.alwaysUp) {
    dayLength = DAY;
  } else if (sunTimes.alwaysDown) {
    dayLength = 0;
  }
  let nightLength = null;
  if (sunTimes.sunset && nextSunTimes.sunrise) {
    nightLength = nextSunTimes.sunrise.getTime() - sunTimes.sunset.getTime();
  } else if (sunTimes.alwaysUp) {
    nightLength = 0;
  } else if (sunTimes.alwaysDown) {
    nightLength = DAY;
  }
  const rise = ms(moonTimes.rise);
  const set = ms(moonTimes.set);
  let moonVisibleDuration = null;
  if (moonTimes.alwaysUp) {
    moonVisibleDuration = DAY;
  } else if (moonTimes.alwaysDown) {
    moonVisibleDuration = 0;
  } else if (rise !== null && set !== null) {
    moonVisibleDuration = set > rise ? set - rise : set - dayStart + (dayEnd - rise);
  } else if (rise !== null) {
    moonVisibleDuration = dayEnd - rise;
  } else if (set !== null) {
    moonVisibleDuration = set - dayStart;
  }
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
    moon_phase_text: getMoonPhaseName(phaseAtStart, phaseAtEnd)
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  MOON_PHASE_NAMES,
  calculateAstronomyData,
  formatDuration,
  getMoonPhaseName,
  getUtcOffsetMinutes
});
//# sourceMappingURL=astronomy.js.map
