import { DAY_ORDER } from './eaf-parser.js?v=0.5.0';
import {
  COURSE_PALETTES,
  buildCourseColorMap,
  createCustomPalette,
  createDefaultProfile,
  formatMeetingMetadataLines,
  getPaletteById,
  normalizeCourseCode,
  resolveScheduleEntries,
} from './customization.js?v=0.5.0';
import { displayTitle } from './title-case.js?v=0.5.0';

// Keep the palette helpers available to existing direct consumers while the
// implementation remains centralized in customization.js.
export { COURSE_PALETTES, buildCourseColorMap, createCustomPalette, getPaletteById };

// The saved image is the Week view drawn again as an SVG: the same grid,
// colours, class styles and block text as timetable.css, at a fixed width.
// Nothing in it depends on today's date, so every day is drawn the same way.

const PNG_FILENAME = 'animo-sort-schedule.png';
const BASE_WIDTH = 1400;
const MARGIN = 40;
const GUTTER = 56;
const DAY_HEAD = 48;
const FRAME_RADIUS = 16;
const GRID_TOP = 116;
const FOOTER = 56;
const MIN_HOUR_HEIGHT = 40;
const DAY_SHORT = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat' };
export const FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, system-ui, 'SF Pro Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const CODE_BREAK = /(?<=[A-Za-z])(?=\d)/;
// Block sizes from timetable.css.
const GAP_X = 3;
const PANE_INSET_Y = 1.5;
const RIM_WIDTH = 1.5;
const BLOCK_RADIUS = 9;
const CODE_MIN = 9;
const CODE_MAX = 13;
const SECTION_SIZE = 11;
const SECTION_GAP = 5;
const ROW_GAP = 1;
const CODE_LINE = 1.15;
const TEXT_LINE = 1.2;
const MIN_LANE_WIDTH = 64;
const SLACK = 1;
const CLASS_STYLES = ['frosted', 'bold', 'soft'];

export function escapeSvgText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatExportTitle(schedule) {
  if (schedule && typeof schedule.session === 'string' && schedule.session.trim()) {
    return schedule.session.trim();
  }
  return 'Weekly Timetable';
}

// ---- Colour: the same mixes timetable.css asks the browser for ------------

function hexToRgb(hex) {
  const value = String(hex).trim().replace('#', '');
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value;
  const number = Number.parseInt(full.slice(0, 6), 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255].map((c) => c / 255);
}

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklab([r, g, b]) {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, fromLinear(c))));
}

const oklch = (L, C, h) => oklabToRgb([L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)]);

function mixOklab(a, b, share) {
  const [x, y] = [rgbToOklab(a), rgbToOklab(b)];
  return oklabToRgb(x.map((value, i) => value * share + y[i] * (1 - share)));
}

const mixSrgb = (a, b, share) => a.map((value, i) => value * share + b[i] * (1 - share));

