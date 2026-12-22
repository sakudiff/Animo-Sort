import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  MAX_CANVAS_PIXELS,
  blockColors,
  createScheduleSvg,
  downloadSchedulePng,
  pngScale,
  wrapText,
  estimateTextWidth,
  getTimelineLayout,
  meetingBlockText,
} from '../assets/js/export.js';
import {
  createDefaultProfile,
  createProfile,
  resolveScheduleEntries,
  setCourseColor,
  setSectionCustomization,
} from '../assets/js/customization.js';

const SAMPLE = JSON.parse(readFileSync(new URL('./fixtures/sample-8-courses.json', import.meta.url)));

function meeting(courseCode, title, startMinutes, endMinutes, location, startLabel = '07:00 PM', endLabel = '08:00 PM', day = 'MON') {
  return {
    courseCode,
    title,
    section: courseCode === 'THSST2' ? 'S05' : 'S30A',
    credits: 3,
    day,
    startMinutes,
    endMinutes,
    startLabel,
    endLabel,
    location,
    expandedLocation: location,
  };
}

const one = (meetings) => ({ session: 'AY 2026-2027 Term 1', meetings });

// Every line of every block fits its block's width, the lines fit its height,
// and nothing is shortened with an ellipsis.
function assertNothingCut(schedule, options = {}) {
  const showTitles = options.showCourseTitles !== false;
  const layout = getTimelineLayout(schedule, showTitles, options.profile || createDefaultProfile());
  for (const column of layout.days) {
    for (const item of column.items) {
      const height = ((item.effective.endMinutes - item.effective.startMinutes) / 60) * layout.hourHeight;
      assert.ok(item.layout.height <= height, `${item.resolved.meetingId} needs ${item.layout.height} > ${height}`);
      for (const line of item.layout.items) {
        assert.ok(!line.text.includes('…'), line.text);
        const right = line.x + estimateTextWidth(line.text, line.size, line.weight);
        assert.ok(right <= item.blockWidth - item.layout.paddingX + 0.01, `${line.text} runs past its block`);
        assert.ok(line.top + line.lineHeight <= item.layout.height, `${line.text} below its block`);
      }
    }
  }
  const svg = createScheduleSvg(schedule, options);
  assert.doesNotMatch(svg, /…/);
  return { layout, svg };
}

test('block text matches the timetable: code, section, title case, professor, room, time', () => {
  let profile = createProfile('Order');
  profile = setSectionCustomization(profile, 'STSP002', 'S30A', { mode: 'f2f', professor: 'Prof. Santos & Co.' });
  const schedule = one([meeting('STSP002', 'SPECIAL TOPICS', 555, 645, 'G404B', '09:15 AM', '10:45 AM')]);
  const [entry] = resolveScheduleEntries(schedule, profile);
  assert.deepEqual(meetingBlockText(entry.meeting, entry.resolved), {
    code: 'STSP002',
    section: 'S30A',
    title: 'Special Topics',
    professor: 'Prof. Santos & Co.',
    location: 'G404B · F2F',
    time: '9:15 AM – 10:45 AM',
  });
  const svg = createScheduleSvg(schedule, { profile });
  const order = ['>STSP002<', '>S30A<', '>Special Topics<', '>Prof. Santos &amp; Co.<', '>G404B · F2F<', '>9:15 AM – 10:45 AM<'];
  const positions = order.map((text) => svg.indexOf(text));
  assert.ok(positions.every((position) => position > 0), positions.join());
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.doesNotMatch(svg, /Room:|Professor:|Time:/);
});

test('omits the professor when none is set and the title when full names are off', () => {
  const schedule = one([meeting('STSP002', 'SPECIAL TOPICS', 555, 645, 'Online', '09:15 AM', '10:45 AM')]);
  const svg = createScheduleSvg(schedule, { showCourseTitles: false });
  assert.match(svg, />Online</);
  assert.doesNotMatch(svg, /class="professor"/);
  assert.doesNotMatch(svg, /Special Topics/);
});

