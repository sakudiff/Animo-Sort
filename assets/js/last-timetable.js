// Keeps the last parsed timetable in this browser so it can be reopened
// without the PDF. Only the parsed schedule is kept, never the file.

import { EafParseError, sanitizeSchedule } from './eaf-parser.js?v=0.5.0';

export const LAST_TIMETABLE_STORAGE_KEY = 'animosort_last_timetable_v1';
const LAST_TIMETABLE_FORMAT = 'animosort-last-timetable';
const LAST_TIMETABLE_VERSION = 1;
const SESSION_PATTERN = /^AY \d{4}-\d{4} Term \d+$/;

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

export function saveLastTimetable(schedule, storage = defaultStorage()) {
  if (!storage) return false;
  const record = {
    format: LAST_TIMETABLE_FORMAT,
    version: LAST_TIMETABLE_VERSION,
    schedule: {
      session: schedule.session,
      meetings: schedule.meetings,
      ...(schedule.termDates ? { termDates: schedule.termDates } : {}),
    },
  };
  try {
    storage.setItem(LAST_TIMETABLE_STORAGE_KEY, JSON.stringify(record));
    return true;
  } catch (error) {
    if (error instanceof DOMException) return false;
    throw error;
  }
}

// Storage can be edited by hand or left by an older version, so the record is
// checked with the same rules the parser applies before a schedule is shown.
export function loadLastTimetable(storage = defaultStorage()) {
  if (!storage) return null;
  let record;
  try {
    record = JSON.parse(storage.getItem(LAST_TIMETABLE_STORAGE_KEY) || 'null');
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof DOMException) return null;
    throw error;
  }
  if (record?.format !== LAST_TIMETABLE_FORMAT || record.version !== LAST_TIMETABLE_VERSION) return null;
  const session = record.schedule?.session;
  const meetings = record.schedule?.meetings;
  if (typeof session !== 'string' || !SESSION_PATTERN.test(session)) return null;
  if (!Array.isArray(meetings) || !meetings.length) return null;
  try {
    return sanitizeSchedule(session, [{ meetings }], record.schedule.termDates);
  } catch (error) {
    if (error instanceof EafParseError || error instanceof TypeError) return null;
    throw error;
  }
}

export function forgetLastTimetable(storage = defaultStorage()) {
  if (!storage) return;
  try {
    storage.removeItem(LAST_TIMETABLE_STORAGE_KEY);
  } catch (error) {
    // Blocked storage has nothing this page can remove.
    if (!(error instanceof DOMException)) throw error;
  }
}