function toHex(rgb) {
  return `#${rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
}

const WHITE = [1, 1, 1];
const BLACK = [0, 0, 0];

// Each colour is [hex, opacity] so SVG can draw it with fill-opacity.
const THEMES = {
  light: {
    page: [toHex(oklch(0.956, 0.006, 160)), 1],
    surface: [toHex(oklch(0.994, 0.002, 160)), 1],
    line: ['#141e19', 0.1],
    grid: ['#141e19', 0.08],
    text1: [toHex(oklch(0.17, 0.008, 160)), 1],
    text2: [toHex(oklch(0.38, 0.012, 160)), 1],
    text3: [toHex(oklch(0.48, 0.012, 160)), 1],
    accent: ['#087830', 1],
  },
  dark: {
    page: [toHex(oklch(0.125, 0.006, 160)), 1],
    surface: [toHex(oklch(0.2, 0.008, 160)), 1],
    line: ['#ffffff', 0.12],
    grid: ['#ffffff', 0.08],
    text1: [toHex(oklch(0.96, 0.004, 160)), 1],
    text2: [toHex(oklch(0.83, 0.008, 160)), 1],
    text3: [toHex(oklch(0.7, 0.01, 160)), 1],
    accent: ['#34d067', 1],
  },
};

function rgbToOklch(rgb) {
  const [L, a, b] = rgbToOklab(rgb);
  return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
}

// Pane, frame and text colours of one class block, as in timetable.css.
export function blockColors(swatchHex, classStyle = 'frosted', themeName = 'light') {
  const swatch = hexToRgb(swatchHex);
  const dark = themeName === 'dark';
  const theme = THEMES[dark ? 'dark' : 'light'];
  if (classStyle === 'bold') {
    const [, chroma, hue] = rgbToOklch(swatch);
    const solid = dark
      ? oklch(0.56, Math.min(chroma * 1.8, 0.17), hue)
      : oklch(0.38, Math.min(chroma * 1.5, 0.17), hue);
    return {
      pane: [toHex(solid), 0.8],
      rim: ['#ffffff', dark ? 0.24 : 0.3],
      ink: ['#ffffff', 1],
      ink2: ['#ffffff', 0.92],
    };
  }
  if (classStyle === 'soft') {
    return {
      pane: [toHex(swatch), dark ? 0.36 : 0.24],
      rim: [toHex(mixSrgb(swatch, WHITE, dark ? 0.62 : 0.58)), 1],
      ink: theme.text1,
      ink2: theme.text2,
    };
  }
  const ink = dark ? mixOklab(swatch, WHITE, 0.45) : mixOklab(swatch, BLACK, 0.58);
  return {
    pane: [toHex(swatch), dark ? 0.3 : 0.2],
    rim: [toHex(mixOklab(swatch, WHITE, dark ? 0.7 : 0.62)), dark ? 0.55 : 0.8],
    ink: [toHex(ink), 1],
    ink2: [toHex(ink), 1],
  };
}

const paint = ([hex, opacity], kind = 'fill') =>
  `${kind}="${hex}"${opacity < 1 ? ` ${kind}-opacity="${opacity}"` : ''}`;

// ---- Text measuring ------------------------------------------------------

// Average Arial advance widths in thousandths of an em, used only where no
// canvas exists (Node tests). In a browser the export measures with canvas in
// the same font stack the SVG is drawn with.
const ARIAL = (() => {
  const widths = {};
  const groups = [
    [' !,./:;I[\\]fijlt|', 278], ['"', 355], ['#$0123456789?L_abdeghnopqu', 556],
    ['%', 889], ['&ABEKPSVXY', 667], ["'", 191], ['()-`r', 333], ['*', 389],
    ['+<=>~', 584], ['@', 1015], ['CDHNRUw', 722], ['FTZ', 611], ['GOQ', 778],
    ['J', 500], ['Mm', 833], ['W', 944], ['^', 469], ['cksvxyz', 500], ['{}', 334],
  ];
  for (const [chars, width] of groups) for (const char of chars) widths[char] = width;
  widths[' '] = 278;
  widths['·'] = 278;
  widths['–'] = 556;
  return widths;
})();

export function estimateTextWidth(text, size, weight = 500) {
  let units = 0;
  for (const char of String(text)) units += ARIAL[char] ?? 600;
  const boldness = Number(weight) >= 600 ? 1.1 : 1;
  return (units / 1000) * size * boldness * 1.05;
}

function canvasMeasurer() {
  if (typeof document === 'undefined') return null;
  const context = document.createElement('canvas').getContext?.('2d');
  if (!context) return null;
  const cache = new Map();
  return (text, size, weight = 500) => {
    const key = `${weight}|${text}`;
    if (!cache.has(key)) {
      context.font = `${weight} 100px ${FONT_FAMILY}`;
      cache.set(key, context.measureText(String(text)).width / 100);
    }
    return cache.get(key) * size * 1.02;
  };
}

// ---- Block text and layout ----------------------------------------------

function stripLabel(text, label) {
  return String(text || '').replace(label, '');
}

