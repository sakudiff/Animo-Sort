import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LAST_TIMETABLE_STORAGE_KEY,
  forgetLastTimetable,
  loadLastTimetable,
  saveLastTimetable,
} from '../assets/js/last-timetable.js';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    values,
  };
}

function blockedStorage() {
  const refuse = () => {
    throw new DOMException('Storage is blocked', 'SecurityError');
  };
  return { getItem: refuse, setItem: refuse, removeItem: refuse };
}

const schedule = {
  session: 'AY 2026-2027 Term 1',
  meetings: [
    {
      courseCode: 'STSP002',
      title: 'SPECIAL TOPICS',
      section: 'S30A',
      credits: 3,
      day: 'MON',
      startMinutes: 555,
      endMinutes: 645,
      startLabel: '09:15 AM',
      endLabel: '10:45 AM',
      location: 'G404B',
      expandedLocation: 'Gokongwei Hall G404B',
      buildingCode: 'G',
      buildingName: 'Gokongwei Hall',
      modality: 'room',
    },
    {
      courseCode: 'NSTP101',
      title: 'NSTP',
      section: 'N101',
      credits: 3,
      scheduled: false,
      day: null,
      startMinutes: null,
      endMinutes: null,
      startLabel: null,
      endLabel: null,
      location: null,
      expandedLocation: null,
      buildingCode: null,
      buildingName: null,
      modality: 'async',
    },
  ],
};

test('a saved timetable loads back unchanged', () => {
  const storage = memoryStorage();
  assert.equal(saveLastTimetable(schedule, storage), true);
  assert.deepEqual(loadLastTimetable(storage), schedule);
});

test('nothing stored, bad JSON, other versions and edited rows load as nothing', () => {
  const storage = memoryStorage();
  assert.equal(loadLastTimetable(storage), null);

  storage.setItem(LAST_TIMETABLE_STORAGE_KEY, '{not json');
  assert.equal(loadLastTimetable(storage), null);

  saveLastTimetable(schedule, storage);
  const record = JSON.parse(storage.getItem(LAST_TIMETABLE_STORAGE_KEY));
  storage.setItem(LAST_TIMETABLE_STORAGE_KEY, JSON.stringify({ ...record, version: 2 }));
  assert.equal(loadLastTimetable(storage), null);

  const badSession = { ...record, schedule: { ...record.schedule, session: '<b>AY</b>' } };
  storage.setItem(LAST_TIMETABLE_STORAGE_KEY, JSON.stringify(badSession));
  assert.equal(loadLastTimetable(storage), null);

  const badRow = structuredClone(record);
  badRow.schedule.meetings[0].endMinutes = 100;
  storage.setItem(LAST_TIMETABLE_STORAGE_KEY, JSON.stringify(badRow));
  assert.equal(loadLastTimetable(storage), null);

  const nullRow = structuredClone(record);
  nullRow.schedule.meetings[0] = null;
  storage.setItem(LAST_TIMETABLE_STORAGE_KEY, JSON.stringify(nullRow));
  assert.equal(loadLastTimetable(storage), null);
});

test('forgetting removes the stored timetable', () => {
  const storage = memoryStorage();
  saveLastTimetable(schedule, storage);
  forgetLastTimetable(storage);
  assert.equal(storage.values.has(LAST_TIMETABLE_STORAGE_KEY), false);
  assert.equal(loadLastTimetable(storage), null);
});

test('blocked storage is reported, not thrown', () => {
  const storage = blockedStorage();
  assert.equal(saveLastTimetable(schedule, storage), false);
  assert.equal(loadLastTimetable(storage), null);
  assert.doesNotThrow(() => forgetLastTimetable(storage));
  assert.equal(saveLastTimetable(schedule, null), false);
  assert.equal(loadLastTimetable(null), null);
});
