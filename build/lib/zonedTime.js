"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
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
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var zonedTime_exports = {};
__export(zonedTime_exports, {
  ZonedTime: () => ZonedTime
});
module.exports = __toCommonJS(zonedTime_exports);
const DAY_MS = 24 * 60 * 60 * 1e3;
class ZonedTime {
  /** The configured IANA time zone, undefined = host time zone */
  timeZone;
  formatter;
  /**
   * @param timeZone IANA time zone; empty/undefined uses the host time zone. Must be valid, see isValidTimeZone.
   */
  constructor(timeZone) {
    this.timeZone = timeZone || void 0;
    this.formatter = this.timeZone ? new Intl.DateTimeFormat("en-US", {
      timeZone: this.timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric"
    }) : void 0;
  }
  /**
   * Checks whether the runtime knows the given IANA time zone.
   *
   * @param timeZone time zone to check
   * @returns true if usable
   */
  static isValidTimeZone(timeZone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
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
  parts(time) {
    const date = time instanceof Date ? time : new Date(time);
    if (!this.formatter) {
      return {
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
        hour: date.getHours(),
        minute: date.getMinutes(),
        second: date.getSeconds()
      };
    }
    const result = {};
    for (const part of this.formatter.formatToParts(date)) {
      if (part.type !== "literal") {
        result[part.type] = parseInt(part.value, 10);
      }
    }
    return {
      year: result.year,
      month: result.month,
      day: result.day,
      hour: result.hour,
      minute: result.minute,
      second: result.second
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
  toEpoch(year, month, day, hour = 0, minute = 0, second = 0, ms = 0) {
    if (!this.timeZone) {
      return new Date(year, month - 1, day, hour, minute, second, ms).getTime();
    }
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
  offset(time) {
    const p = this.parts(time);
    const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return wallAsUtc - (time - (time % 1e3 + 1e3) % 1e3);
  }
  /**
   * Start (00:00) of the calendar day of `time`, shifted by `addDays` calendar days.
   *
   * @param time reference point in time
   * @param addDays calendar days to add
   * @returns epoch milliseconds
   */
  startOfDay(time, addDays = 0) {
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
  atHour(time, hour, addDays = 0, minute = 0) {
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
  dayIndex(time, reference) {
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
  timeLabel(time) {
    const p = this.parts(time);
    return `${p.hour.toString().padStart(2, "0")}:${p.minute.toString().padStart(2, "0")}`;
  }
  /**
   * Formats a date with toLocaleString in the configured time zone.
   *
   * @param time point in time
   * @param locale locale
   * @param options format options
   * @returns formatted string
   */
  format(time, locale, options) {
    const date = time instanceof Date ? time : new Date(time);
    return date.toLocaleString(locale, this.timeZone ? { ...options, timeZone: this.timeZone } : options);
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ZonedTime
});
//# sourceMappingURL=zonedTime.js.map