// The text a class block shows, shared by the timetable and the image.
export function meetingBlockText(meeting, resolved) {
  const lines = formatMeetingMetadataLines(meeting, resolved);
  return {
    code: String(resolved.courseCode),
    section: String(resolved.section),
    title: displayTitle(resolved.title),
    professor: resolved.professor || '',
    location: stripLabel(lines.locationMode, /^(Room|Mode):\s*/),
    time: stripLabel(lines.time, /^Time:\s*/)
      .replace(/\b0(\d):/g, '$1:')
      .replace(' - ', ' – '),
  };
}

const clamp = (min, value, max) => Math.min(max, Math.max(min, value));

// Where a word too wide for the line is split. The image widens its columns
// for whole words first, so this only runs for words wider than any column.
// It ends the piece with a hyphen and moves the break back a little to the
// nearest vowel followed by a consonant, a rough syllable boundary.
function splitWord(word, maxWidth, size, weight, measure) {
  let cut = word.length - 1;
  while (cut > 1 && measure(`${word.slice(0, cut)}-`, size, weight) > maxWidth) cut -= 1;
  const vowel = /[aeiouy]/i;
  for (let at = cut; at > Math.max(1, cut - 3); at -= 1) {
    if (vowel.test(word[at - 1]) && /[a-z]/i.test(word[at]) && !vowel.test(word[at])) return at;
  }
  return Math.max(1, cut);
}

