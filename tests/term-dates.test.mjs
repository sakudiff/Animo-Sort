import assert from 'node:assert/strict';
import test from 'node:test';

import { parseTermDates, sanitizeSchedule, validateArchershubEaf } from '../assets/js/eaf-parser.js';
import { loadLastTimetable, saveLastTimetable } from '../assets/js/last-timetable.js';

const HEADER = 'ENROLLMENT ASSESSMENT FORM ACADEMIC SESSION: AY 2025-2026 Term 3';
const TERM_3 = { startDate: '2026-05-11', endDate: '2026-08-15' };

function pagesFrom(text) {
  return [text.split(' ').map((str, index) => ({ str, x: index * 10, y: 700 }))];
}

test('an EAF without term dates gives no dates', () => {
  const result = validateArchershubEaf(pagesFrom(`${HEADER} Student Name Course Code`));
  assert.equal(result.session, 'AY 2025-2026 Term 3');
  assert.equal(result.termDates, null);
});

test('labelled term dates are read in common formats', () => {
  const samples = [
    'Term Start: May 11, 2026 Term End: August 15, 2026',
    'Start of Classes 11 May 2026 End of Term 15 Aug. 2026',
    'Term Start Date - 05/11/2026 Term End Date - 08/15/2026',
    'Term Starts 2026-05-11 Term Ends 2026-08-15',
  ];
  for (const sample of samples) {
    assert.deepEqual(validateArchershubEaf(pagesFrom(`${HEADER} ${sample}`)).termDates, TERM_3, sample);
  }
});

test('a date range next to the academic session is read', () => {
  assert.deepEqual(parseTermDates(`${HEADER} (May 11, 2026 - August 15, 2026)`), TERM_3);
  assert.deepEqual(parseTermDates(`${HEADER} 2026-05-11 to 2026-08-15`), TERM_3);
});

test('incomplete, reversed or impossible dates are ignored', () => {
  assert.equal(parseTermDates(`${HEADER} Term Start: May 11, 2026`), null);
  assert.equal(parseTermDates(`${HEADER} Term Start: August 15, 2026 Term End: May 11, 2026`), null);
  assert.equal(parseTermDates(`${HEADER} Term Start: February 30, 2026 Term End: May 11, 2026`), null);
  assert.equal(parseTermDates(`${HEADER} Printed on May 11, 2026`), null);
});

const meeting = {
  courseCode: 'GEMATMW',
  title: 'MATHEMATICS IN THE MODERN WORLD',
  section: 'S11',
  credits: 3,
  day: 'MON',
  startMinutes: 540,
  endMinutes: 630,
  startLabel: '09:00 AM',
  endLabel: '10:30 AM',
  location: 'G304',
  expandedLocation: 'Gokongwei Hall 304',
  buildingCode: 'G',
  buildingName: 'Gokongwei Hall',
  modality: 'f2f',
};

test('the schedule carries term dates only when both are valid', () => {
  const rows = [{ meetings: [meeting] }];
  assert.deepEqual(sanitizeSchedule('AY 2025-2026 Term 3', rows, TERM_3).termDates, TERM_3);
  assert.equal('termDates' in sanitizeSchedule('AY 2025-2026 Term 3', rows), false);
  const bad = { startDate: '2026-13-01', endDate: '2026-08-15' };
  assert.equal('termDates' in sanitizeSchedule('AY 2025-2026 Term 3', rows, bad), false);
});

test('the stored last timetable keeps its term dates', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  const schedule = sanitizeSchedule('AY 2025-2026 Term 3', [{ meetings: [meeting] }], TERM_3);
  assert.equal(saveLastTimetable(schedule, storage), true);
  assert.deepEqual(loadLastTimetable(storage).termDates, TERM_3);
});
