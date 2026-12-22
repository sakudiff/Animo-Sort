import assert from 'node:assert/strict';
import test from 'node:test';

import { formatCalendarDownloadStatus, getPairChoiceDraftPatch, isInAppBrowser } from '../assets/js/app.js';
import {
  applySyncConflictChoice,
  createDefaultProfile,
  getPairCustomizationState,
  resolveScheduleEntries,
  setMeetingAutomaticOverride,
  setSectionCustomization,
} from '../assets/js/customization.js';

function meeting(overrides = {}) {
  return {
    id: 'STSP002::S30A::0',
    meetingOrdinal: 0,
    courseCode: 'STSP002',
    title: 'SPECIAL TOPICS',
    section: 'S30A',
    day: 'MON',
    startMinutes: 480,
    endMinutes: 570,
    location: 'G404B',
    modality: 'room',
    ...overrides,
  };
}

test('saved Automatic state still allows an explicit time edit to join the pair', () => {
  const first = meeting();
  const second = meeting({
    id: 'STSP002::S30A::1',
    meetingOrdinal: 1,
    day: 'THU',
    startMinutes: 600,
    endMinutes: 690,
  });
  const schedule = { meetings: [first, second] };
  let profile = setSectionCustomization(createDefaultProfile(), 'STSP002', 'S30A', {
    mode: 'online',
    room: 'Zoom',
  });
  profile = setMeetingAutomaticOverride(profile, 'STSP002', 'S30A', first.id);
  const pairState = getPairCustomizationState(schedule, profile, first, 'meeting');
  const fullDraft = {
    courseCode: first.courseCode,
    section: first.section,
    title: first.title,
    time: { day: 'FRI', startMinutes: 780, endMinutes: 870 },
    room: first.location,
    professor: '',
    mode: 'inherit',
  };
  const editorState = {
    automaticReset: false,
    storedOverride: { automatic: true },
    changedFields: new Set(['time']),
  };

  const draftPatch = getPairChoiceDraftPatch(fullDraft, editorState);
  assert.deepEqual(draftPatch, { time: fullDraft.time });

  const next = applySyncConflictChoice(profile, {
    schedule,
    selectedMeeting: first,
    pairState,
    draftPatch,
    changedFields: editorState.changedFields,
  }, 'use-current-for-pair');
  const entries = resolveScheduleEntries(schedule, next);

  assert.deepEqual(entries.map(({ resolved }) => [resolved.day, resolved.startMinutes, resolved.endMinutes]), [
    ['FRI', 780, 870],
    ['FRI', 780, 870],
  ]);
});

test('an active Automatic reset still suppresses the untouched draft', () => {
  const draft = {
    courseCode: 'STSP002',
    time: { day: 'MON', startMinutes: 480, endMinutes: 570 },
  };

  assert.deepEqual(getPairChoiceDraftPatch(draft, {
    automaticReset: true,
    changedFields: new Set(['time']),
  }), {});
});

test('Facebook, Messenger and Instagram browsers are detected from the user agent', () => {
  assert.equal(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0.0.0;FBBV/1]'), true);
  assert.equal(isInAppBrowser('Mozilla/5.0 (Linux; Android 14) Chrome/124.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/460.0.0.0;]'), true);
  assert.equal(isInAppBrowser('Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 320.0.0.0'), true);
  assert.equal(isInAppBrowser('Mozilla/5.0 (X11; Linux x86_64) Chrome/124.0 Safari/537.36'), false);
  assert.equal(isInAppBrowser('Mozilla/5.0 (Macintosh) Version/17.0 Safari/605.1.15'), false);
  assert.equal(isInAppBrowser(undefined), false);
});

test('calendar result text counts saved and left-out classes', () => {
  assert.equal(
    formatCalendarDownloadStatus({ exportedCount: 40, unresolvedCount: 0, outsideRangeCount: 0 }),
    'Calendar file saved with 40 weekly classes.',
  );
  assert.equal(
    formatCalendarDownloadStatus({ exportedCount: 1, unresolvedCount: 1, outsideRangeCount: 2 }),
    'Calendar file saved with 1 weekly class. 1 class has no time, so it was left out. Add its time to include it. 2 classes fall outside your dates and were left out.',
  );
});
