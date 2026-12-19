import { EMAIL_LOCAL_PART_CHARS } from "./char_class.js";
import {
  durationToISOString,
  durationToSeconds,
  parseDuration,
} from "./duration.js";
import { message } from "./message.js";

export const CANNOT_CONVERT = {};

// https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/email#validation
// One "@" and a domain made of labels: the platform's reading of an address,
// which stops short of requiring a dot ("user@localhost" is an address).
const EMAIL_REGEX = new RegExp(
  `^[${EMAIL_LOCAL_PART_CHARS}-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$`,
);

const validateNumber = (value) => {
  if (typeof value !== "number") {
    return message("type.number");
  }
  if (!Number.isFinite(value)) {
    return message("type.number.finite");
  }
  return null;
};
const convertStringToNumber = (value) => {
  const parsed = parseFloat(value);
  if (!isNaN(parsed) && isFinite(parsed)) {
    return parsed;
  }
  return CANNOT_CONVERT;
};

// When adding a new type, also update route_pattern.js:
// - buildQueryString: handle encoding the canonical JS value to a URL string
// - readSearchValue: handle decoding the URL string back to the canonical JS value
//   (a type whose value is a number goes in NUMBER_TYPE_SET)
//
// A representation's parse is given every value the type is applied on, one
// already canonical included: it answers CANNOT_CONVERT for what it does not
// read, and never assumes what it is given.
export const TYPES = {
  "boolean": {
    jsType: "boolean",
    localStorageRepresentation: "string",
    representations: {
      string: {
        parse: (value) => {
          if (value === "true") return true;
          if (value === "false") return false;
          if (value === "on") return true;
          if (value === "off") return false;
          if (value === "1") return true;
          if (value === "0") return false;
          return CANNOT_CONVERT;
        },
        format: String,
      },
      number: {
        parse: (value) => {
          if (value === 0) return false;
          if (value === 1) return true;
          return CANNOT_CONVERT;
        },
        format: (value) => (value ? 1 : 0),
      },
    },
  },
  "number": {
    jsType: "number",
    localStorageRepresentation: "string",
    validate: validateNumber,
    representations: {
      string: {
        parse: convertStringToNumber,
        format: String,
      },
    },
  },
  "string": {
    jsType: "string",
    localStorageRepresentation: "string",
    representations: {
      number: {
        parse: String,
        format: Number,
      },
      boolean: {
        parse: String,
        format: (value) => {
          if (value === "true") return true;
          if (value === "false") return false;
          return CANNOT_CONVERT;
        },
      },
    },
  },
  "array": {
    jsType: "array",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (!Array.isArray(value)) {
        return message("type.array", { actualType: typeof value });
      }
      return null;
    },
    representations: {
      string: {
        parse: (value) => {
          // JSON.parse expects a string; passing a non-string (e.g. an actual array)
          // would coerce it via String(value) first, silently corrupting the value
          // (e.g. String([62]) === "62" → JSON.parse("62") === 62, a number).
          if (typeof value !== "string") {
            return CANNOT_CONVERT;
          }
          try {
            const parsed = JSON.parse(value);
            return parsed;
          } catch {
            return CANNOT_CONVERT;
          }
        },
        format: JSON.stringify,
      },
    },
  },
  "object": {
    jsType: "object",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (Array.isArray(value)) {
        return message("type.object.array");
      }
      if (typeof value !== "object" || value === null) {
        return message("type.object", { actualType: typeof value });
      }
      return null;
    },
    representations: {
      string: {
        parse: (value) => {
          if (typeof value !== "string") {
            return CANNOT_CONVERT;
          }
          try {
            const parsed = JSON.parse(value);
            return parsed;
          } catch {
            return CANNOT_CONVERT;
          }
        },
        format: JSON.stringify,
      },
    },
  },
  "date": {
    jsType: "string",
    localStorageRepresentation: "string",
    // canonical: "YYYY-MM-DD" string — timezone-safe, no Date object involved
    representations: {
      // Unix timestamp — converts to YYYY-MM-DD using UTC
      number: {
        parse: (n) => {
          const d = new Date(n);
          if (isNaN(d.getTime())) {
            return CANNOT_CONVERT;
          }
          const yyyy = d.getUTCFullYear();
          const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
          const dd = String(d.getUTCDate()).padStart(2, "0");
          return `${yyyy}-${mm}-${dd}`;
        },
        format: (s) => new Date(`${s}T00:00:00Z`).getTime(),
      },
    },
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.date.string");
      }
      const dateRegex = /^(\d{4})-(\d{2})-(\d{2})$/;
      const match = dateRegex.exec(value);
      if (!match) {
        return message("type.date.format");
      }
      const year = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      const day = parseInt(match[3], 10);
      // Create date and verify it matches input (catches invalid dates like Feb 30)
      const date = new Date(year, month - 1, day);
      if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
      ) {
        return message("type.date.invalid");
      }
      return null;
    },
  },
  "datetime": {
    jsType: "string",
    localStorageRepresentation: "string",
    // canonical: ISO 8601 string (e.g. "2024-03-15T14:30:00.000Z") — timezone-explicit
    representations: {
      number: {
        parse: (n) => {
          const d = new Date(n);
          if (isNaN(d.getTime())) {
            return CANNOT_CONVERT;
          }
          return d.toISOString();
        },
        format: (s) => new Date(s).getTime(),
      },
    },
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.datetime.string");
      }
      const d = new Date(value);
      if (isNaN(d.getTime())) {
        return message("type.datetime.invalid");
      }
      return null;
    },
  },
  // "datetime-local" matches the value format of <input type="datetime-local">: "YYYY-MM-DDTHH:MM"
  "datetime-local": {
    jsType: "string",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.datetime_local.string");
      }
      const regex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;
      if (!regex.test(value)) {
        return message("type.datetime_local.format");
      }
      const d = new Date(value);
      if (isNaN(d.getTime())) {
        return message("type.datetime.invalid");
      }
      return null;
    },
    representations: {
      object: {
        parse: (value) => {
          if (!(value instanceof Date) || isNaN(value.getTime())) {
            return CANNOT_CONVERT;
          }
          const yyyy = value.getFullYear();
          const mm = String(value.getMonth() + 1).padStart(2, "0");
          const dd = String(value.getDate()).padStart(2, "0");
          const hh = String(value.getHours()).padStart(2, "0");
          const min = String(value.getMinutes()).padStart(2, "0");
          return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
        },
        format: (value) => new Date(value),
      },
      number: {
        parse: (value) => {
          const d = new Date(value);
          if (isNaN(d.getTime())) {
            return CANNOT_CONVERT;
          }
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          const hh = String(d.getHours()).padStart(2, "0");
          const min = String(d.getMinutes()).padStart(2, "0");
          return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
        },
        format: (value) => new Date(value).getTime(),
      },
    },
  },
  // number/derived
  "float": {
    jsType: "number",
    localStorageRepresentation: "string",
    validate: validateNumber,
    representations: {
      string: {
        parse: convertStringToNumber,
        format: String,
      },
    },
  },
  "integer": {
    jsType: "number",
    localStorageRepresentation: "string",
    validate: (value) => {
      const numberError = validateNumber(value);
      if (numberError) {
        return numberError;
      }
      if (!Number.isInteger(value)) {
        return message("type.integer");
      }
      return null;
    },
    representations: {
      string: {
        parse: (value) => {
          const result = convertStringToNumber(value);
          if (result === CANNOT_CONVERT) {
            return CANNOT_CONVERT;
          }
          return Math.round(result);
        },
        format: String,
      },
      number: {
        parse: (value) => Math.round(value),
        format: (value) => value,
      },
    },
  },
  "ratio": {
    jsType: "number",
    localStorageRepresentation: "string",
    props: {
      min: { default: 0 },
      max: { default: 1 },
    },
    validate: validateNumber,
    representations: {
      string: {
        parse: convertStringToNumber,
        format: String,
      },
    },
  },
  "longitude": {
    jsType: "number",
    localStorageRepresentation: "string",
    props: {
      min: { default: -180 },
      max: { default: 180 },
    },
    validate: validateNumber,
    representations: {
      string: {
        parse: convertStringToNumber,
        format: String,
      },
    },
  },
  "latitude": {
    jsType: "number",
    localStorageRepresentation: "string",
    props: {
      min: { default: -90 },
      max: { default: 90 },
    },
    validate: validateNumber,
    representations: {
      string: {
        parse: convertStringToNumber,
        format: String,
      },
    },
  },
  "second": {
    jsType: "number",
    localStorageRepresentation: "string",
    props: {
      min: {
        default: 0,
        resolver: (v) => (typeof v === "string" ? durationToSeconds(v) : v),
      },
      max: {
        default: 60,
        resolver: (v) => (typeof v === "string" ? durationToSeconds(v) : v),
      },
      step: {
        default: 1,
        resolver: (v) => (typeof v === "string" ? durationToSeconds(v) : v),
      },
    },
    // canonical: number of seconds (e.g. 90)
    representations: {
      string: {
        parse: (value) => {
          if (typeof value === "string") {
            const seconds = durationToSeconds(value);
            if (typeof seconds === "number") return seconds;
          }
          return convertStringToNumber(value);
        },
        format: (value) => durationToISOString({ seconds: value }),
      },
    },
    validate: (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        return null;
      }
      return message("type.number");
    },
  },
  "minute": {
    jsType: "number",
    localStorageRepresentation: "string",
    props: {
      min: {
        default: 0,
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) / 60 : v,
      },
      max: {
        default: 60,
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) / 60 : v,
      },
      step: {
        default: 1,
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) / 60 : v,
      },
    },
    // canonical: number of minutes (e.g. 90)
    representations: {
      string: {
        parse: (value) => {
          if (typeof value === "string") {
            const seconds = durationToSeconds(value);
            if (typeof seconds === "number") return seconds / 60;
          }
          return convertStringToNumber(value);
        },
        format: (value) => durationToISOString({ minutes: value }),
      },
    },
    validate: (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        return null;
      }
      return message("type.number");
    },
  },
  "hour": {
    jsType: "number",
    localStorageRepresentation: "string",
    props: {
      min: {
        default: 0,
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) / 3600 : v,
      },
      max: {
        default: 24,
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) / 3600 : v,
      },
      step: {
        default: 1,
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) / 3600 : v,
      },
    },
    // canonical: number of hours (e.g. 1.5)
    representations: {
      string: {
        parse: (value) => {
          if (typeof value === "string") {
            const seconds = durationToSeconds(value);
            if (typeof seconds === "number") return seconds / 3600;
          }
          return convertStringToNumber(value);
        },
        format: (value) => durationToISOString({ hours: value }),
      },
    },
    validate: (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        return null;
      }
      return message("type.number");
    },
  },
  // "duration" holds an ISO 8601 duration string (e.g. "PT2H15M", "P1Y2M").
  // Human-friendly strings ("1h30min", "2 hours") are accepted on input and normalised to ISO.
  "duration": {
    jsType: "string",
    localStorageRepresentation: "string",
    props: {
      // min/max/step accept duration strings ("1hour30minute", "PT1H30M") or plain seconds.
      // Resolved to seconds so that constraint checking can compare numerically.
      min: {
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) : v,
      },
      max: {
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) : v,
      },
      step: {
        resolver: (v) =>
          typeof v === "string" ? (durationToSeconds(v) ?? v) : v,
      },
    },
    representations: {
      string: {
        // Accept ISO 8601 ("PT2H15M") and human-friendly ("1h30min") — normalise to ISO.
        parse: (value) => {
          if (typeof value !== "string") return CANNOT_CONVERT;
          const parsed = parseDuration(value);
          if (!parsed) return CANNOT_CONVERT;
          return durationToISOString(parsed) ?? CANNOT_CONVERT;
        },
        format: (value) => value,
      },
    },
    // Converts the canonical string value to seconds for min/max/step comparison.
    toComparable: (value) => durationToSeconds(value),
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.string");
      }
      const parsed = parseDuration(value);
      if (!parsed) {
        return message("type.duration.invalid");
      }
      for (const v of Object.values(parsed)) {
        if (typeof v !== "number") {
          return message("type.duration.invalid");
        }
      }
      return null;
    },
  },
  // "week" matches the value format of <input type="week">: "YYYY-Www" (e.g. "2024-W03")
  "week": {
    jsType: "string",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.week.string");
      }
      const weekRegex = /^\d{4}-W(?:0[1-9]|[1-4][0-9]|5[0-3])$/;
      if (!weekRegex.test(value)) {
        return message("type.week.format");
      }
      return null;
    },
  },
  "month": {
    jsType: "string",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        return null; // timestamp
      }
      if (value instanceof Date) {
        return isNaN(value.getTime()) ? message("type.date.invalid") : null;
      }
      if (typeof value !== "string") {
        return message("type.month.string");
      }
      const monthRegex = /^\d{4}-\d{2}$/;
      const match = monthRegex.exec(value);
      if (!match) {
        return message("type.month.format");
      }
      const month = parseInt(match[0].slice(5), 10);
      if (month < 1 || month > 12) {
        return message("type.month.range");
      }
      return null;
    },
  },
  // "year" is a plain number (e.g. 2024)
  "year": {
    jsType: "number",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return message("type.year");
      }
      return null;
    },
    representations: {
      string: {
        parse: (value) => {
          if (typeof value !== "string") {
            return CANNOT_CONVERT;
          }
          const parsed = parseInt(value, 10);
          if (!isNaN(parsed) && String(parsed) === value.trim()) {
            return parsed;
          }
          return CANNOT_CONVERT;
        },
        format: String,
      },
    },
  },
  "percentage": {
    jsType: "number",
    localStorageRepresentation: "string",
    props: {
      min: { default: 0 },
      max: { default: 100 },
    }, // canonical: number (e.g. 50)
    representations: {
      // "50%" string — also used for auto-converting string inputs
      string: {
        parse: (s) => {
          const trimmed =
            typeof s === "string" && s.endsWith("%") ? s.slice(0, -1) : s;
          const parsed = parseFloat(trimmed);
          return !isNaN(parsed) && isFinite(parsed) ? parsed : CANNOT_CONVERT;
        },
        format: (n) => `${n}%`,
      },
    },
    validate: (value) => {
      if (typeof value !== "number") {
        return message("type.percentage");
      }
      if (!Number.isFinite(value)) {
        return message("type.number.finite");
      }
      if (value < 0 || value > 100) {
        return message("type.percentage.range");
      }
      return null;
    },
  },
  // string/advanced
  "time": {
    jsType: "string",
    localStorageRepresentation: "string",
    props: {
      min: { resolver: (v) => v }, // kept as-is (HH:MM string or number of seconds)
      max: { resolver: (v) => v },
      step: { resolver: (v) => v }, // HH:MM string or number of seconds
    },
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.string");
      }
      const timeRegex = /^(?:[01]?[0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/;
      if (!timeRegex.test(value)) {
        return message("type.time.format");
      }
      return null;
    },
  },
  "email": {
    jsType: "string",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.string");
      }
      if (EMAIL_REGEX.test(value)) {
        return null;
      }
      const refusal = value.includes("@")
        ? message("type.email.invalid")
        : message("type.email.at", { value });
      // A pasted address brings the spaces around it along; the address
      // itself is the suggestion. Case is left as typed: the type accepts
      // either, and which spellings name one mailbox is the caller's call.
      const trimmed = value.trim();
      if (trimmed !== value && EMAIL_REGEX.test(trimmed)) {
        return { ...refusal, autoFix: () => trimmed };
      }
      return refusal;
    },
  },
  "url": {
    jsType: "string",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.string");
      }
      try {
        // eslint-disable-next-line no-new
        new URL(value);
        return null;
      } catch {
        return message("type.url");
      }
    },
  },
  "color": {
    jsType: "string",
    localStorageRepresentation: "string",
    validate: (value) => {
      if (typeof value !== "string") {
        return message("type.string");
      }
      const hexRegex = /^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;
      const rgbRegex =
        /^rgb\(\s*(?:[01]?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\s*,\s*(?:[01]?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\s*,\s*(?:[01]?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\s*\)$/;
      const rgbaRegex =
        /^rgba\(\s*(?:[01]?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\s*,\s*(?:[01]?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\s*,\s*(?:[01]?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\s*,\s*(?:[01]|0?\.[0-9]+)\s*\)$/;
      if (
        hexRegex.test(value) ||
        rgbRegex.test(value) ||
        rgbaRegex.test(value) ||
        wellKnownColorSet.has(value.toLowerCase())
      ) {
        return null;
      }
      return message("type.color");
    },
  },
};

const wellKnownColorSet = new Set([
  "black",
  "white",
  "red",
  "green",
  "blue",
  "yellow",
  "cyan",
  "magenta",
  "silver",
  "gray",
  "maroon",
  "olive",
  "lime",
  "aqua",
  "teal",
  "navy",
  "fuchsia",
  "purple",
  "orange",
  "pink",
  "brown",
  "gold",
  "violet",
]);