// Greedy word wrap, hyphenating a word only when it is wider than the line.
export function wrapText(text, maxWidth, size, weight, measure) {
  const lines = [];
  let line = '';
  const fits = (value) => measure(value, size, weight) <= maxWidth;
  for (const word of String(text).trim().split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    let rest = word;
    while (rest.length > 1 && !fits(rest)) {
      const cut = splitWord(rest, maxWidth, size, weight, measure);
      lines.push(`${rest.slice(0, cut)}-`);
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines;
}

function longestWord(text, size, weight, measure) {
  return Math.max(0, ...String(text).split(/\s+/).filter(Boolean).map((w) => measure(w, size, weight)));
}

// The smallest content width at which `text` keeps its words whole, for text
// sized clamp(min, ratio * width, max) as in timetable.css.
function widthForWords(text, min, ratio, max, weight, measure) {
  if (!String(text).trim()) return 0;
  for (let width = 0; width <= 600; width += 0.5) {
    if (longestWord(text, clamp(min, ratio * width, max), weight, measure) <= width) return width;
  }
  return 600;
}

function blockPadding(isOverlap) {
  return isOverlap ? { x: 4, y: 5 } : { x: 8, y: 6 };
}

function codeSegments(code) {
  return code.split(CODE_BREAK);
}

// The narrowest lane this block can use without breaking a code part, a
// section or (for the image, which can grow wider) a word.
function laneNeed(text, showTitles, isOverlap, measure) {
  const pad = blockPadding(isOverlap);
  const code = Math.max(...codeSegments(text.code).map((part) => measure(part, CODE_MIN, 700)));
  const section = measure(text.section, SECTION_SIZE, 500);
  const words = Math.max(
    showTitles ? widthForWords(text.title, 9, 0.18, 11.5, 500, measure) : 0,
    widthForWords(`${text.professor} ${text.location} ${text.time}`, 8.5, 0.16, 11.5, 500, measure),
  );
  const content = Math.max(code, section, words) + SLACK;
  return Math.max(content + 2 * pad.x, isOverlap ? MIN_LANE_WIDTH : 0);
}

// Lines of one block at a given width, top to bottom, with offsets from the
// block's top edge, and the height the block needs.
export function layoutBlock(text, width, { showTitles = true, isOverlap = false, measure }) {
  const pad = blockPadding(isOverlap);
  const content = width - 2 * pad.x;
  const items = [];
  let y = pad.y;

  const codeAll = measure(text.code, 1, 700) * 1.04;
  const codeSize = clamp(CODE_MIN, content / codeAll, CODE_MAX);
  const codeLines = [];
  for (const part of codeSegments(text.code)) {
    const last = codeLines.length - 1;
    if (last >= 0 && measure(codeLines[last] + part, codeSize, 700) <= content) codeLines[last] += part;
    else codeLines.push(part);
  }
  const codeHeight = codeSize * CODE_LINE;
  codeLines.forEach((line, index) => {
    items.push({ role: 'code', text: line, size: codeSize, weight: 700, top: y + index * codeHeight, lineHeight: codeHeight, x: pad.x });
  });
  const lastCodeWidth = measure(codeLines[codeLines.length - 1], codeSize, 700);
  const sectionWidth = measure(text.section, SECTION_SIZE, 500);
  const sectionInline = lastCodeWidth + SECTION_GAP + sectionWidth <= content;
  y += codeLines.length * codeHeight;
  if (text.section) {
    if (sectionInline) {
      items.push({ role: 'section', text: text.section, size: SECTION_SIZE, weight: 500, top: y - codeHeight, lineHeight: codeHeight, x: pad.x + lastCodeWidth + SECTION_GAP });
    } else {
      items.push({ role: 'section', text: text.section, size: SECTION_SIZE, weight: 500, top: y, lineHeight: SECTION_SIZE * CODE_LINE, x: pad.x });
      y += SECTION_SIZE * CODE_LINE;
    }
  }

  const addParagraph = (role, value, size, margin = 0) => {
    if (!value) return;
    y += ROW_GAP + margin;
    const lineHeight = size * TEXT_LINE;
    for (const line of wrapText(value, content, size, 500, measure)) {
      items.push({ role, text: line, size, weight: 500, top: y, lineHeight, x: pad.x });
      y += lineHeight;
    }
    y += margin;
  };
  if (showTitles) addParagraph('title', text.title, clamp(9, 0.18 * content, 11.5), 1);
  const detailSize = clamp(8.5, 0.16 * content, 11.5);
  addParagraph('professor', text.professor, detailSize);
  addParagraph('location', text.location, detailSize);
  addParagraph('time', text.time, detailSize);
  return { items, height: y + pad.y, contentWidth: content, paddingX: pad.x };
}

// Overlapping classes share the column side by side, as on screen.
function assignLanes(dayEntries) {
  const sorted = [...dayEntries].sort((a, b) => a.effective.startMinutes - b.effective.startMinutes);
  let cluster = [];
  let clusterEnd = -1;
  const place = () => {
    const laneEnds = [];
    for (const item of cluster) {
      let lane = laneEnds.findIndex((end) => end <= item.effective.startMinutes);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = item.effective.endMinutes;
      item.lane = lane;
    }
    for (const item of cluster) item.lanes = laneEnds.length;
    cluster = [];
  };
  for (const item of sorted) {
    if (cluster.length && item.effective.startMinutes >= clusterEnd) place();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.effective.endMinutes);
  }
  if (cluster.length) place();
  return sorted;
}

function scheduledEntries(schedule, profile) {
  if (!schedule || !Array.isArray(schedule.meetings) || schedule.meetings.length === 0) {
    throw new Error('A valid schedule is required for export');
  }
  const entries = resolveScheduleEntries(schedule, profile)
    .filter((entry) => entry.resolved.scheduled && DAY_ORDER.includes(entry.effective.day));
  if (!entries.length) throw new Error('No scheduled meetings are available for export');
  return entries;
}

// Column widths, hour height and every block's lines. The image is at least
// BASE_WIDTH wide and grows when a day needs wider lanes; it grows taller
// until every block shows all of its text.
export function getTimelineLayout(schedule, showCourseTitles = true, profile = createDefaultProfile(), measure = null) {
  const measureText = measure || canvasMeasurer() || estimateTextWidth;
  const entries = scheduledEntries(schedule, profile);
  const allMinutes = entries.flatMap(({ effective }) => [effective.startMinutes, effective.endMinutes]);
  const canvasStart = Math.max(0, Math.floor(Math.min(...allMinutes) / 60) * 60);
  const canvasEnd = Math.min(1440, Math.max(canvasStart + 60, Math.ceil(Math.max(...allMinutes) / 60) * 60));
  const naturalColumn = (BASE_WIDTH - 2 * MARGIN - GUTTER) / DAY_ORDER.length;

  const days = DAY_ORDER.map((day) => {
    const items = assignLanes(entries.filter(({ effective }) => effective.day === day))
      .map((entry) => ({ ...entry, text: meetingBlockText(entry.meeting, entry.resolved) }));
    let width = naturalColumn;
    for (const item of items) {
      const need = laneNeed(item.text, showCourseTitles, item.lanes > 1, measureText);
      width = Math.max(width, Math.ceil((need + 2 * GAP_X) * item.lanes));
    }
    return { day, items, width };
  });

  let x = MARGIN + GUTTER;
  let hourHeight = MIN_HOUR_HEIGHT;
  for (const column of days) {
    column.x = x;
    x += column.width;
    for (const item of column.items) {
      item.blockWidth = Math.floor(column.width / item.lanes - 2 * GAP_X);
      item.blockX = column.x + (column.width * item.lane) / item.lanes + GAP_X;
      item.layout = layoutBlock(item.text, item.blockWidth, {
        showTitles: showCourseTitles,
        isOverlap: item.lanes > 1,
        measure: measureText,
      });
      const minutes = item.effective.endMinutes - item.effective.startMinutes;
      hourHeight = Math.max(hourHeight, ((item.layout.height + SLACK) * 60) / minutes);
    }
  }
  hourHeight = Math.ceil(hourHeight * 100) / 100;
  const width = Math.ceil(x + MARGIN);
  const gridHeight = ((canvasEnd - canvasStart) / 60) * hourHeight;
  const bodyTop = GRID_TOP + DAY_HEAD;
  const gridBottom = bodyTop + gridHeight;
  return {
    canvasStart,
    canvasEnd,
    minutesInSpan: canvasEnd - canvasStart,
    hourHeight,
    gridHeight,
    bodyTop,
    gridBottom,
    days,
    width,
    svgWidth: width,
    svgHeight: Math.ceil(gridBottom + FOOTER),
    measure: measureText,
  };
}

function formatHourLabel(minutes) {
  const hours = Math.floor(minutes / 60) % 24;
  return `${hours % 12 || 12} ${hours < 12 ? 'AM' : 'PM'}`;
}

const fmt = (value) => Number(value.toFixed(2)).toString();

function textBaseline(item) {
  return item.top + (item.lineHeight - 1.17 * item.size) / 2 + 0.93 * item.size;
}

export function createScheduleSvg(schedule, options = {}) {
  const showCourseTitles = options?.showCourseTitles !== false;
  const profile = options?.profile || createDefaultProfile();
  const themeName = options?.theme === 'dark' ? 'dark' : 'light';
  const classStyle = CLASS_STYLES.includes(options?.classStyle) ? options.classStyle : 'frosted';
  const theme = THEMES[themeName];
  const layout = getTimelineLayout(schedule, showCourseTitles, profile, options?.measure || null);
  const { canvasStart, canvasEnd, hourHeight, bodyTop, gridBottom, days, svgWidth, svgHeight } = layout;
  const scale = Number(options?.scale) > 0 ? Number(options.scale) : 1;
  const parts = [];
  const renderWidth = fmt(svgWidth * scale);
  const renderHeight = fmt(svgHeight * scale);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${renderWidth}" height="${renderHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}" font-family="${FONT_FAMILY}" role="img" aria-label="Weekly schedule from AnimoSort">`);
  parts.push(`<rect width="${svgWidth}" height="${svgHeight}" ${paint(theme.page)}/>`);

  const entries = days.flatMap((column) => column.items);
  const courseCount = new Set(entries.map(({ effective }) => normalizeCourseCode(effective.courseCode))).size;
  const meetingCount = entries.length;
  parts.push(`<text x="${MARGIN}" y="66" font-size="28" font-weight="800" letter-spacing="-0.4" ${paint(theme.text1)}>${escapeSvgText(formatExportTitle(schedule))}</text>`);
  parts.push(`<text x="${MARGIN}" y="92" font-size="15" font-weight="500" ${paint(theme.text2)}>${courseCount} ${courseCount === 1 ? 'course' : 'courses'} · ${meetingCount} ${meetingCount === 1 ? 'meeting' : 'meetings'}</text>`);

  const frameX = MARGIN;
  const frameWidth = svgWidth - 2 * MARGIN;
  const frameHeight = gridBottom - GRID_TOP;
  parts.push(`<rect x="${frameX}" y="${GRID_TOP}" width="${frameWidth}" height="${fmt(frameHeight)}" rx="${FRAME_RADIUS}" ${paint(theme.surface)} stroke-width="1" ${paint(theme.line, 'stroke')}/>`);

  // Hour lines and labels
  const gridRight = frameX + frameWidth;
  for (let minutes = canvasStart; minutes <= canvasEnd; minutes += 60) {
    const y = bodyTop + ((minutes - canvasStart) / 60) * hourHeight;
    if (minutes !== canvasStart && minutes !== canvasEnd) {
      parts.push(`<line x1="${MARGIN + GUTTER}" y1="${fmt(y)}" x2="${gridRight}" y2="${fmt(y)}" stroke-width="1" ${paint(theme.grid, 'stroke')}/>`);
      parts.push(`<text x="${MARGIN + GUTTER - 8}" y="${fmt(y + 4)}" font-size="11" font-weight="500" text-anchor="end" ${paint(theme.text3)}>${formatHourLabel(minutes)}</text>`);
    }
  }
  parts.push(`<line x1="${frameX}" y1="${bodyTop}" x2="${gridRight}" y2="${bodyTop}" stroke-width="1" ${paint(theme.line, 'stroke')}/>`);

  // Day header and column: identical markup for every day apart from its label.
  for (const column of days) {
    parts.push(`<g class="day" data-day="${column.day}" transform="translate(${fmt(column.x)} 0)">`);
    parts.push(`<line x1="0" y1="${GRID_TOP}" x2="0" y2="${fmt(gridBottom)}" stroke-width="1" ${paint(theme.line, 'stroke')}/>`);
    parts.push(`<text x="${fmt(column.width / 2)}" y="${GRID_TOP + DAY_HEAD / 2 + 5}" font-size="14" font-weight="650" text-anchor="middle" ${paint(theme.text1)}>${DAY_SHORT[column.day]}</text>`);
    parts.push('</g>');
  }

  // Class blocks
  for (const column of days) {
    parts.push(`<g class="classes" data-day="${column.day}">`);
    for (const item of column.items) {
      const colors = blockColors(item.resolved.palette.swatch, classStyle, themeName);
      const top = bodyTop + ((item.effective.startMinutes - canvasStart) / 60) * hourHeight;
      const height = ((item.effective.endMinutes - item.effective.startMinutes) / 60) * hourHeight;
      const x = item.blockX;
      parts.push(`<g class="class-block" data-meeting-id="${escapeSvgText(item.resolved.meetingId)}" data-width="${item.blockWidth}" data-height="${fmt(height)}" transform="translate(${fmt(x)} ${fmt(top)})">`);
      const inset = PANE_INSET_Y + RIM_WIDTH / 2;
      parts.push(`<rect x="${RIM_WIDTH / 2}" y="${inset}" width="${fmt(item.blockWidth - RIM_WIDTH)}" height="${fmt(Math.max(0, height - 2 * inset))}" rx="${BLOCK_RADIUS - RIM_WIDTH / 2}" ${paint(colors.pane)} stroke-width="${RIM_WIDTH}" ${paint(colors.rim, 'stroke')}/>`);
      for (const line of item.layout.items) {
        const color = line.role === 'code' || line.role === 'title' ? colors.ink : colors.ink2;
        const spacing = line.role === 'code' ? ` letter-spacing="${fmt(-0.015 * line.size)}"` : '';
        parts.push(`<text class="${line.role}" x="${fmt(line.x)}" y="${fmt(textBaseline(line))}" font-size="${fmt(line.size)}" font-weight="${line.weight}"${spacing} ${paint(color)}>${escapeSvgText(line.text)}</text>`);
      }
      parts.push('</g>');
    }
    parts.push('</g>');
  }

  const [brandHex] = theme.text2;
  const [strongHex] = theme.text1;
  const [accentHex] = theme.accent;
  parts.push(`<a href="https://animosort.netlify.app/" target="_blank"><text x="${svgWidth - MARGIN}" y="${svgHeight - 20}" font-size="12" text-anchor="end" fill="${brandHex}">made with <tspan font-weight="bold" fill="${strongHex}">Animo</tspan><tspan font-weight="bold" font-style="italic" fill="${accentHex}">Sort</tspan> · <tspan fill="${accentHex}" font-weight="500">https://animosort.netlify.app/</tspan></text></a>`);
  parts.push('</svg>');
  return parts.join('\n');
}

export function printSchedule(schedule) {
  if (!schedule || !Array.isArray(schedule.meetings)) {
    const event = new CustomEvent('animosort:export-error', {
      detail: { message: 'Import a schedule before printing.' },
    });
    document.dispatchEvent(event);
    return;
  }
  document.body.classList.add('print-active');
  window.print();
  document.body.classList.remove('print-active');
}

// iOS Safari leaves a canvas above this many pixels blank, so larger images
// are drawn at a lower scale instead of saving an empty file.
export const MAX_CANVAS_PIXELS = 16_777_216;

export function pngScale(width, height, requested = 2) {
  let scale = requested;
  const area = width * height;
  if (area * scale * scale > MAX_CANVAS_PIXELS) {
    scale = Math.floor(Math.sqrt(MAX_CANVAS_PIXELS / area) * 1000) / 1000;
  }
  while (scale > 0 && Math.round(width * scale) * Math.round(height * scale) > MAX_CANVAS_PIXELS) {
    scale -= 0.001;
  }
  return scale;
}

export async function downloadSchedulePng(schedule, options = {}) {
  if (!schedule || !Array.isArray(schedule.meetings)) {
    throw new Error('A valid schedule is required for PNG export');
  }
  const requested = Number(options?.scale) > 0 ? Number(options.scale) : 2;
  const showCourseTitles = options?.showCourseTitles !== false;
  const profile = options?.profile || createDefaultProfile();
  const theme = THEMES[options?.theme === 'dark' ? 'dark' : 'light'];
  const measure = canvasMeasurer() || estimateTextWidth;
  const { svgWidth, svgHeight } = getTimelineLayout(schedule, showCourseTitles, profile, measure);
  const scale = pngScale(svgWidth, svgHeight, requested);
  const svgString = createScheduleSvg(schedule, { ...options, profile, showCourseTitles, scale, measure });
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('SVG image could not be loaded'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(svgWidth * scale);
    canvas.height = Math.round(svgHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = theme.page[0];
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    if (typeof canvas.toBlob === 'function') {
      const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (pngBlob) {
        const pngUrl = URL.createObjectURL(pngBlob);
        const link = document.createElement('a');
        link.style.display = 'none';
        link.download = PNG_FILENAME;
        link.href = pngUrl;
        document.body.appendChild(link);
        link.click();
        setTimeout(() => {
          URL.revokeObjectURL(pngUrl);
          link.remove();
        }, 1500);
        return;
      }
    }

    const pngUrl = canvas.toDataURL('image/png');
    if (!pngUrl.startsWith('data:image/png')) throw new Error('The canvas could not be saved as a PNG');
    const link = document.createElement('a');
    link.style.display = 'none';
    link.download = PNG_FILENAME;
    link.href = pngUrl;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => link.remove(), 1500);
  } finally {
    URL.revokeObjectURL(url);
  }
}