test('long titles, names and rooms wrap and the hours grow until nothing is cut', () => {
  const short = one([meeting('STSP002', 'SPECIAL TOPICS', 555, 600, 'G404B')]);
  const long = one([meeting('STSP002', 'ADVANCED DISTRIBUTED SYSTEMS AND SOFTWARE ARCHITECTURE FOR RESEARCH', 555, 600, 'Brother Andrew Gonzalez Hall Room 1204 Multipurpose Laboratory Annex')]);
  let profile = createProfile('Long');
  profile = setSectionCustomization(profile, 'STSP002', 'S30A', {
    professor: 'Maria Clarissa Concepcion Villanueva-Santiago de los Reyes',
  });
  const shortLayout = getTimelineLayout(short, true, createProfile('Short'));
  const { layout, svg } = assertNothingCut(long, { profile });
  assert.ok(layout.hourHeight > shortLayout.hourHeight);
  assert.ok(layout.svgHeight > shortLayout.svgHeight);
  assert.ok((svg.match(/class="title"/g) || []).length >= 3, 'the title wraps over several lines');
  assert.ok((svg.match(/class="location"/g) || []).length >= 2, 'the room wraps');
});

test('nothing is cut in the sample in every class style, theme and title setting', () => {
  for (const classStyle of ['frosted', 'bold', 'soft']) {
    for (const theme of ['light', 'dark']) {
      for (const showCourseTitles of [true, false]) {
        assertNothingCut(SAMPLE, { classStyle, theme, showCourseTitles });
      }
    }
  }
});

test('overlapping classes get lanes wide enough for their words', () => {
  const schedule = one([
    meeting('GEMATMW', 'MATHEMATICS IN THE MODERN WORLD', 540, 630, 'G301', '09:00 AM', '10:30 AM'),
    meeting('LCFAITH', 'FAITH WORTH LIVING', 570, 660, 'St. Joseph Hall 404', '09:30 AM', '11:00 AM'),
    meeting('NSTPCW1', 'CIVIC WELFARE TRAINING SERVICE', 600, 690, 'Online', '10:00 AM', '11:30 AM'),
    meeting('FACEDIFF1', 'FINANCIAL ACCOUNTING', 615, 660, 'Y409', '10:15 AM', '11:00 AM'),
  ]);
  const { layout } = assertNothingCut(schedule);
  const monday = layout.days.find((column) => column.day === 'MON');
  assert.equal(monday.items[0].lanes, 4);
  for (const item of monday.items) {
    const words = new Set(item.text.title.split(' '));
    for (const line of item.layout.items.filter((entry) => entry.role === 'title')) {
      for (const word of line.text.split(' ')) assert.ok(words.has(word), `"${word}" is part of a word`);
    }
  }
  const lefts = monday.items.map((item) => item.blockX).sort((a, b) => a - b);
  for (let i = 1; i < lefts.length; i += 1) {
    const previous = monday.items.find((item) => item.blockX === lefts[i - 1]);
    assert.ok(previous.blockX + previous.blockWidth <= lefts[i], 'lanes do not overlap');
  }
});

test('custom colours and class styles follow timetable.css', () => {
  let profile = createProfile('Colour');
  profile = setCourseColor(profile, 'STSP002', '#d946ef');
  const schedule = one([meeting('STSP002', 'SPECIAL TOPICS', 555, 645, 'G404B')]);
  const frosted = createScheduleSvg(schedule, { profile });
  assert.match(frosted, /fill="#d946ef" fill-opacity="0.2"/);
  const bold = createScheduleSvg(schedule, { profile, classStyle: 'bold' });
  assert.match(bold, /class="code"[^>]*fill="#ffffff"/);
  const soft = blockColors('#d946ef', 'soft', 'light');
  assert.deepEqual(soft.pane, ['#d946ef', 0.24]);
  assert.notDeepEqual(blockColors('#d946ef', 'frosted', 'dark'), blockColors('#d946ef', 'frosted', 'light'));
});

test('light and dark images use the page tokens', () => {
  const schedule = one([meeting('STSP002', 'SPECIAL TOPICS', 555, 645, 'G404B')]);
  const page = (svg) => /<rect width="[0-9.]+" height="[0-9.]+" fill="(#[0-9a-f]{6})"\/>/.exec(svg)[1];
  const light = page(createScheduleSvg(schedule, { theme: 'light' }));
  const dark = page(createScheduleSvg(schedule, { theme: 'dark' }));
  assert.notEqual(light, dark);
  assert.ok(Number.parseInt(light.slice(1, 3), 16) > 200);
  assert.ok(Number.parseInt(dark.slice(1, 3), 16) < 40);
});

test('keeps the AnimoSort footer credit', () => {
  const svg = createScheduleSvg(one([meeting('STSP002', 'SPECIAL TOPICS', 555, 645, 'G404B')]), { theme: 'light' });
  assert.match(svg, /made with <tspan font-weight="bold" fill="#[0-9a-f]{6}">Animo<\/tspan><tspan font-weight="bold" font-style="italic" fill="#087830">Sort<\/tspan>/);
});

test('exports resolved manual identity and time while omitting an unplaced async entry', () => {
  const asyncMeeting = {
    id: 'NSTP1::S01::0',
    courseCode: 'NSTP1',
    title: 'NATIONAL SERVICE TRAINING',
    section: 'S01',
    credits: 3,
    day: null,
    startMinutes: null,
    endMinutes: null,
    startLabel: null,
    endLabel: null,
    location: null,
    expandedLocation: null,
    modality: 'async',
    scheduled: false,
  };
  let profile = createProfile('Manual export');
  profile = setSectionCustomization(profile, 'NSTP1', 'S01', {
    courseCode: 'NSTP',
    title: 'Community Engagement',
    time: { day: 'SAT', startMinutes: 480, endMinutes: 600 },
    room: 'Online',
  });
  const unresolved = { ...asyncMeeting, id: 'NSTP2::S01::0', courseCode: 'NSTP2' };
  const svg = createScheduleSvg(one([asyncMeeting, unresolved]), { profile });

  assert.match(svg, />NSTP</);
  assert.match(svg, />S01</);
  assert.match(svg, />Community Engagement</);
  assert.match(svg, />Online</);
  assert.doesNotMatch(svg, />NSTP2</);
});

test('blocks an export when every effective meeting remains unplaced', () => {
  const asyncMeeting = {
    id: 'NSTP1::S01::0',
    courseCode: 'NSTP1',
    title: 'NATIONAL SERVICE TRAINING',
    section: 'S01',
    credits: 3,
    day: null,
    startMinutes: null,
    endMinutes: null,
    startLabel: null,
    endLabel: null,
    location: null,
    expandedLocation: null,
    modality: 'async',
    scheduled: false,
  };
  assert.throws(() => createScheduleSvg(one([asyncMeeting])), /No scheduled meetings are available for export/);
});

test('scales SVG root width and height while keeping internal viewBox coordinates', () => {
  const schedule = one([meeting('STSP002', 'SPECIAL TOPICS', 555, 645, 'G404B')]);
  const { svgWidth, svgHeight } = getTimelineLayout(schedule, true);
  const scaledSvg = createScheduleSvg(schedule, { scale: 2 });
  const root = /<svg[^>]*width="([0-9.]+)"[^>]*height="([0-9.]+)"[^>]*viewBox="([0-9. ]+)"/.exec(scaledSvg);

  assert.ok(root);
  assert.equal(svgWidth, 1400);
  assert.equal(root[1], '2800');
  assert.equal(root[3], `0 0 1400 ${svgHeight}`);
  assert.equal(Number(root[2]), svgHeight * 2);
});

test('draws no today highlight or current-time line, whatever the date', () => {
  const RealDate = globalThis.Date;
  // Tuesday 22 December 2026, 1 PM local time.
  const fixed = new RealDate(2026, 11, 22, 13, 0, 0).getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [fixed]));
    }

    static now() {
      return fixed;
    }
  };
  let svg;
  try {
    assert.equal(new Date().getDay(), 2);
    svg = createScheduleSvg(SAMPLE, { theme: 'light' });
  } finally {
    globalThis.Date = RealDate;
  }
  const strokes = new Set([...svg.matchAll(/<line [^>]*stroke="(#[0-9a-f]{6})"/g)].map((match) => match[1]));
  assert.deepEqual([...strokes], ['#141e19'], 'only grid and frame lines are drawn');
  assert.doesNotMatch(svg, /now|today|aria-current/i);
  const dayGroup = (day) => {
    const match = new RegExp(`<g class="day" data-day="${day}" transform="[^"]+">([\\s\\S]*?)</g>`).exec(svg);
    assert.ok(match, day);
    return match[1];
  };
  const tuesday = dayGroup('TUE');
  const monday = dayGroup('MON');
  assert.doesNotMatch(tuesday, /<rect/);
  assert.equal(tuesday.replace('>Tue<', '>DAY<'), monday.replace('>Mon<', '>DAY<'));
});

test('caps the PNG scale so the canvas stays within the iOS Safari pixel limit', () => {
  assert.equal(pngScale(1400, 741), 2);
  assert.equal(pngScale(1400, 2995, 2), 2);
  const scale = pngScale(1400, 3687, 2);
  assert.ok(scale < 2 && scale > 1.5, String(scale));
  assert.ok(Math.round(1400 * scale) * Math.round(3687 * scale) <= MAX_CANVAS_PIXELS);
  assert.ok(Math.round(1400 * (scale + 0.01)) * Math.round(3687 * (scale + 0.01)) > MAX_CANVAS_PIXELS);
});

// A minimal browser stand-in: the SVG image loads at once and the canvas
// behaves like one iOS Safari refused to draw.
function fakeBrowser({ blob = null, dataUrl = 'data:,' } = {}) {
  const canvases = [];
  const clicks = [];
  const saved = {
    document: globalThis.document,
    Image: globalThis.Image,
  };
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            fillRect() {},
            drawImage() {},
            measureText: (text) => ({ width: String(text).length * 55 }),
          }),
          toBlob: (callback) => callback(blob),
          toDataURL: () => dataUrl,
        };
        canvases.push(canvas);
        return canvas;
      }
      return { style: {}, click() { clicks.push(this.download); }, remove() {} };
    },
    body: { appendChild() {} },
  };
  globalThis.Image = class {
    set src(value) {
      this.value = value;
      queueMicrotask(() => this.onload());
    }
  };
  const restore = () => {
    globalThis.document = saved.document;
    globalThis.Image = saved.Image;
  };
  return { canvases, clicks, restore };
}

test('a canvas the browser could not draw is reported as a failure, not saved', async () => {
  const fake = fakeBrowser();
  try {
    await assert.rejects(downloadSchedulePng(SAMPLE), /could not be saved/);
    assert.deepEqual(fake.clicks, []);
  } finally {
    fake.restore();
  }
});

test('a tall timetable is drawn on a canvas within the pixel limit', async () => {
  const tall = one(Array.from({ length: 15 }, (_, hour) =>
    meeting('STSP002', 'SPECIAL TOPICS', 420 + hour * 60, 465 + hour * 60, 'G404B', '07:00 AM', '07:45 AM')));
  const fake = fakeBrowser({ dataUrl: 'data:image/png;base64,AAAA' });
  try {
    await downloadSchedulePng(tall, { scale: 4 });
    const [, canvas] = fake.canvases;
    assert.ok(canvas.width * canvas.height <= MAX_CANVAS_PIXELS, `${canvas.width}x${canvas.height}`);
    assert.deepEqual(fake.clicks, ['animo-sort-schedule.png']);
  } finally {
    fake.restore();
  }
});

test('the image hyphenates a word only when it is wider than its line', () => {
  const measure = (text, size) => String(text).length * size * 0.5;
  assert.deepEqual(wrapText('Introduction to Macroeconomics', 100, 10, 500, measure), ['Introduction to', 'Macroeconomics']);
  const lines = wrapText('Introduction', 40, 10, 500, measure);
  assert.ok(lines.length > 1);
  assert.ok(lines.slice(0, -1).every((line) => line.endsWith('-')), lines.join('|'));
  assert.equal(lines.join('').replace(/-/g, ''), 'Introduction');
  assert.ok(lines.every((line) => measure(line, 10) <= 40), lines.join('|'));
});

test('a short late class outside the standard periods stays inside the timeline', () => {
  const schedule = one([
    meeting('LCASEAN', 'THE FILIPINO AND ASEAN', 450, 540, 'Online', '07:30 AM', '09:00 AM'),
    meeting('THSST2', 'THESIS IN SOFTWARE TECHNOLOGY 2', 1260, 1290, 'Room not specified', '09:00 PM', '09:30 PM'),
  ]);
  const layout = getTimelineLayout(schedule, true);
  assert.ok(layout.canvasStart <= 450, `timeline starts at ${layout.canvasStart}`);
  assert.ok(layout.canvasEnd >= 1290, `timeline ends at ${layout.canvasEnd}`);
  const late = layout.days.flatMap((day) => day.items).find((item) => item.meeting.courseCode === 'THSST2');
  const bottom = layout.bodyTop + ((1290 - layout.canvasStart) / 60) * layout.hourHeight;
  assert.ok(bottom <= layout.gridBottom + 0.01, 'the late class ends inside the grid');
  assert.ok(layout.gridBottom <= layout.svgHeight);
  assert.ok(late.text.time.includes('9:00 PM') && late.text.time.includes('9:30 PM'), late.text.time);
  assertNothingCut(schedule);
});

test('a single letter wider than its line does not hang the wrap', () => {
  const measure = (text, size) => String(text).length * size;
  assert.deepEqual(wrapText('W', 5, 10, 500, measure), ['W']);
  assert.deepEqual(wrapText('Wide', 5, 10, 500, measure), ['W-', 'i-', 'd-', 'e']);
});
