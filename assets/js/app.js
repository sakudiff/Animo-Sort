// AnimoSort application shell. Schedule data comes from the EAF parser;
// customization data comes from the profile store and never enters the parser.

import {
  EafParseError,
  DAY_ORDER,
  STANDARD_PERIODS,
  validateNoOverlaps,
} from './eaf-parser.js?v=0.5.0';
import {
  CalendarExportError,
  downloadCalendarFile,
  formatIcsCalendar,
  formatWeeklyRange,
  getAcademicYearWindow,
  validateDateRange,
} from './calendar.js?v=0.5.0';
import { downloadSchedulePng, meetingBlockText } from './export.js?v=0.5.0';
import { forgetLastTimetable, loadLastTimetable, saveLastTimetable } from './last-timetable.js?v=0.5.0';
import { initSiteChrome } from './site.js?v=0.5.0';
import { displayTitle } from './title-case.js?v=0.5.0';
import {
  COURSE_PALETTES,
  MAX_CUSTOMIZATION_FILE_SIZE,
  addProfile,
  buildCourseColorMap,
  createProfile,
  deleteProfile,
  getActiveProfile,
  getCourseKey,
  getPaletteById,
  getSectionKey,
  loadProfileStore,
  normalizeCourseCode,
  normalizeHexColor,
  parseProfileJson,
  profileFilename,
  randomizeCourseColors,
  renameProfile,
  resetProfile,
  resolveMeetingCustomization,
  resolveScheduleEntries,
  applySyncConflictChoice,
  formatPairFieldDifference,
  getPairCustomizationState,
  getPairScopeLabel,
  resetMeetingCustomization,
  resetSectionDefaults,
  resetSectionCustomization,
  saveProfileStore,
  serializeProfile,
  setActiveProfile,
  setCourseColor,
  setSectionCustomization,
  setMeetingCustomization,
  setMeetingAutomaticOverride,
  formatMeetingMetadataLines,
} from './customization.js?v=0.5.0';

const MAX_EAF_FILE_SIZE = 1024 * 1024;
const STORAGE_WARNING = 'This profile is available for this session, but browser storage is unavailable. Use Back up to file to keep it.';
const CLASS_STYLE_STORAGE_KEY = 'animosort_class_style';
const CLASS_STYLES = ['frosted', 'bold', 'soft'];
const DAY_LABELS = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday' };
const IMAGE_FILE_PATTERN = /\.(?:png|jpe?g|gif|webp|heic|heif|bmp|tiff?)$/i;
const IN_APP_NOTE_DISMISSED_KEY = 'animosort_in_app_note_dismissed';
const UNDO_TOAST_MS = 8000;

let currentSchedule = null;
let importInProgress = false;
let importGeneration = 0;
let activeImportGeneration = null;
let showCourseTitles = true;
let profileStore = loadProfileStore();
let editorContext = null;
let appInitialized = false;
let calendarDateRange = { startDate: '', endDate: '' };
let calendarDateTouched = { startDate: false, endDate: false };
let calendarExportInProgress = false;
let calendarDialogTrigger = null;
let sheetOpener = null;
let calendarWindow = null;
let toastTimer = 0;
let toastDuration = 0;
let toastActionHandler = null;
let toastAnnounceTimer = 0;
let pngExportInProgress = false;

const els = {
  form: null,
  fileInput: null,
  browseBtn: null,
  dropZone: null,
  dropZoneText: null,
  importProgress: null,
  importProgressLabel: null,
  statusRegion: null,
  schedulePanel: null,
  sessionLabel: null,
  summaryLabel: null,
  scheduleScroll: null,
  scheduleCanvas: null,
  manualDetailsPanel: null,
  manualDetailsList: null,
  courseLegend: null,
  courseLegendToggle: null,
  legendBadges: null,
  randomizeColorsBtn: null,
  replaceBtn: null,
  clearBtn: null,
  pngThemeSelect: null,
  downloadPngBtn: null,
  calendarExportToggle: null,
  calendarExportControls: null,
  calendarStartDate: null,
  calendarEndDate: null,
  calendarDateError: null,
  downloadCalendarBtn: null,
  calendarExportDialog: null,
  calendarExportForm: null,
  calendarExportContext: null,
  cancelCalendarExportBtn: null,
  confirmCalendarExportBtn: null,
  showCourseTitles: null,
  customizeProfileToggle: null,
  hideCustomizationBtn: null,
  quickImportCustomizationBtn: null,
  quickProfileStatus: null,
  configurationPanel: null,
  profileSelect: null,
  newProfileBtn: null,
  importCustomizationBtn: null,
  customizationFile: null,
  downloadCustomizationBtn: null,
  renameProfileBtn: null,
  deleteProfileBtn: null,
  resetColorsBtn: null,
  resetDetailsBtn: null,
  resetEverythingBtn: null,
  profileStatus: null,
  profileStorageWarning: null,
  customizationDialog: null,
  customizationForm: null,
  customizationContext: null,
  customizationPaletteOptions: null,
  customizationColor: null,
  customizationHex: null,
  customizationProfessor: null,
  customizationScopeGroup: null,
  customizationScopeOptions: null,
  customizationScopeMeeting: null,
  customizationScopePair: null,
  customizationScopeHelp: null,
  customizationPairStatus: null,
  customizationConflictDialog: null,
  customizationConflictForm: null,
  customizationConflictCopy: null,
  customizationSyncDiff: null,
  customizationModeHelp: null,
  customizationCourseCode: null,
  customizationSection: null,
  customizationTitle: null,
  customizationDay: null,
  customizationStartTime: null,
  customizationEndTime: null,
  customizationRoom: null,
  customizationRoomLabel: null,
  customizationRoomHelp: null,
  customizationMoreDetails: null,
  customizationValidation: null,
  resetSectionBtn: null,
  cancelCustomizationBtn: null,
};

function activeProfile() {
  return getActiveProfile(profileStore);
}

function isDarkTheme() {
  const explicit = document.documentElement.getAttribute('data-theme');
  return explicit === 'dark' || (!explicit && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function getPngTheme() {
  const selected = els.pngThemeSelect.value;
  if (selected === 'light' || selected === 'dark') return selected;
  return isDarkTheme() ? 'dark' : 'light';
}

function requireElements() {
  const ids = {
    form: 'eaf-form',
    fileInput: 'eaf-file',
    browseBtn: 'browse-btn',
    dropZone: 'drop-zone',
    dropZoneText: 'drop-zone-text',
    importProgress: 'import-progress',
    importProgressLabel: 'import-progress-label',
    statusRegion: 'status-region',
    schedulePanel: 'schedule-panel',
    sessionLabel: 'session-label',
    summaryLabel: 'summary-label',
    scheduleScroll: 'schedule-scroll',
    scheduleCanvas: 'schedule-canvas',
    manualDetailsPanel: 'manual-details-panel',
    manualDetailsList: 'manual-details-list',
    courseLegend: 'course-legend',
    courseLegendToggle: 'course-legend-toggle',
    legendBadges: 'legend-badges',
    randomizeColorsBtn: 'randomize-colors-btn',
    replaceBtn: 'replace-btn',
    clearBtn: 'clear-btn',
    pngThemeSelect: 'png-theme-select',
    downloadPngBtn: 'download-png-btn',
    calendarExportToggle: 'calendar-export-toggle',
    calendarExportControls: 'calendar-export-controls',
    calendarStartDate: 'calendar-start-date',
    calendarEndDate: 'calendar-end-date',
    calendarDateError: 'calendar-date-error',
    downloadCalendarBtn: 'download-calendar-btn',
    calendarExportDialog: 'calendar-export-dialog',
    calendarExportForm: 'calendar-export-form',
    calendarExportContext: 'calendar-export-context',
    cancelCalendarExportBtn: 'cancel-calendar-export-btn',
    confirmCalendarExportBtn: 'confirm-calendar-export-btn',
    showCourseTitles: 'show-course-titles',
    scheduleToolbar: 'schedule-toolbar',
    moreMenuTrigger: 'more-menu-trigger',
    moreMenu: 'more-menu',
    pngThemeSwitch: 'png-theme-switch',
    calendarSheetClose: 'calendar-sheet-close',
    profileSelectTrigger: 'profile-select-trigger',
    profileSelectLabel: 'profile-select-label',
    profileSelectOptions: 'profile-select-options',
    resetMenuTrigger: 'reset-menu-trigger',
    resetMenu: 'reset-menu',
    customizeProfileToggle: 'customize-profile-toggle',
    hideCustomizationBtn: 'hide-customization-btn',
    quickImportCustomizationBtn: 'quick-import-customization-btn',
    quickProfileStatus: 'quick-profile-status',
    configurationPanel: 'configuration-panel',
    profileSelect: 'profile-select',
    newProfileBtn: 'new-profile-btn',
    importCustomizationBtn: 'import-customization-btn',
    customizationFile: 'customization-file',
    downloadCustomizationBtn: 'download-customization-btn',
    renameProfileBtn: 'rename-profile-btn',
    deleteProfileBtn: 'delete-profile-btn',
    resetColorsBtn: 'reset-colors-btn',
    resetDetailsBtn: 'reset-details-btn',
    resetEverythingBtn: 'reset-everything-btn',
    profileStatus: 'profile-status',
    profileStorageWarning: 'profile-storage-warning',
    customizationDialog: 'customization-dialog',
    customizationForm: 'customization-form',
    customizationContext: 'customization-context',
    customizationPaletteOptions: 'customization-palette-options',
    customizationColor: 'customization-color',
    customizationHex: 'customization-hex',
    customizationProfessor: 'customization-professor',
    customizationScopeGroup: 'customization-scope-group',
    customizationScopeOptions: 'customization-scope-options',
    customizationScopeMeeting: 'customization-scope-meeting',
    customizationScopePair: 'customization-scope-pair',
    customizationScopeHelp: 'customization-scope-help',
    customizationPairStatus: 'customization-pair-status',
    customizationConflictDialog: 'customization-sync-conflict',
    customizationConflictForm: 'customization-sync-conflict-form',
    customizationConflictCopy: 'customization-sync-conflict-copy',
    customizationSyncDiff: 'customization-sync-diff',
    customizationModeHelp: 'customization-mode-help',
    customizationCourseCode: 'customization-course-code',
    customizationSection: 'customization-section',
    customizationTitle: 'customization-title',
    customizationDay: 'customization-day',
    customizationStartTime: 'customization-start-time',
    customizationEndTime: 'customization-end-time',
    customizationRoom: 'customization-room',
    customizationRoomLabel: 'customization-room-label',
    customizationRoomHelp: 'customization-room-help',
    customizationMoreDetails: 'customization-more-details',
    customizationValidation: 'customization-validation',
    resetSectionBtn: 'reset-section-btn',
    cancelCustomizationBtn: 'cancel-customization-btn',
    viewSwitch: 'view-switch',
    classStyleSwitch: 'class-style-switch',
    importHint: 'import-hint',
    openLastBtn: 'open-last-btn',
    calendarDateHelp: 'calendar-date-help',
    calendarRangeSummary: 'calendar-range-summary',
    toast: 'toast',
    toastMessage: 'toast-message',
    toastAction: 'toast-action',
    toastStatus: 'toast-status',
    toastAlert: 'toast-alert',
    inAppNote: 'in-app-note',
    inAppNoteClose: 'in-app-note-close',
  };
  for (const [key, id] of Object.entries(ids)) {
    const node = document.getElementById(id);
    if (!node) throw new Error(`AnimoSort failed to start: missing #${id}`);
    els[key] = node;
  }
}

// Facebook, Messenger and Instagram open links in their own browser, which
// often drops downloads without telling the user.
export function isInAppBrowser(userAgent) {
  return /\bFBAN\b|\bFBAV\b|\bFB_IAB\b|Instagram/.test(String(userAgent || ''));
}

// One toast at a time, above the floating toolbar. It stays while the pointer
// is over it or focus is inside it, so an Undo button cannot vanish mid-reach.
// Screen readers hear the message through two live regions that stay in the
// page while empty. The text goes in a moment after the toast shows, because a
// region filled in the same task it appears in is often not announced.
function announceToast(message, isError) {
  window.clearTimeout(toastAnnounceTimer);
  els.toastStatus.textContent = '';
  els.toastAlert.textContent = '';
  const region = isError ? els.toastAlert : els.toastStatus;
  toastAnnounceTimer = window.setTimeout(() => {
    region.textContent = message;
  }, 100);
}

function showToast(message, { kind = '', actionLabel = '', onAction = null, duration = 0 } = {}) {
  window.clearTimeout(toastTimer);
  const isError = kind === 'error';
  els.toast.classList.toggle('is-error', isError);
  els.toastMessage.textContent = message;
  toastActionHandler = onAction;
  els.toastAction.hidden = !onAction;
  els.toastAction.textContent = actionLabel;
  els.toast.hidden = false;
  announceToast(message, isError);
  toastDuration = duration || (isError ? 10_000 : message.length > 80 ? 8000 : 5000);
  scheduleToastDismiss();
}

function hideToast() {
  window.clearTimeout(toastTimer);
  const hadFocus = els.toast.contains(document.activeElement);
  els.toast.hidden = true;
  toastActionHandler = null;
  if (hadFocus) {
    const fallback = currentSchedule ? els.downloadPngBtn : els.browseBtn;
    fallback.focus({ preventScroll: true });
  }
}

function scheduleToastDismiss() {
  window.clearTimeout(toastTimer);
  if (els.toast.hidden || els.toast.matches(':hover') || els.toast.contains(document.activeElement)) return;
  toastTimer = window.setTimeout(hideToast, toastDuration);
}

function initToast() {
  els.toast.addEventListener('pointerenter', () => window.clearTimeout(toastTimer));
  els.toast.addEventListener('pointerleave', scheduleToastDismiss);
  els.toast.addEventListener('focusin', () => window.clearTimeout(toastTimer));
  els.toast.addEventListener('focusout', (event) => {
    if (!els.toast.contains(event.relatedTarget)) scheduleToastDismiss();
  });
  els.toast.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideToast();
  });
  els.toastAction.addEventListener('click', () => {
    const action = toastActionHandler;
    hideToast();
    action?.();
  });
}

function initInAppNote() {
  if (!isInAppBrowser(navigator.userAgent)) return;
  try {
    if (sessionStorage.getItem(IN_APP_NOTE_DISMISSED_KEY)) return;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  }
  els.inAppNote.hidden = false;
  els.inAppNoteClose.addEventListener('click', () => {
    els.inAppNote.hidden = true;
    try {
      sessionStorage.setItem(IN_APP_NOTE_DISMISSED_KEY, '1');
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
  });
}

// The landing status line is hidden once a timetable shows, so results after
// that go to the toast instead.
function setStatus(message, kind = '') {
  if (message && document.body.classList.contains('has-schedule')) {
    showToast(message, { kind });
    return;
  }
  els.statusRegion.textContent = message;
  els.statusRegion.className = `status-region${kind ? ` ${kind}` : ''}`;
  els.statusRegion.setAttribute('role', kind === 'error' ? 'alert' : 'status');
}

function setImportProgress(progress = null) {
  if (!els.importProgress) return;
  if (!progress) {
    els.importProgress.hidden = true;
    els.importProgress.style.removeProperty('--import-progress');
    els.importProgress.setAttribute('aria-valuenow', '0');
    els.importProgress.setAttribute('aria-valuetext', 'Ready to choose a file');
    els.importProgress.removeAttribute('data-phase');
    els.importProgressLabel.textContent = 'Preparing local import';
    els.dropZoneText.hidden = false;
    return;
  }
  const percent = Math.max(0, Math.min(100, Math.round(Number(progress.percent) || 0)));
  const message = progress.message || 'Processing the EAF locally…';
  els.importProgress.hidden = false;
  els.importProgress.style.setProperty('--import-progress', `${percent}%`);
  els.importProgress.setAttribute('aria-valuenow', String(percent));
  els.importProgress.setAttribute('aria-valuetext', message);
  els.importProgress.dataset.phase = progress.phase || 'processing';
  els.importProgressLabel.textContent = message;
  els.dropZoneText.hidden = true;
}

function setProfileStatus(message, kind = '') {
  for (const region of [els.profileStatus, els.quickProfileStatus]) {
    region.textContent = message;
    region.className = `status-region${region === els.quickProfileStatus ? ' profile-shortcut-status' : ''}${kind ? ` ${kind}` : ''}`;
    region.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  }
}

// Sheets are modal dialogs. The toolbar control that opened one gets focus back
// when it closes, because the menu item that opened it is gone by then.
function openSheet(sheet, opener) {
  if (sheet.open) return;
  sheetOpener = opener;
  sheet.showModal();
}

function closeSheet(sheet) {
  if (sheet.open) sheet.close();
}

function initSheet(sheet) {
  sheet.addEventListener('click', (event) => {
    if (event.target !== sheet) return;
    const box = sheet.getBoundingClientRect();
    const outsideX = event.clientX < box.left || event.clientX > box.right;
    if (outsideX || event.clientY < box.top || event.clientY > box.bottom) sheet.close();
  });
  sheet.addEventListener('close', () => {
    const opener = sheetOpener;
    sheetOpener = null;
    if (opener?.isConnected && !opener.closest('[hidden]')) opener.focus();
  });
}

function setCustomizationOpen(isOpen) {
  if (isOpen) openSheet(els.configurationPanel, els.moreMenuTrigger);
  else closeSheet(els.configurationPanel);
}

// One small menu: a trigger button and a list of menu items. It closes on an
// item tap, a tap outside, Tab or Escape. Escape and item taps return focus to
// the trigger, and Escape is stopped so a sheet around the menu stays open.
function initMenu(trigger, menu) {
  const items = () => [...menu.querySelectorAll('[role^="menuitem"]:not(:disabled)')];
  const isOpen = () => !menu.hidden;
  const onOutside = (event) => {
    if (!menu.contains(event.target) && !trigger.contains(event.target)) close(false);
  };
  function close(returnFocus) {
    if (!isOpen()) return;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    if (returnFocus) trigger.focus();
  }
  function open() {
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    const list = items();
    const checked = list.find((item) => item.getAttribute('aria-checked') === 'true');
    (checked || list[0])?.focus();
  }
  trigger.addEventListener('click', () => (isOpen() ? close(true) : open()));
  trigger.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    open();
  });
  menu.addEventListener('click', (event) => {
    if (event.target.closest('[role^="menuitem"]')) close(true);
  }, true);
  menu.addEventListener('keydown', (event) => {
    const list = items();
    const index = list.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      list[(index + step + list.length) % list.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      (event.key === 'Home' ? list[0] : list[list.length - 1])?.focus();
    }
  });
  return { close };
}

function setStorageWarning(isUnavailable) {
  els.profileStorageWarning.hidden = !isUnavailable;
  if (isUnavailable) els.profileStorageWarning.textContent = STORAGE_WARNING;
}

function setCalendarDateError(message = '') {
  els.calendarDateError.textContent = message;
  els.calendarDateError.hidden = !message;
}

function getCalendarDateInputs() {
  return {
    startDate: els.calendarStartDate.value,
    endDate: els.calendarEndDate.value,
  };
}

function setDateLimit(input, name, value) {
  if (value) input.setAttribute(name, value);
  else input.removeAttribute(name);
}

const DEFAULT_CALENDAR_HELP = 'Classes outside these dates are left out.';

function setCalendarWindow(session) {
  calendarWindow = getAcademicYearWindow(session);
  for (const input of [els.calendarStartDate, els.calendarEndDate]) {
    setDateLimit(input, 'min', calendarWindow?.min);
    setDateLimit(input, 'max', calendarWindow?.max);
  }
  els.calendarDateHelp.textContent = calendarWindow
    ? `Dates must fall in ${calendarWindow.label}, ${calendarWindow.rangeText}. ${DEFAULT_CALENDAR_HELP}`
    : DEFAULT_CALENDAR_HELP;
}

function isOutsideCalendarWindow(range) {
  if (!calendarWindow) return false;
  return range.startDate < calendarWindow.min || range.endDate > calendarWindow.max;
}

const NO_CLASSES_IN_RANGE = 'No classes fall between these dates. Choose a wider range.';

// A trial export answers whether any class meets between the dates, with the
// same rules the real download uses.
function hasClassesInRange(range) {
  if (!currentSchedule) return true;
  try {
    formatIcsCalendar(currentSchedule, activeProfile(), { startDate: range.startDate, endDate: range.endDate });
    return true;
  } catch (error) {
    if (error instanceof CalendarExportError) return error.code !== 'NO_EVENTS_IN_RANGE';
    throw error;
  }
}

function updateCalendarDateState(showErrors = true) {
  const range = getCalendarDateInputs();
  calendarDateRange = range;
  els.downloadCalendarBtn.disabled = true;
  els.calendarRangeSummary.hidden = true;
  setDateLimit(els.calendarEndDate, 'min', calendarWindow?.min);

  const missingFieldWasTouched = (!range.startDate && calendarDateTouched.startDate)
    || (!range.endDate && calendarDateTouched.endDate);
  if (!range.startDate || !range.endDate) {
    setCalendarDateError(showErrors && missingFieldWasTouched ? 'Enter both term dates.' : '');
    return null;
  }

  try {
    const validated = validateDateRange(range);
    if (isOutsideCalendarWindow(validated)) {
      setCalendarDateError(showErrors
        ? `Choose dates from ${calendarWindow.rangeText}, inside ${calendarWindow.label}.`
        : '');
      return null;
    }
    els.calendarEndDate.min = validated.startDate;
    if (!hasClassesInRange(validated)) {
      setCalendarDateError(showErrors ? NO_CLASSES_IN_RANGE : '');
      return null;
    }
    els.downloadCalendarBtn.disabled = !currentSchedule;
    els.calendarRangeSummary.textContent = formatWeeklyRange(validated.startDate, validated.endDate);
    els.calendarRangeSummary.hidden = false;
    setCalendarDateError('');
    return validated;
  } catch (error) {
    const message = error instanceof CalendarExportError ? error.message : 'Enter a valid calendar date.';
    setCalendarDateError(showErrors ? message : '');
    return null;
  }
}

function resetCalendarDateState() {
  calendarDateRange = { startDate: '', endDate: '' };
  calendarDateTouched = { startDate: false, endDate: false };
  els.calendarStartDate.value = '';
  els.calendarEndDate.value = '';
  setDateLimit(els.calendarEndDate, 'min', calendarWindow?.min);
  els.downloadCalendarBtn.disabled = true;
  els.calendarRangeSummary.hidden = true;
  setCalendarDateError('');
}

// Dates printed on the EAF fill the pickers. They stay editable, and dates
// outside the academic year are left for the user to enter.
function prefillTermDates(schedule) {
  const dates = schedule?.termDates;
  if (!dates || isOutsideCalendarWindow(dates)) return;
  els.calendarStartDate.value = dates.startDate;
  els.calendarEndDate.value = dates.endDate;
  const help = els.calendarDateHelp.textContent;
  els.calendarDateHelp.textContent = `Filled in from your EAF. You can change them. ${help}`;
  updateCalendarDateState(false);
}

function setCalendarExportOpen(isOpen) {
  if (!isOpen) {
    closeSheet(els.calendarExportControls);
    return;
  }
  openSheet(els.calendarExportControls, els.calendarExportToggle);
  els.calendarStartDate.focus();
}

export function formatCalendarDownloadStatus(result) {
  const saved = result.exportedCount;
  let message = `Calendar file saved with ${saved} weekly ${saved === 1 ? 'class' : 'classes'}.`;
  const untimed = result.unresolvedCount;
  if (untimed === 1) message += ' 1 class has no time, so it was left out. Add its time to include it.';
  else if (untimed > 1) message += ` ${untimed} classes have no time, so they were left out. Add their times to include them.`;
  const outside = result.outsideRangeCount;
  if (outside === 1) message += ' 1 class falls outside your dates and was left out.';
  else if (outside > 1) message += ` ${outside} classes fall outside your dates and were left out.`;
  return message;
}

function closeCalendarExportDialog() {
  if (!els.calendarExportDialog) return;
  if (typeof els.calendarExportDialog.close === 'function') {
    if (els.calendarExportDialog.open) els.calendarExportDialog.close();
  } else {
    els.calendarExportDialog.hidden = true;
  }
  document.body.classList.remove('dialog-open');
  const trigger = calendarDialogTrigger;
  calendarDialogTrigger = null;
  if (trigger && typeof trigger.focus === 'function') trigger.focus();
}

function openCalendarExportDialog() {
  const validatedRange = updateCalendarDateState(true);
  if (!currentSchedule || !validatedRange || calendarExportInProgress) return;
  calendarDialogTrigger = els.downloadCalendarBtn;
  els.calendarExportDialog.hidden = false;
  if (typeof els.calendarExportDialog.showModal === 'function') els.calendarExportDialog.showModal();
  document.body.classList.add('dialog-open');
  els.cancelCalendarExportBtn.focus();
}

function setCalendarExportBusy(isBusy) {
  calendarExportInProgress = isBusy;
  els.confirmCalendarExportBtn.disabled = isBusy;
  els.confirmCalendarExportBtn.textContent = isBusy ? 'Preparing .ics…' : 'Download .ics';
}

function confirmCalendarExport(event) {
  event.preventDefault();
  if (calendarExportInProgress || !currentSchedule) return;
  const validatedRange = updateCalendarDateState(true);
  if (!validatedRange) {
    closeCalendarExportDialog();
    return;
  }
  setCalendarExportBusy(true);
  try {
    const result = formatIcsCalendar(currentSchedule, activeProfile(), calendarDateRange);
    downloadCalendarFile(result);
    closeCalendarExportDialog();
    setCalendarExportOpen(false);
    setStatus(formatCalendarDownloadStatus(result));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    // The Add to Calendar sheet stays open and modal, so the reason is shown
    // inside it; a toast would sit behind the sheet.
    closeCalendarExportDialog();
    const noClasses = error instanceof CalendarExportError && error.code === 'NO_EVENTS_IN_RANGE';
    setCalendarDateError(noClasses
      ? NO_CLASSES_IN_RANGE
      : 'The calendar file could not be downloaded. Please try again.');
    els.downloadCalendarBtn.disabled = noClasses;
  } finally {
    setCalendarExportBusy(false);
  }
}

function initCalendarExport() {
  initSheet(els.calendarExportControls);
  els.calendarExportToggle.addEventListener('click', () => setCalendarExportOpen(true));
  els.calendarSheetClose.addEventListener('click', () => setCalendarExportOpen(false));
  els.calendarStartDate.addEventListener('input', () => {
    calendarDateTouched.startDate = true;
    updateCalendarDateState(true);
  });
  els.calendarEndDate.addEventListener('input', () => {
    calendarDateTouched.endDate = true;
    updateCalendarDateState(true);
  });
  els.downloadCalendarBtn.addEventListener('click', openCalendarExportDialog);
  els.cancelCalendarExportBtn.addEventListener('click', closeCalendarExportDialog);
  els.calendarExportForm.addEventListener('submit', confirmCalendarExport);
  els.calendarExportDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeCalendarExportDialog();
  });
}

function renderProfileControls() {
  if (!els.profileSelect || !profileStore) return;
  els.profileSelect.replaceChildren();
  els.profileSelectOptions.replaceChildren();

  for (const entry of profileStore.profiles) {
    const isSelected = entry.id === profileStore.activeProfileId;
    const option = document.createElement('option');
    option.value = entry.id;
    option.textContent = entry.profile.name;
    option.selected = isSelected;
    els.profileSelect.appendChild(option);

    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', String(isSelected));
    const name = document.createElement('span');
    name.textContent = entry.profile.name;
    item.append(name, checkIcon());
    item.addEventListener('click', () => handleProfileSelection(entry.id));
    els.profileSelectOptions.appendChild(item);

    if (isSelected) els.profileSelectLabel.textContent = entry.profile.name;
  }
  els.deleteProfileBtn.title = profileStore.activeProfileId === 'default'
    ? 'The Default profile cannot be deleted'
    : 'Delete the active profile';
}

function checkIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '22');
  svg.setAttribute('height', '22');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M5 12.5l4.5 4.5L19 7.5');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2.4');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function persistStore(nextStore, statusMessage = '', statusKind = '') {
  profileStore = nextStore;
  const result = saveProfileStore(profileStore);
  setStorageWarning(!result.ok);
  renderProfileControls();
  if (currentSchedule) renderSchedule(currentSchedule);
  if (statusMessage) setProfileStatus(statusMessage, statusKind);
  return result;
}

function updateActiveProfile(mutator, statusMessage = '', statusKind = '') {
  const nextProfile = mutator(activeProfile());
  return persistStore({
    ...profileStore,
    profiles: profileStore.profiles.map((entry) => entry.id === profileStore.activeProfileId
      ? { ...entry, profile: nextProfile }
      : entry),
  }, statusMessage, statusKind);
}

function closeActivePopover() {
  document.querySelectorAll('.palette-popover').forEach((node) => node.remove());
}

function setCourseLegendOpen(isOpen) {
  if (!els.courseLegend || !els.courseLegendToggle) return;
  els.courseLegend.classList.toggle('is-open', isOpen);
  els.courseLegendToggle.setAttribute('aria-expanded', String(isOpen));
}

function initCourseLegendToggle() {
  const mobileQuery = window.matchMedia('(max-width: 480px)');
  const sync = () => setCourseLegendOpen(!mobileQuery.matches);
  els.courseLegendToggle.addEventListener('click', () => {
    setCourseLegendOpen(!els.courseLegend.classList.contains('is-open'));
  });
  sync();
  if (typeof mobileQuery.addEventListener === 'function') mobileQuery.addEventListener('change', sync);
  else if (typeof mobileQuery.addListener === 'function') mobileQuery.addListener(sync);
}

function applyPaletteStyles(element, palette) {
  for (const preset of COURSE_PALETTES) element.classList.remove(`palette-${preset.id}`);
  if (!palette.isCustom) element.classList.add(`palette-${palette.id}`);
  element.style.setProperty('--card-swatch', palette.swatch);
}

function createCourseIndexMap(schedule) {
  const indexes = new Map();
  for (const meeting of schedule.meetings) {
    const code = normalizeCourseCode(meeting.courseCode);
    if (code && !indexes.has(code)) indexes.set(code, indexes.size);
  }
  return indexes;
}

function getResolvedMeeting(meeting, schedule = currentSchedule, profile = activeProfile()) {
  const source = schedule || { meetings: [meeting] };
  const map = buildCourseColorMap(source, profile);
  const indexes = createCourseIndexMap(source);
  const code = getCourseKey(meeting.courseCode);
  return resolveMeetingCustomization(profile, meeting, indexes.get(code) || 0, map);
}

function getEafResolvedMeeting(meeting, profile = activeProfile()) {
  const eafProfile = resetSectionCustomization(profile, meeting.courseCode, meeting.section);
  return getResolvedMeeting(meeting, currentSchedule, eafProfile);
}

export function formatMeetingDetails(meeting, resolved = getResolvedMeeting(meeting)) {
  const lines = formatMeetingMetadataLines(meeting, resolved);
  const dayLine = resolved.scheduled && resolved.day
    ? `Day: ${DAY_LABELS[resolved.day] || resolved.day}`
    : resolved.mode === 'online' ? 'Online · no fixed time' : 'Async · no fixed time';
  return [
    resolved.courseCode || meeting.courseCode,
    `Section ${resolved.section || meeting.section}`,
    resolved.title || meeting.title,
    dayLine,
    lines.locationMode,
    lines.professor,
    lines.time,
  ].filter(Boolean).join(', ');
}

function setImporting(isImporting) {
  importInProgress = isImporting;
  els.fileInput.disabled = isImporting;
  els.browseBtn.disabled = isImporting;
  els.replaceBtn.disabled = isImporting;
  els.dropZone.setAttribute('aria-disabled', String(isImporting));
  els.dropZone.setAttribute('aria-busy', String(isImporting));
  els.dropZone.setAttribute('tabindex', isImporting ? '-1' : '0');
  els.dropZone.classList.toggle('is-importing', isImporting);
  if (isImporting) els.dropZone.classList.remove('drop-active');
}

function resetScheduleView() {
  closeActivePopover();
  closeCalendarExportDialog();
  setCalendarExportOpen(false);
  resetCalendarDateState();
  els.schedulePanel.hidden = true;
  document.body.classList.remove('has-schedule');
  setCustomizationOpen(false);
  els.scheduleScroll.removeAttribute('data-preview-theme');
  els.sessionLabel.textContent = '';
  els.summaryLabel.textContent = '';
  els.scheduleCanvas.style.removeProperty('height');
  els.scheduleCanvas.replaceChildren();
  els.manualDetailsList.replaceChildren();
  els.manualDetailsPanel.hidden = true;
  els.legendBadges.replaceChildren();
  setStatus('');
}

function meetingTop(meeting, canvasStart, pixelsPerMinute) {
  return ((meeting.startMinutes - canvasStart) / pixelsPerMinute) * 100;
}

function meetingHeight(meeting, pixelsPerMinute) {
  return ((meeting.endMinutes - meeting.startMinutes) / pixelsPerMinute) * 100;
}

function createDayGridline(minutes, canvasStart, pixelsPerMinute, kind) {
  const line = document.createElement('div');
  line.className = `day-gridline ${kind}`;
  line.style.top = `${meetingTop({ startMinutes: minutes }, canvasStart, pixelsPerMinute)}%`;
  return line;
}

function renderManualDetails(entries) {
  const unplaced = entries.filter((entry) => !entry.resolved.scheduled);
  els.manualDetailsPanel.hidden = !unplaced.length;
  els.manualDetailsList.replaceChildren();
  for (const { meeting, resolved } of unplaced) {
    const item = document.createElement('article');
    item.className = 'manual-details-item';
    const copy = document.createElement('div');
    copy.className = 'manual-details-copy';
    const identity = document.createElement('strong');
    identity.textContent = `${resolved.courseCode} ${resolved.section}`;
    const title = document.createElement('span');
    title.textContent = displayTitle(resolved.title);
    const state = document.createElement('span');
    state.className = 'manual-details-state';
    state.textContent = resolved.mode === 'online' ? 'Online · no fixed time' : 'Async · no fixed time';
    copy.append(identity, title, state);
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'button btn-ghost manual-details-edit';
    edit.textContent = 'Edit details';
    edit.addEventListener('click', () => openCustomizationDialog(meeting, edit));
    item.append(copy, edit);
    els.manualDetailsList.appendChild(item);
  }
}

function renderCourseLegend(schedule, courseColorMap, entries = resolveScheduleEntries(schedule, activeProfile())) {
  els.legendBadges.replaceChildren();
  const distinctCourses = [...new Set(schedule.meetings.map((meeting) => normalizeCourseCode(meeting.courseCode)))];
  els.courseLegend.hidden = !distinctCourses.length;
  for (const code of distinctCourses) {
    const entry = entries.find(({ meeting }) => normalizeCourseCode(meeting.courseCode) === code);
    if (!entry) continue;
    const { meeting, resolved } = entry;
    const palette = courseColorMap[code] || COURSE_PALETTES[0];
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'course-badge';
    applyPaletteStyles(badge, palette);
    badge.setAttribute('aria-label', `Customize ${resolved.courseCode} section ${resolved.section}`);
    badge.title = `Customize ${resolved.courseCode} section ${resolved.section}`;
    const swatch = document.createElement('span');
    swatch.className = 'course-badge-swatch';
    swatch.style.background = palette.swatch;
    const codeSpan = document.createElement('span');
    codeSpan.className = 'course-badge-code';
    codeSpan.textContent = resolved.courseCode;
    const sectionSpan = document.createElement('span');
    sectionSpan.className = 'course-badge-section';
    sectionSpan.textContent = resolved.section;
    badge.append(swatch, codeSpan, sectionSpan);
    badge.addEventListener('click', () => openCustomizationDialog(meeting, badge));
    els.legendBadges.appendChild(badge);
  }
}

// Course codes may break only between their letters and digits, never inside a word.
const CODE_BREAK = /(?<=[A-Za-z])(?=\d)/;
const WEEKDAY_KEYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
// Smallest hour height, for a week whose classes hold very little text.
const MIN_HOUR_HEIGHT = 40;
// Smallest course code size. Codes break only between letters and digits, so
// the longest letter or digit run at this size sets the narrowest lane.
const CODE_MIN_FONT = 9;
// A code may go this small rather than widen its column by a few pixels.
const CODE_SQUEEZE_FONT = 8;
// Matches the .meeting-section font size in timetable.css.
const SECTION_FONT_SIZE = 11;
// Overlapping classes get at least this much width each.
const MIN_LANE_WIDTH = 64;
// Rounding room so a block is never a fraction of a pixel short of its text.
const BLOCK_SLACK = 1;
// When the space left under the grid is less than the toolbar band plus this,
// the content after the grid starts below the screen edge instead of half
// hidden behind the toolbar.
const BELOW_GRID_ROOM = 120;
let gridWidthObserver = null;

function formatShortTime(minutes) {
  const hours = Math.floor(minutes / 60) % 24;
  return `${hours % 12 || 12}:${String(minutes % 60).padStart(2, '0')}`;
}

function formatHourLabel(minutes) {
  const hours = Math.floor(minutes / 60) % 24;
  const label = document.createElement('span');
  label.className = 'guide-label';
  label.textContent = `${hours % 12 || 12}`;
  const period = document.createElement('span');
  period.className = 'guide-period';
  period.textContent = ` ${hours < 12 ? 'AM' : 'PM'}`;
  label.appendChild(period);
  return label;
}

// Code widths are stored in em so CSS can size each code to its own block.
function measureCodes(root) {
  const first = root.querySelector('.meeting-code');
  const context = first ? document.createElement('canvas').getContext('2d') : null;
  if (!context) return;
  const style = getComputedStyle(first);
  context.font = `${style.fontWeight} 100px ${style.fontFamily}`;
  const toEm = (text) => (context.measureText(text).width / 100) * 1.04;
  for (const code of root.querySelectorAll('.meeting-code')) {
    const text = code.textContent;
    const block = code.closest('.meeting-block');
    block.style.setProperty('--code-all', toEm(text).toFixed(3));
    const longestSegment = Math.max(...text.split(CODE_BREAK).map(toEm));
    block.style.setProperty('--code-seg', longestSegment.toFixed(3));
  }
  const section = root.querySelector('.meeting-section');
  if (!section) return;
  context.font = `500 100px ${getComputedStyle(section).fontFamily}`;
  for (const node of root.querySelectorAll('.meeting-section')) {
    const block = node.closest('.meeting-block');
    block.dataset.sectionEm = toEm(node.textContent).toFixed(3);
  }
  const titlesOn = !root.classList.contains('course-titles-hidden');
  const longestWord = (nodes) => Math.max(0, ...nodes
    .flatMap((node) => node.textContent.split(/\s+/))
    .filter(Boolean)
    .map(toEm));
  for (const block of root.querySelectorAll('.meeting-block')) {
    const title = titlesOn ? [...block.querySelectorAll('.meeting-title')] : [];
    const details = [...block.querySelectorAll('.meeting-professor, .meeting-location, .meeting-time')];
    block.dataset.titleWordEm = longestWord(title).toFixed(3);
    block.dataset.detailWordEm = longestWord(details).toFixed(3);
  }
}

// The narrowest content width at which a word of `em` ems fits on one line,
// for text sized clamp(minSize, ratio * width, maxSize) as in timetable.css.
function widthForWord(em, minSize, ratio, maxSize) {
  if (!em) return 0;
  for (let width = 0; width <= 1000; width += 0.5) {
    const size = Math.min(maxSize, Math.max(minSize, ratio * width));
    if (em * size <= width) return width;
  }
  return 1000;
}

// Each day column is at least wide enough that every lane fits its longest
// unbreakable code part and section. Overlapping lanes also get MIN_LANE_WIDTH
// and room for their longest word, up to the width of the screen, so their
// words do not break. A code a few pixels too wide for its natural column is
// set a little smaller (down to CODE_SQUEEZE_FONT) instead of widening the
// column. A column that still needs more room is widened and the grid scrolls
// sideways. Padding depends on the column width, so a second pass settles it.
function setColumnWidths(canvas) {
  canvas.style.gridTemplateColumns = '';
  const columns = [...canvas.querySelectorAll('.day-column')];
  const natural = columns.map((column) => column.getBoundingClientRect().width);
  const gutter = canvas.querySelector('.time-gutter')?.offsetWidth || 0;
  const screen = els.scheduleScroll.clientWidth - gutter;
  const titlesShown = !canvas.classList.contains('course-titles-hidden');
  const hard = [];
  const soft = [];
  columns.forEach((column, index) => {
    let min = 0;
    let words = 0;
    for (const block of column.querySelectorAll('.meeting-block')) {
      const style = getComputedStyle(block);
      const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const gap = 2 * (parseFloat(style.getPropertyValue('--gap-x')) || 0);
      const lanes = Number(block.style.getPropertyValue('--lanes')) || 1;
      const room = natural[index] / lanes - gap - padding - BLOCK_SLACK;
      const codeSeg = Number(block.style.getPropertyValue('--code-seg')) || 4.8;
      let codeFont = CODE_MIN_FONT;
      if (codeSeg * CODE_MIN_FONT > room && codeSeg * CODE_SQUEEZE_FONT <= room) {
        codeFont = Math.floor((room / codeSeg) * 100) / 100;
      }
      block.style.setProperty('--code-min', `${codeFont}px`);
      const section = Number(block.dataset.sectionEm) || 0;
      let text = Math.max(codeSeg * codeFont, section * SECTION_FONT_SIZE);
      const longest = Math.max(
        titlesShown ? widthForWord(Number(block.dataset.titleWordEm), 9, 0.18, 11.5) : 0,
        widthForWord(Number(block.dataset.detailWordEm), 8.5, 0.16, 11.5),
      );
      if (lanes > 1) {
        text = Math.max(text, Math.min(longest, screen - gap - padding - BLOCK_SLACK));
      } else {
        words = Math.max(words, Math.ceil(longest + padding + gap + BLOCK_SLACK));
      }
      const lane = Math.max(text + padding + BLOCK_SLACK, lanes > 1 ? MIN_LANE_WIDTH : 0);
      min = Math.max(min, Math.ceil((lane + gap) * lanes));
    }
    hard.push(min);
    soft.push(Math.max(min, words));
  });
  const week = els.scheduleScroll.dataset.view === 'week';
  const template = columnTemplate(natural, hard, soft, week);
  canvas.style.gridTemplateColumns = `var(--tt-gutter) ${template.join(' ')}`;
}

// Columns share the width they would have had. Each gets what its blocks
// need, then room for its longest words where the total allows, and any
// space left goes to the narrowest columns. Only a need larger than the
// whole width makes the grid scroll sideways.
function columnTemplate(natural, hard, soft, week) {
  const total = natural.reduce((sum, width) => sum + width, 0);
  if (!week || hard.reduce((sum, width) => sum + width, 0) > total) {
    return natural.map((width, index) => (hard[index] - width >= 1 ? `${hard[index]}px` : 'var(--col)'));
  }
  const need = hard.map((width, index) => Math.max(width, Math.min(natural[index], soft[index])));
  const order = soft.map((width, index) => index).sort((a, b) => soft[a] - hard[a] - (soft[b] - hard[b]));
  for (const index of order) {
    const sum = need.reduce((a, b) => a + b, 0);
    if (sum - need[index] + soft[index] <= total) need[index] = soft[index];
  }
  if (need.every((width, index) => width - natural[index] < 1)) return natural.map(() => 'var(--col)');
  const widest = [...need].sort((a, b) => b - a);
  let rest = total;
  let level = total / need.length;
  for (let i = 0; i < widest.length; i += 1) {
    level = rest / (widest.length - i);
    if (widest[i] <= level) break;
    rest -= widest[i];
  }
  return need.map((width) => `${Math.floor(Math.max(width, level) * 100) / 100}px`);
}

function watchGridWidth() {
  if (gridWidthObserver) gridWidthObserver.disconnect();
  if (typeof ResizeObserver !== 'function') return;
  let lastWidth = els.scheduleScroll.clientWidth;
  gridWidthObserver = new ResizeObserver(() => {
    const width = els.scheduleScroll.clientWidth;
    if (width === lastWidth) return;
    lastWidth = width;
    scheduleGridFit();
  });
  gridWidthObserver.observe(els.scheduleScroll);
}

function markToday(canvas = els.scheduleCanvas.querySelector('.timetable')) {
  if (!canvas) return;
  const now = new Date();
  const todayKey = WEEKDAY_KEYS[now.getDay()];
  const minutes = now.getHours() * 60 + now.getMinutes();
  const start = Number(canvas.dataset.start);
  const end = Number(canvas.dataset.end);
  canvas.querySelector('.now-line')?.remove();
  for (const column of canvas.querySelectorAll('.day-column')) {
    const isToday = column.dataset.day === todayKey;
    column.classList.toggle('is-today', isToday);
    const header = column.querySelector('.day-header');
    if (isToday) header.setAttribute('aria-current', 'date');
    else header.removeAttribute('aria-current');
    if (!isToday || minutes < start || minutes > end) continue;
    const line = document.createElement('div');
    line.className = 'now-line';
    line.setAttribute('aria-hidden', 'true');
    line.style.top = `${((minutes - start) / (end - start)) * 100}%`;
    column.querySelector('.day-body').appendChild(line);
  }
}

// One hour height for the whole grid: the smallest at which every block in
// the current view shows all of its text, wrapped at its current width. The
// page scrolls when that makes the grid taller than the screen.
// Viewport height times scale stays the same while the user pinch-zooms.
function fitGridHeight() {
  const canvas = els.scheduleCanvas.querySelector('.timetable');
  const card = els.schedulePanel.querySelector('.panel-card');
  if (!canvas || !card || els.schedulePanel.hidden) return;
  measureCodes(canvas);
  setColumnWidths(canvas);
  const hourHeight = Math.max(MIN_HOUR_HEIGHT, contentHourHeight(canvas));
  canvas.style.setProperty('--hour-height', `${hourHeight.toFixed(2)}px`);
  const viewport = window.visualViewport;
  const viewportHeight = viewport
    ? viewport.height * viewport.scale
    : window.innerHeight;
  const nav = document.getElementById('mainNav');
  const navBottom = nav ? Math.max(0, nav.getBoundingClientRect().bottom) : 0;
  const rootStyle = getComputedStyle(document.documentElement);
  const topSpace = Math.max(navBottom, parseFloat(rootStyle.scrollPaddingTop) || 0);
  const gridTop = els.scheduleScroll.getBoundingClientRect().top;
  const aboveGrid = gridTop - card.getBoundingClientRect().top;
  const scrollStyle = getComputedStyle(els.scheduleScroll);
  const bottomSpace =
    parseFloat(scrollStyle.getPropertyValue('--tt-bottom-space')) || 0;
  // From 720px the toolbar sits in the header card and covers nothing.
  const toolbarFloats = getComputedStyle(els.scheduleToolbar).position === 'fixed';
  const toolbarTop = els.scheduleToolbar.getBoundingClientRect().top;
  const toolbarCover = toolbarFloats ? Math.max(0, window.innerHeight - toolbarTop) : 0;
  const restGridBottom = topSpace + aboveGrid + els.scheduleScroll.offsetHeight;
  const spaceBelowGrid = viewportHeight - restGridBottom;
  const pushBelowScreen = spaceBelowGrid < toolbarCover + bottomSpace + BELOW_GRID_ROOM;
  els.scheduleScroll.style.marginBottom =
    `${pushBelowScreen ? Math.max(bottomSpace, spaceBelowGrid) : bottomSpace}px`;
  syncDayHeaders();
}

// Reads each block's full height with its text wrapped at its current width,
// and returns the hour height at which the tallest one per minute fits.
function contentHourHeight(canvas) {
  canvas.setAttribute('data-measure', '');
  let needed = 0;
  for (const block of canvas.querySelectorAll('.meeting-block')) {
    const minutes = Number(block.dataset.minutes);
    if (!minutes) continue;
    const height = block.getBoundingClientRect().height + BLOCK_SLACK;
    needed = Math.max(needed, (height * 60) / minutes);
  }
  canvas.removeAttribute('data-measure');
  return needed;
}

let gridFitFrame = 0;
// The grid scrolls sideways inside its own box, so CSS sticky cannot hold the
// day names against the page. They are moved down by hand to stay under the
// navigation while the grid is on screen.
let dayHeaderFrame = 0;

function syncDayHeaders() {
  const canvas = els.scheduleCanvas.querySelector('.timetable');
  if (!canvas || els.schedulePanel.hidden) return;
  const nav = document.getElementById('mainNav');
  const navBottom = nav ? Math.max(0, nav.getBoundingClientRect().bottom) : 0;
  const header = canvas.querySelector('.day-header');
  const headerHeight = header ? header.offsetHeight : 0;
  const top = canvas.getBoundingClientRect().top;
  const limit = Math.max(0, canvas.offsetHeight - headerHeight);
  const shift = Math.min(limit, Math.max(0, navBottom - top));
  canvas.style.setProperty('--head-shift', `${Math.round(shift)}px`);
  canvas.toggleAttribute('data-head-stuck', shift > 0);
}

function scheduleDayHeaderSync() {
  if (dayHeaderFrame) return;
  dayHeaderFrame = window.requestAnimationFrame(() => {
    dayHeaderFrame = 0;
    syncDayHeaders();
  });
}

function scheduleGridFit() {
  if (gridFitFrame) return;
  gridFitFrame = window.requestAnimationFrame(() => {
    gridFitFrame = 0;
    fitGridHeight();
  });
}

function setScheduleView(view) {
  els.scheduleScroll.dataset.view = view;
  for (const button of els.viewSwitch.querySelectorAll('button[data-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
}

function scrollScheduleToToday() {
  const scroll = els.scheduleScroll;
  if (scroll.dataset.view === 'week') return;
  const today = scroll.querySelector('.day-column.is-today');
  const gutter = scroll.querySelector('.time-gutter');
  scroll.scrollLeft = today && gutter ? today.offsetLeft - gutter.offsetWidth : 0;
}

function initViewSwitch() {
  setScheduleView('week');
  els.viewSwitch.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-view]');
    if (!button) return;
    setScheduleView(button.dataset.view);
    fitGridHeight();
    scrollScheduleToToday();
  });
  window.addEventListener('resize', scheduleGridFit, { passive: true });
  window.addEventListener('orientationchange', scheduleGridFit, { passive: true });
  window.visualViewport?.addEventListener('resize', scheduleGridFit, { passive: true });
  window.addEventListener('scroll', scheduleDayHeaderSync, { passive: true });
  // Text measured before a web font arrives is measured again with it.
  document.fonts?.addEventListener?.('loadingdone', scheduleGridFit);
  document.fonts?.ready.then(scheduleGridFit);
}

function readClassStyle() {
  try {
    const stored = localStorage.getItem(CLASS_STYLE_STORAGE_KEY);
    return CLASS_STYLES.includes(stored) ? stored : CLASS_STYLES[0];
  } catch {
    return CLASS_STYLES[0];
  }
}

function applyClassStyle(style) {
  document.documentElement.dataset.classStyle = style;
  const buttons = els.classStyleSwitch.querySelectorAll('button[data-class-style]');
  for (const button of buttons) {
    button.setAttribute('aria-pressed', String(button.dataset.classStyle === style));
  }
}

function initClassStyle() {
  applyClassStyle(readClassStyle());
  els.classStyleSwitch.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-class-style]');
    if (!button) return;
    applyClassStyle(button.dataset.classStyle);
    try {
      localStorage.setItem(CLASS_STYLE_STORAGE_KEY, button.dataset.classStyle);
    } catch {
      // Without storage the choice still holds until the page is reloaded.
    }
  });
}

function renderMeetingCard(entry, canvasStart, span) {
  const { meeting, resolved, effective } = entry;
  const text = meetingBlockText(meeting, resolved);
  const block = document.createElement('div');
  block.className = 'meeting-block';
  applyPaletteStyles(block, resolved.palette);
  block.style.top = `${meetingTop(effective, canvasStart, span)}%`;
  block.style.height = `${meetingHeight(effective, span)}%`;
  block.setAttribute('role', 'cell');
  block.setAttribute('tabindex', '0');
  block.setAttribute('aria-label', formatMeetingDetails(meeting, resolved));
  block.setAttribute('aria-haspopup', 'dialog');
  block.dataset.course = resolved.courseKey;
  block.dataset.section = resolved.sectionKey;
  block.dataset.meetingId = resolved.meetingId;
  block.dataset.minutes = String(effective.endMinutes - effective.startMinutes);

  const codeNode = document.createElement('strong');
  codeNode.className = 'meeting-code';
  for (const part of text.code.split(CODE_BREAK)) {
    if (codeNode.childNodes.length) codeNode.appendChild(document.createElement('wbr'));
    codeNode.appendChild(document.createTextNode(part));
  }
  const sectionNode = document.createElement('span');
  sectionNode.className = 'meeting-section';
  sectionNode.textContent = text.section;
  const codeGroup = document.createElement('span');
  codeGroup.className = 'meeting-code-group';
  codeGroup.append(codeNode, sectionNode);
  const primary = document.createElement('div');
  primary.className = 'meeting-primary';
  primary.appendChild(codeGroup);

  const title = document.createElement('span');
  title.className = 'meeting-title';
  title.textContent = text.title;

  const location = document.createElement('span');
  location.className = 'meeting-location';
  const [room, ...placeDetails] = text.location.split(' · ');
  const roomNode = document.createElement('span');
  roomNode.className = 'meeting-room';
  roomNode.textContent = room;
  location.appendChild(roomNode);
  if (placeDetails.length) {
    const detailNode = document.createElement('span');
    detailNode.className = 'meeting-place';
    detailNode.textContent = ` · ${placeDetails.join(' · ')}`;
    location.appendChild(detailNode);
  }

  const time = document.createElement('span');
  time.className = 'meeting-time';
  time.textContent = text.time;

  block.append(primary, title);
  if (text.professor) {
    const professor = document.createElement('span');
    professor.className = 'meeting-professor';
    professor.textContent = text.professor;
    block.append(professor);
  }
  block.append(location, time);
  block.addEventListener('click', () => openCustomizationDialog(meeting, block));
  block.addEventListener('keydown', (event) => {
    if (event.target !== block) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openCustomizationDialog(meeting, block);
    }
  });
  return block;
}

// Overlapping meetings share the column side by side. Each cluster of meetings
// that overlap in a chain gets lanes, and setColumnWidths widens the column so
// every lane keeps room for its text.
function renderDayMeetings(body, dayMeetings, canvasStart, span) {
  const byStart = (a, b) => a.effective.startMinutes - b.effective.startMinutes;
  const sorted = [...dayMeetings].sort(byStart);
  let cluster = [];
  let clusterEnd = -1;
  let maxLanes = 1;
  const placeCluster = () => {
    const laneEnds = [];
    for (const item of cluster) {
      let lane = laneEnds.findIndex((end) => end <= item.start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = item.end;
      item.block.style.setProperty('--lane', String(lane));
    }
    for (const item of cluster) {
      item.block.style.setProperty('--lanes', String(laneEnds.length));
      item.block.classList.toggle('is-overlap', laneEnds.length > 1);
    }
    maxLanes = Math.max(maxLanes, laneEnds.length);
    cluster = [];
  };
  for (const entry of sorted) {
    const { startMinutes: start, endMinutes: end } = entry.effective;
    if (cluster.length && start >= clusterEnd) placeCluster();
    const block = renderMeetingCard(entry, canvasStart, span);
    body.appendChild(block);
    cluster.push({ block, start, end });
    clusterEnd = Math.max(clusterEnd, end);
  }
  if (cluster.length) placeCluster();
  return maxLanes;
}

export function renderSchedule(schedule) {
  if (!schedule || !Array.isArray(schedule.meetings) || !schedule.meetings.length) {
    throw new Error('Invalid schedule passed to renderSchedule');
  }
  closeActivePopover();
  els.scheduleCanvas.replaceChildren();
  const previewTheme = getPngTheme();
  els.scheduleScroll.dataset.previewTheme = previewTheme;
  const profile = activeProfile();
  const courseColorMap = buildCourseColorMap(schedule, profile);
  const entries = resolveScheduleEntries(schedule, profile);
  const timedEntries = entries.filter((entry) => entry.resolved.scheduled);
  renderCourseLegend(schedule, courseColorMap, entries);
  renderManualDetails(entries);
  const allMinutes = timedEntries.flatMap(({ effective }) => [effective.startMinutes, effective.endMinutes]);
  const lastPeriodEnd = STANDARD_PERIODS[STANDARD_PERIODS.length - 1][1];
  const firstPeriodStart = STANDARD_PERIODS[0][0];
  const firstMinute = allMinutes.length ? Math.min(...allMinutes) : firstPeriodStart;
  const lastMinute = allMinutes.length ? Math.max(...allMinutes) : lastPeriodEnd;
  const canvasStart = Math.max(0, Math.floor(firstMinute / 60) * 60);
  const lastHour = Math.ceil(lastMinute / 60) * 60;
  const canvasEnd = Math.min(1440, Math.max(canvasStart + 60, lastHour));
  const span = canvasEnd - canvasStart;

  const canvas = document.createElement('div');
  canvas.className = 'timetable';
  canvas.setAttribute('role', 'table');
  canvas.setAttribute('aria-label', `Weekly timetable for ${schedule.session}`);
  canvas.dataset.start = String(canvasStart);
  canvas.dataset.end = String(canvasEnd);
  canvas.style.setProperty('--hours', String(span / 60));
  const corner = document.createElement('div');
  corner.className = 'grid-corner';
  corner.setAttribute('aria-hidden', 'true');
  const timeGutter = document.createElement('div');
  timeGutter.className = 'time-gutter';
  timeGutter.setAttribute('role', 'rowheader');
  canvas.append(corner, timeGutter);
  const hourMarks = [];
  for (let minutes = canvasStart; minutes <= canvasEnd; minutes += 60) {
    hourMarks.push(minutes);
  }
  for (const minutes of hourMarks) {
    const guide = document.createElement('div');
    guide.className = 'guide-line';
    guide.style.top = `${meetingTop({ startMinutes: minutes }, canvasStart, span)}%`;
    const isEdge = minutes === canvasStart || minutes === canvasEnd;
    if (!isEdge) guide.appendChild(formatHourLabel(minutes));
    timeGutter.appendChild(guide);
  }

  for (const day of DAY_ORDER) {
    const dayMeetings = timedEntries.filter(({ effective }) => effective.day === day);
    const column = document.createElement('div');
    column.className = 'day-column';
    column.setAttribute('role', 'columnheader');
    column.dataset.day = day;
    const header = document.createElement('div');
    header.className = 'day-header';
    const dayName = document.createElement('span');
    dayName.className = 'day-name';
    dayName.textContent = DAY_LABELS[day].slice(0, 3);
    header.appendChild(dayName);
    const body = document.createElement('div');
    body.className = 'day-body';
    for (const minutes of hourMarks.slice(0, -1)) {
      body.appendChild(createDayGridline(minutes, canvasStart, span, 'major'));
    }
    const lanes =
      renderDayMeetings(body, dayMeetings, canvasStart, span);
    column.dataset.lanes = String(lanes);
    column.append(header, body);
    canvas.appendChild(column);
  }
  canvas.classList.toggle('course-titles-hidden', !showCourseTitles);
  els.sessionLabel.textContent = schedule.session;
  const courseCount = new Set(entries.map(({ meeting }) => normalizeCourseCode(meeting.courseCode))).size;
  els.summaryLabel.textContent = `${courseCount} ${courseCount === 1 ? 'course' : 'courses'} · ${schedule.meetings.length} ${schedule.meetings.length === 1 ? 'meeting' : 'meetings'}`;
  els.scheduleCanvas.replaceChildren(canvas);
  markToday(canvas);
  fitGridHeight();
  watchGridWidth();
}

export function replaceSchedule(schedule) {
  closeCalendarExportDialog();
  setCalendarExportOpen(false);
  currentSchedule = schedule;
  setCalendarWindow(schedule.session);
  resetCalendarDateState();
  prefillTermDates(schedule);
  els.schedulePanel.hidden = false;
  document.body.classList.add('has-schedule');
  setCustomizationOpen(false);
  const scheduleCard = els.schedulePanel.querySelector('.reveal');
  if (scheduleCard) scheduleCard.classList.add('visible');
  renderSchedule(schedule);
  scrollScheduleToToday();
  setStatus('');
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const card = els.schedulePanel.querySelector('.panel-card') || els.schedulePanel;
  window.requestAnimationFrame(() => card.scrollIntoView({ behavior, block: 'start' }));
}

// On a phone the landing status line sits below the fold, so it is scrolled
// to the middle of the screen where the user is looking.
function showImportError(message) {
  els.importHint.open = true;
  setStatus(message, 'error');
  if (document.body.classList.contains('has-schedule')) return;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  els.statusRegion.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
}

function isImageFile(file) {
  return String(file.type || '').startsWith('image/') || IMAGE_FILE_PATTERN.test(String(file.name || ''));
}

function updateOpenLastButton() {
  const stored = loadLastTimetable();
  els.openLastBtn.hidden = !stored;
  if (!stored) {
    els.openLastBtn.replaceChildren();
    return;
  }
  const session = document.createElement('span');
  session.className = 'open-last-session';
  session.textContent = `(${stored.session})`;
  const label = document.createElement('span');
  label.append('Open my last timetable ', session);
  els.openLastBtn.replaceChildren(label);
}

function openLastTimetable() {
  const stored = loadLastTimetable();
  if (!stored || importInProgress) {
    updateOpenLastButton();
    return;
  }
  replaceSchedule(stored);
}

// Clearing acts at once and offers Undo, since the timetable and the saved
// copy are both gone afterwards.
function clearScheduleWithUndo(event) {
  // A click with detail 0 came from Enter or Space, not a pointer.
  const fromKeyboard = event?.detail === 0;
  const previous = currentSchedule;
  const previousTitles = showCourseTitles;
  clearSchedule();
  forgetLastTimetable();
  updateOpenLastButton();
  els.browseBtn.focus();
  if (!previous) return;
  showToast('Timetable cleared.', {
    actionLabel: 'Undo',
    duration: UNDO_TOAST_MS,
    onAction: () => {
      replaceSchedule(previous);
      saveLastTimetable(previous);
      updateOpenLastButton();
      showCourseTitles = previousTitles;
      els.showCourseTitles.checked = previousTitles;
      renderSchedule(previous);
      els.downloadPngBtn.focus({ preventScroll: true });
    },
  });
  if (fromKeyboard) els.toastAction.focus();
}

export function clearSchedule() {
  importGeneration += 1;
  currentSchedule = null;
  if (editorContext) closeCustomizationDialog();
  closeCalendarExportDialog();
  showCourseTitles = true;
  els.showCourseTitles.checked = true;
  els.fileInput.value = '';
  els.dropZone.classList.remove('drop-active');
  resetScheduleView();
}

export async function handleFile(file) {
  if (!file || importInProgress) return;
  if (isImageFile(file)) {
    els.fileInput.value = '';
    showImportError("That's an image. AnimoSort needs the EAF PDF from Archershub, not a screenshot.");
    return;
  }
  if (file.size > MAX_EAF_FILE_SIZE) {
    els.fileInput.value = '';
    showImportError('This PDF is larger than 1 MB. Choose an Archershub EAF PDF under 1 MB.');
    return;
  }
  const generation = ++importGeneration;
  activeImportGeneration = generation;
  setImporting(true);
  setImportProgress({ phase: 'reading', percent: 5, message: 'Preparing the EAF locally…' });
  try {
    const schedule = await import('./eaf-parser.js?v=0.5.0').then((module) => module.parseEafFile(file, setImportProgress));
    if (generation !== importGeneration) return;
    replaceSchedule(schedule);
    saveLastTimetable(schedule);
    updateOpenLastButton();
    const courseCount = new Set(schedule.meetings.map((meeting) => normalizeCourseCode(meeting.courseCode))).size;
    setImportProgress({ phase: 'complete', percent: 100, message: 'Timetable ready.' });
    setStatus(`${schedule.session} is ready with ${courseCount} ${courseCount === 1 ? 'course' : 'courses'}.`);
  } catch (error) {
    if (generation !== importGeneration) return;
    if (error instanceof EafParseError) showImportError(error.message);
    else showImportError('Something went wrong while reading the file. Please try again with the original Archershub EAF PDF.');
  } finally {
    if (activeImportGeneration === generation) {
      activeImportGeneration = null;
      els.fileInput.value = '';
      setImporting(false);
      setImportProgress();
    }
  }
}

function handleProfileSelection(profileId) {
  try {
    const nextStore = setActiveProfile(profileStore, profileId);
    persistStore(nextStore, `Using “${getActiveProfile(nextStore).name}”.`);
  } catch (error) {
    setProfileStatus(error.message || 'That profile is not available.', 'error');
    renderProfileControls();
  }
}

function handleNewProfile() {
  const requested = window.prompt('Name this customization profile:', 'New profile');
  if (requested === null) return;
  try {
    const nextStore = addProfile(profileStore, createProfile(requested));
    persistStore(nextStore, `Created “${getActiveProfile(nextStore).name}”.`);
  } catch (error) {
    setProfileStatus(error.message || 'Enter a profile name between 1 and 64 characters.', 'error');
  }
}

function handleProfileRename() {
  const requested = window.prompt('Rename this customization profile:', activeProfile().name);
  if (requested === null) return;
  try {
    const nextStore = renameProfile(profileStore, profileStore.activeProfileId, requested);
    persistStore(nextStore, `Renamed profile to “${getActiveProfile(nextStore).name}”.`);
  } catch (error) {
    setProfileStatus(error.message || 'Enter a profile name between 1 and 64 characters.', 'error');
  }
}

function handleProfileDelete() {
  if (profileStore.activeProfileId === 'default') {
    setProfileStatus('The Default profile cannot be deleted.', 'error');
    return;
  }
  const name = activeProfile().name;
  if (!window.confirm(`Delete the “${name}” customization profile?`)) return;
  try {
    persistStore(deleteProfile(profileStore, profileStore.activeProfileId), `Deleted “${name}”.`);
  } catch (error) {
    setProfileStatus(error.message || 'That profile could not be deleted.', 'error');
  }
}

// Reset colors and Reset section details act at once with Undo. The Profiles
// sheet closes first, because the toast sits behind a modal sheet and could
// not be reached, and the change is easier to judge on the timetable.
function handleProfileReset(scope) {
  if (scope === 'all' && !window.confirm('Reset all colors and section details in this profile?')) return;
  const messages = {
    colors: 'Colors reset to Plain/Neutral.',
    details: 'Section details reset to EAF values.',
    all: 'Everything reset to Plain/Neutral and EAF values.',
  };
  const profileId = profileStore.activeProfileId;
  const previous = activeProfile();
  try {
    if (scope === 'all') {
      updateActiveProfile((profile) => resetProfile(profile, scope), messages[scope]);
      return;
    }
    updateActiveProfile((profile) => resetProfile(profile, scope));
  } catch (error) {
    setProfileStatus(error.message || 'The profile could not be reset.', 'error');
    return;
  }
  setCustomizationOpen(false);
  showToast(messages[scope], {
    actionLabel: 'Undo',
    duration: UNDO_TOAST_MS,
    onAction: () => {
      if (!profileStore.profiles.some((entry) => entry.id === profileId)) return;
      persistStore({
        ...profileStore,
        profiles: profileStore.profiles.map((entry) => entry.id === profileId ? { ...entry, profile: previous } : entry),
      });
      showToast(scope === 'colors' ? 'Colors restored.' : 'Section details restored.');
    },
  });
}

// The button is disabled while the image builds, so a second tap cannot start
// a second download. aria-disabled keeps keyboard focus on the button.
async function saveScheduleImage() {
  if (!currentSchedule || pngExportInProgress) return;
  pngExportInProgress = true;
  els.downloadPngBtn.setAttribute('aria-disabled', 'true');
  els.downloadPngBtn.setAttribute('aria-busy', 'true');
  try {
    await downloadSchedulePng(currentSchedule, {
      showCourseTitles,
      profile: activeProfile(),
      theme: getPngTheme(),
      classStyle: document.documentElement.dataset.classStyle,
    });
    showToast('Image saved to Downloads.');
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    showToast('The image could not be made. Please try again.', { kind: 'error' });
  } finally {
    pngExportInProgress = false;
    els.downloadPngBtn.removeAttribute('aria-disabled');
    els.downloadPngBtn.removeAttribute('aria-busy');
  }
}

// Shuffling replaces every course colour, including picked ones, so it offers Undo.
function handleRandomizeColors() {
  if (!currentSchedule) return;
  const codes = [...new Set(currentSchedule.meetings.map((meeting) => meeting.courseCode))];
  const profileId = profileStore.activeProfileId;
  const previous = activeProfile();
  updateActiveProfile((profile) => randomizeCourseColors(profile, codes));
  showToast('Colors shuffled.', {
    actionLabel: 'Undo',
    duration: UNDO_TOAST_MS,
    onAction: () => {
      if (!profileStore.profiles.some((entry) => entry.id === profileId)) return;
      persistStore({
        ...profileStore,
        profiles: profileStore.profiles.map((entry) => entry.id === profileId ? { ...entry, profile: previous } : entry),
      });
      showToast('Colors restored.');
    },
  });
}

async function handleCustomizationFile(file) {
  els.customizationFile.value = '';
  if (!file) return;
  if (file.size > MAX_CUSTOMIZATION_FILE_SIZE) {
    setProfileStatus('This configuration is larger than 256 KiB.', 'error');
    return;
  }
  if (file.type && file.type !== 'application/json' && !/\.json$/i.test(file.name || '')) {
    setProfileStatus('Choose an AnimoSort customization JSON file.', 'error');
    return;
  }
  try {
    const profile = parseProfileJson(await file.text(), file.name);
    const nextStore = addProfile(profileStore, profile);
    const importedName = getActiveProfile(nextStore).name;
    persistStore(nextStore, `Imported “${importedName}” successfully.`);
  } catch (error) {
    setProfileStatus(error.message || 'The customization file could not be imported.', 'error');
  }
}

function downloadCustomization() {
  const profile = activeProfile();
  const blob = new Blob([serializeProfile(profile)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = profileFilename(profile);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    link.remove();
  }, 1000);
  setProfileStatus(`Downloaded “${profile.name}”.`);
}

function getDraftColorHex(value) {
  return normalizeHexColor(getPaletteById(value).swatch) || '#94a3b8';
}

function setEditorDraftColor(value, changed = true) {
  const normalized = typeof value === 'string' && value.startsWith('#') ? normalizeHexColor(value) : value;
  const palette = getPaletteById(normalized || 'plain');
  editorContext.draftColor = normalized || 'plain';
  if (changed) editorContext.colorChanged = true;
  const hex = getDraftColorHex(normalized || 'plain');
  els.customizationColor.value = hex;
  els.customizationHex.value = hex.toUpperCase();
  els.customizationHex.classList.remove('invalid');
  els.customizationPaletteOptions.querySelectorAll('[data-palette]').forEach((button) => {
    button.classList.toggle('active', button.dataset.palette === editorContext.draftColor);
  });
  els.customizationColor.style.setProperty('--draft-swatch', palette.swatch);
}

function renderEditorPaletteOptions() {
  els.customizationPaletteOptions.replaceChildren();
  const options = [{ id: 'plain', name: 'Plain / Neutral', swatch: COURSE_PALETTES[0].swatch }, ...COURSE_PALETTES.slice(1)];
  for (const palette of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'customization-palette-option';
    button.dataset.palette = palette.id;
    button.style.background = palette.swatch;
    button.title = palette.name;
    button.setAttribute('aria-label', palette.name);
    button.addEventListener('click', () => setEditorDraftColor(palette.id));
    els.customizationPaletteOptions.appendChild(button);
  }
}

function getSelectedEditorScope() {
  if (!editorContext?.hasPair) return 'meeting';
  return els.customizationScopePair.checked ? 'pair' : 'meeting';
}

function setSelectedEditorScope(scope) {
  const nextScope = scope === 'pair' && editorContext?.hasPair ? 'pair' : 'meeting';
  els.customizationScopeMeeting.checked = nextScope === 'meeting';
  els.customizationScopePair.checked = nextScope === 'pair';
  if (editorContext) editorContext.scope = nextScope;
  return nextScope;
}

function getEditorProfile() {
  return editorContext?.stagedProfile || activeProfile();
}

function getEditorMeetingOverride(profile = getEditorProfile()) {
  if (!editorContext) return null;
  const section = profile.sections?.[editorContext.sectionKey];
  const meetings = section?.meetings;
  const override = meetings?.[editorContext.resolved.meetingId];
  return override && typeof override === 'object' ? override : null;
}

function updateEditorScopeChanged() {
  if (!editorContext) return;
  editorContext.scopeChanged = editorContext.scope !== editorContext.initialScope
    || Boolean(editorContext.stagedProfile)
    || Boolean(editorContext.conflictChoice);
}

function closeSyncConflictSheet(restoreFocus = false) {
  if (!els.customizationConflictDialog) return;
  if (typeof els.customizationConflictDialog.close === 'function') {
    if (els.customizationConflictDialog.open) els.customizationConflictDialog.close();
  } else {
    els.customizationConflictDialog.hidden = true;
  }
  if (restoreFocus && editorContext) {
    const target = editorContext.scope === 'pair' ? els.customizationScopePair : els.customizationScopeMeeting;
    if (target && typeof target.focus === 'function') target.focus();
  }
}

export function closeCustomizationDialog() {
  if (!els.customizationDialog) return;
  const trigger = editorContext?.trigger;
  closeSyncConflictSheet(false);
  if (typeof els.customizationDialog.close === 'function' && els.customizationDialog.open) els.customizationDialog.close();
  else els.customizationDialog.hidden = true;
  document.body.classList.remove('dialog-open');
  editorContext = null;
  if (trigger && typeof trigger.focus === 'function') trigger.focus();
}

function getSelectedEditorMode() {
  return els.customizationForm.querySelector('input[name="customization-mode"]:checked')?.value || 'inherit';
}

function inferSourceMeetingMode(meeting) {
  const sourceLocation = String(meeting?.location || '').trim();
  if (meeting?.modality === 'online' || /^online$/i.test(sourceLocation)) return 'online';
  const hasScheduledTime = meeting?.scheduled !== false
    && DAY_LABELS[meeting?.day]
    && Number.isInteger(meeting?.startMinutes)
    && Number.isInteger(meeting?.endMinutes)
    && meeting.endMinutes > meeting.startMinutes;
  return hasScheduledTime ? 'f2f' : 'async';
}

function getEditorEffectiveMode() {
  const selectedMode = getSelectedEditorMode();
  return selectedMode === 'inherit' ? editorContext?.sourceMode || 'async' : selectedMode;
}

function isPhysicalRoomValue(value) {
  const normalized = String(value || '').trim();
  return /^(?:room\s+)?[A-Z]{1,6}\s*\d[A-Z0-9-]*$/i.test(normalized);
}

function formatCustomizationError(error) {
  if (error?.code !== 'MEETING_OVERLAP' || !Array.isArray(error.details?.meetings) || error.details.meetings.length < 2) {
    return error?.message || 'The class customization could not be saved.';
  }
  const [first, second] = error.details.meetings;
  const label = (meeting) => {
    const ordinal = typeof meeting.id === 'string' ? Number(meeting.id.split('::').pop()) : NaN;
    const suffix = Number.isInteger(ordinal) ? ` meeting ${ordinal + 1}` : '';
    return `${meeting.courseCode || 'Class'} ${meeting.section || ''}${suffix}`.trim();
  };
  const time = (meeting) => `${formatInputTime(meeting.startMinutes)} - ${formatInputTime(meeting.endMinutes)}`;
  const day = DAY_LABELS[error.details.day] || error.details.day || 'the same day';
  return `These changes make ${label(first)} (${time(first)}) and ${label(second)} (${time(second)}) overlap on ${day}. Adjust the Time fields or choose This meeting.`;
}

function updateEditorModePresentation() {
  if (!editorContext) return;
  const selectedMode = getSelectedEditorMode();
  const mode = getEditorEffectiveMode();
  const previousMode = editorContext.presentedMode;
  const isOnline = mode === 'online';
  const isAsync = mode === 'async';
  const crossedDeliveryBoundary = previousMode && previousMode !== mode
    && ((previousMode === 'online' && mode === 'f2f') || (previousMode === 'f2f' && mode === 'online'));
  if (crossedDeliveryBoundary) {
    els.customizationRoom.value = '';
    editorContext.changedFields.add('room');
  }
  if (selectedMode === 'inherit' && editorContext.sourceMode === 'async' && previousMode && previousMode !== 'async') {
    els.customizationDay.value = '';
    els.customizationStartTime.value = '';
    els.customizationEndTime.value = '';
    els.customizationRoom.value = '';
    editorContext.changedFields.add('time');
    editorContext.changedFields.add('room');
  }
  els.customizationForm.classList.toggle('is-online', isOnline);
  els.customizationForm.classList.toggle('is-async', isAsync);
  els.customizationRoomLabel.textContent = isOnline ? 'Platform or link' : 'Room';
  if (isOnline && isPhysicalRoomValue(els.customizationRoom.value)) {
    els.customizationRoom.value = '';
    editorContext.changedFields.add('room');
  }
  els.customizationRoom.placeholder = isOnline ? 'Optional; e.g. Zoom or a URL' : isAsync ? 'Not used for async classes' : 'e.g. G404B';
  els.customizationRoomHelp.textContent = isOnline
    ? 'Leave blank for Online. A full http:// or https:// URL is included in .ics; calendar apps decide how it appears.'
    : isAsync
      ? 'Async classes have no fixed time or room.'
      : 'Optional if the EAF does not include a room.';
  els.customizationRoom.disabled = isAsync;
  els.customizationModeHelp.textContent = selectedMode === 'inherit'
    ? `Automatic uses what the EAF says (${isOnline ? 'Online' : isAsync ? 'Async' : 'F2F'}).`
    : isOnline
      ? 'This meeting is online.'
      : 'This meeting is in person.';
  editorContext.presentedMode = mode;
}

function getPairStateForEditor(scope = editorContext?.scope, profile = getEditorProfile()) {
  if (!editorContext?.hasPair || !currentSchedule) return null;
  return getPairCustomizationState(currentSchedule, profile, editorContext.meeting, scope);
}

function updatePairScopePresentation() {
  if (!editorContext) return;
  const scope = getSelectedEditorScope();
  editorContext.scope = scope;
  updateEditorScopeChanged();
  const pairState = getPairStateForEditor(scope);
  if (pairState) editorContext.pairState = pairState;

  els.customizationScopeGroup.hidden = !editorContext.hasPair;
  els.customizationScopePair.disabled = !editorContext.hasPair;
  els.customizationScopeMeeting.checked = scope === 'meeting';
  els.customizationScopePair.checked = scope === 'pair';
  if (editorContext.hasPair && pairState) {
    const labels = getPairScopeLabel(pairState);
    els.customizationScopeHelp.textContent = labels.help;
    els.customizationPairStatus.textContent = labels.status;
    els.customizationPairStatus.hidden = !labels.status;
  } else {
    els.customizationScopeHelp.textContent = 'Only this meeting changes.';
    els.customizationPairStatus.textContent = '';
    els.customizationPairStatus.hidden = true;
  }
  els.customizationContext.textContent = `${editorContext.meeting.courseCode} ${editorContext.meeting.section} · ${scope === 'pair' && editorContext.hasPair ? 'Changes apply to both meetings.' : 'Only this meeting changes.'}`;
  els.customizationForm.classList.toggle('is-unsynced', scope !== 'pair');
  const stateLabel = els.customizationForm.querySelector('[data-sync-state]');
  if (stateLabel) stateLabel.textContent = editorContext.hasPair && scope === 'pair' ? 'Paired meetings' : 'This meeting';
  els.resetSectionBtn.textContent = scope === 'pair' && editorContext.hasPair ? 'Reset this pair' : 'Reset this class';
  updateEditorModePresentation();
}

function renderConflictDiff(pairState) {
  els.customizationSyncDiff.replaceChildren();
  for (const difference of pairState?.conflicts || []) {
    const formatted = formatPairFieldDifference(difference);
    const row = document.createElement('div');
    row.className = 'customization-sync-diff-row';
    const label = document.createElement('strong');
    label.className = 'customization-sync-diff-label';
    label.textContent = formatted.label;
    const current = document.createElement('span');
    current.className = 'customization-sync-diff-value';
    current.dataset.diffSide = 'current';
    current.textContent = formatted.current;
    current.setAttribute('aria-label', formatted.ariaLabel);
    const pair = document.createElement('span');
    pair.className = 'customization-sync-diff-value';
    pair.dataset.diffSide = 'pair';
    pair.textContent = formatted.pair;
    row.append(label, current, pair);
    els.customizationSyncDiff.appendChild(row);
  }
}

function openSyncConflictSheet(pairState) {
  if (!editorContext || !pairState?.hasActionableConflict) return;
  editorContext.pendingConflict = true;
  editorContext.pendingScope = 'pair';
  editorContext.requestedScope = 'pair';
  editorContext.pairState = pairState;
  setSelectedEditorScope('meeting');
  renderConflictDiff(pairState);
  const hasPeerChanges = pairState.peerOverrideFields.length > 0;
  els.customizationConflictCopy.textContent = hasPeerChanges
    ? "This meeting has its own changes. Choose which details to keep. The other meeting's separate changes will stay separate unless they are part of the fields you choose to share."
    : 'This meeting has its own changes. Choose which details to keep.';
  els.customizationConflictDialog.hidden = false;
  if (typeof els.customizationConflictDialog.showModal === 'function') els.customizationConflictDialog.showModal();
  const firstAction = els.customizationConflictDialog.querySelector('[data-sync-choice="use-pair"]');
  if (firstAction) firstAction.focus();
}

export function getPairChoiceDraftPatch(draftPatch, editorState = {}) {
  if (editorState.automaticReset || !draftPatch || typeof draftPatch !== 'object' || Array.isArray(draftPatch)) return {};
  const changedFields = editorState.changedFields instanceof Set
    ? editorState.changedFields
    : Array.isArray(editorState.changedFields) ? new Set(editorState.changedFields) : new Set();
  if (!changedFields.size) return {};
  return Object.fromEntries(Object.entries(draftPatch).filter(([field]) => changedFields.has(field)));
}

function getMeetingDraftPatchForPairChoice() {
  if (!editorContext) return {};
  const draftPatch = editorContext.automaticReset ? {} : readCustomizationPatch(editorContext.changedFields);
  return getPairChoiceDraftPatch(draftPatch, editorContext);
}

function getMergedMeetingPatch(profile, patch) {
  const override = getEditorMeetingOverride(profile);
  if (!override || override.automatic === true) return { ...patch };
  const merged = {};
  for (const [key, value] of Object.entries(override)) {
    if (key !== 'synced' && key !== 'automatic') merged[key] = value;
  }
  return { ...merged, ...patch };
}

function getIndependentDraftProfile() {
  const profile = getEditorProfile();
  if (editorContext.automaticReset) {
    return {
      profile: setMeetingAutomaticOverride(
        profile,
        editorContext.meeting.courseCode,
        editorContext.meeting.section,
        editorContext.resolved.meetingId,
      ),
      patch: {},
    };
  }
  if (!editorContext.changedFields.size) return { profile, patch: {} };
  const patch = getMeetingDraftPatchForPairChoice();
  const merged = getMergedMeetingPatch(profile, patch);
  return {
    profile: setMeetingCustomization(
      profile,
      editorContext.meeting.courseCode,
      editorContext.meeting.section,
      editorContext.resolved.meetingId,
      merged,
    ),
    patch,
  };
}

export function openCustomizationDialog(meeting, trigger = null) {
  if (!currentSchedule || !meeting) return;
  const profile = activeProfile();
  const sectionKey = getSectionKey(meeting.courseCode, meeting.section);
  const resolved = getResolvedMeeting(meeting, currentSchedule, profile);
  const storedColor = profile.courses?.[getCourseKey(meeting.courseCode)]?.color;
  const storedSection = profile.sections?.[sectionKey] || {};
  const pairCount = currentSchedule.meetings.filter((entry) => getSectionKey(entry.courseCode, entry.section) === sectionKey).length;
  const hasPair = pairCount > 1;
  const storedMeeting = storedSection.meetings?.[resolved.meetingId];
  const initialScope = hasPair && !storedMeeting ? 'pair' : 'meeting';
  editorContext = {
    meeting,
    trigger,
    sectionKey,
    resolved,
    hasPair,
    sourceMode: inferSourceMeetingMode(meeting),
    presentedMode: null,
    scope: initialScope,
    initialScope,
    requestedScope: initialScope,
    pairState: null,
    pendingConflict: false,
    pendingScope: null,
    scopeChanged: false,
    conflictChoice: null,
    stagedProfile: null,
    automaticReset: false,
    usingAutomaticEntry: Boolean(storedMeeting?.automatic),
    changedFields: new Set(),
    draftColor: storedColor || resolved.palette.id || resolved.palette.swatch,
    colorChanged: false,
  };
  setSelectedEditorScope(initialScope);
  els.customizationCourseCode.value = resolved.courseCode || '';
  els.customizationSection.value = resolved.section || '';
  els.customizationTitle.value = displayTitle(resolved.title || '');
  els.customizationDay.value = resolved.day || '';
  els.customizationStartTime.value = formatInputTime(resolved.startMinutes);
  els.customizationEndTime.value = formatInputTime(resolved.endMinutes);
  els.customizationRoom.value = resolved.location || '';
  els.customizationProfessor.value = resolved.professor || '';
  const mode = storedMeeting?.automatic ? 'inherit' : storedMeeting?.mode || storedSection.mode || 'inherit';
  els.customizationForm.querySelectorAll('input[name="customization-mode"]').forEach((radio) => {
    radio.checked = radio.value === mode;
  });
  updatePairScopePresentation();
  setCustomizationValidation('');
  els.customizationMoreDetails.open = Boolean(resolved.professor);
  renderEditorPaletteOptions();
  setEditorDraftColor(editorContext.draftColor, false);
  if (typeof els.customizationDialog.showModal === 'function') els.customizationDialog.showModal();
  else els.customizationDialog.hidden = false;
  document.body.classList.add('dialog-open');
  // On touch screens a focused text field opens the keyboard over the dialog,
  // so the dialog keeps its default focus on Cancel there.
  if (!window.matchMedia('(pointer: coarse)').matches) {
    els.customizationCourseCode.focus({ preventScroll: true });
  }
}

function formatInputTime(minutes) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1439) return '';
  const hours24 = Math.floor(minutes / 60);
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes % 60).padStart(2, '0')} ${period}`;
}

function parseInputTime(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  const twelveHour = /^(\d{1,2}):([0-5]\d)\s*(AM|PM)$/.exec(normalized);
  if (twelveHour) {
    const hours = Number(twelveHour[1]);
    const minutes = Number(twelveHour[2]);
    if (hours < 1 || hours > 12) return null;
    const hours24 = hours % 12 + (twelveHour[3] === 'PM' ? 12 : 0);
    return hours24 * 60 + minutes;
  }
  const twentyFourHour = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(normalized);
  if (!twentyFourHour) return null;
  return Number(twentyFourHour[1]) * 60 + Number(twentyFourHour[2]);
}

function setCustomizationValidation(message, focusElement = null) {
  els.customizationValidation.textContent = message;
  els.customizationValidation.hidden = !message;
  if (message && focusElement) focusElement.focus();
}

function setEditorDetailsFromResolved(resolved, mode = 'inherit') {
  els.customizationCourseCode.value = resolved.courseCode || '';
  els.customizationSection.value = resolved.section || '';
  els.customizationTitle.value = displayTitle(resolved.title || '');
  els.customizationDay.value = resolved.day || '';
  els.customizationStartTime.value = formatInputTime(resolved.startMinutes);
  els.customizationEndTime.value = formatInputTime(resolved.endMinutes);
  els.customizationRoom.value = resolved.location || '';
  els.customizationProfessor.value = resolved.professor || '';
  els.customizationForm.querySelectorAll('input[name="customization-mode"]').forEach((radio) => {
    radio.checked = radio.value === mode;
  });
  updateEditorModePresentation();
}

function restoreEditorFromEaf() {
  if (!editorContext) return;
  const resolved = getEafResolvedMeeting(editorContext.meeting, getEditorProfile());
  editorContext.resolved = resolved;
  editorContext.presentedMode = null;
  editorContext.automaticReset = true;
  editorContext.usingAutomaticEntry = true;
  editorContext.changedFields = new Set();
  setEditorDetailsFromResolved(resolved, 'inherit');
}

function cancelSyncConflict() {
  if (!editorContext) return;
  editorContext.pendingConflict = false;
  editorContext.pendingScope = null;
  editorContext.requestedScope = 'meeting';
  setSelectedEditorScope('meeting');
  editorContext.pairState = getPairStateForEditor('meeting', activeProfile());
  closeSyncConflictSheet(false);
  updatePairScopePresentation();
  els.customizationScopeMeeting.focus();
}

function handleSyncConflictChoice(choice) {
  if (!editorContext?.pendingConflict) return;
  if (choice === 'cancel') {
    cancelSyncConflict();
    return;
  }
  try {
    const draftPatch = choice === 'use-current-for-pair' ? getMeetingDraftPatchForPairChoice() : {};
    const next = applySyncConflictChoice(activeProfile(), {
      schedule: currentSchedule,
      selectedMeeting: editorContext.meeting,
      pairState: editorContext.pairState,
      draftPatch,
      changedFields: editorContext.changedFields,
    }, choice);
    validateEffectiveProfile(next);
    editorContext.stagedProfile = next;
    editorContext.conflictChoice = choice;
    editorContext.scope = 'pair';
    editorContext.requestedScope = 'pair';
    editorContext.pendingConflict = false;
    editorContext.pendingScope = null;
    editorContext.automaticReset = false;
    editorContext.usingAutomaticEntry = false;
    editorContext.changedFields.clear();
    if (choice === 'use-pair') {
      editorContext.resolved = getResolvedMeeting(editorContext.meeting, currentSchedule, next);
      editorContext.presentedMode = null;
      const section = next.sections?.[editorContext.sectionKey] || {};
      const override = section.meetings?.[editorContext.resolved.meetingId];
      const mode = override?.automatic ? 'inherit' : override?.mode || section.mode || 'inherit';
      setEditorDetailsFromResolved(editorContext.resolved, mode);
    } else {
      editorContext.resolved = getResolvedMeeting(editorContext.meeting, currentSchedule, next);
    }
    setSelectedEditorScope('pair');
    closeSyncConflictSheet(false);
    updatePairScopePresentation();
    els.customizationScopePair.focus();
  } catch (error) {
    const message = formatCustomizationError(error);
    editorContext.pendingConflict = false;
    editorContext.pendingScope = null;
    editorContext.requestedScope = 'meeting';
    setSelectedEditorScope('meeting');
    closeSyncConflictSheet(false);
    updatePairScopePresentation();
    setCustomizationValidation(message, error.focusElement || null);
    setProfileStatus(message, 'error');
  }
}

function handleEditorScopeChange(scope) {
  if (!editorContext || !editorContext.hasPair) return;
  const previousScope = editorContext.scope;
  if (scope === previousScope) {
    updatePairScopePresentation();
    return;
  }
  editorContext.requestedScope = scope;
  if (scope === 'meeting') {
    if (editorContext.stagedProfile) {
      editorContext.stagedProfile = null;
      editorContext.conflictChoice = null;
      editorContext.pairState = null;
    }
    editorContext.pendingConflict = false;
    editorContext.pendingScope = null;
    setSelectedEditorScope('meeting');
    updatePairScopePresentation();
    els.customizationScopeMeeting.focus();
    return;
  }

  try {
    const draft = getIndependentDraftProfile();
    const pairState = getPairCustomizationState(currentSchedule, draft.profile, editorContext.meeting, 'meeting');
    if (pairState.hasActionableConflict) {
      setSelectedEditorScope('meeting');
      openSyncConflictSheet(pairState);
      return;
    }
    editorContext.scope = 'pair';
    editorContext.pairState = { ...pairState, scope: 'pair' };
    setSelectedEditorScope('pair');
    updatePairScopePresentation();
    els.customizationScopePair.focus();
  } catch (error) {
    const message = formatCustomizationError(error);
    editorContext.requestedScope = previousScope;
    setSelectedEditorScope(previousScope);
    updatePairScopePresentation();
    setCustomizationValidation(message, error.focusElement || null);
    setProfileStatus(message, 'error');
  }
}

function readManualTime() {
  const day = els.customizationDay.value;
  const startMinutes = parseInputTime(els.customizationStartTime.value);
  const endMinutes = parseInputTime(els.customizationEndTime.value);
  const hasAnyValue = Boolean(day || els.customizationStartTime.value || els.customizationEndTime.value);
  if (!hasAnyValue) return null;
  if (!day) {
    const error = new Error('Choose a day for the manual time slot.');
    error.focusElement = els.customizationDay;
    throw error;
  }
  if (startMinutes === null) {
    const error = new Error('Enter a valid start time for the manual time slot.');
    error.focusElement = els.customizationStartTime;
    throw error;
  }
  if (endMinutes === null) {
    const error = new Error('Enter a valid end time for the manual time slot.');
    error.focusElement = els.customizationEndTime;
    throw error;
  }
  if (endMinutes <= startMinutes) {
    const error = new Error('The end time must be after the start time.');
    error.focusElement = els.customizationEndTime;
    throw error;
  }
  return { day, startMinutes, endMinutes };
}

function readCustomizationPatch(changedFields = null) {
  const include = (field) => !changedFields || changedFields.has(field);
  const selectedMode = getSelectedEditorMode();
  const effectiveMode = selectedMode === 'inherit' ? editorContext?.sourceMode || 'async' : selectedMode;
  const mode = include('mode') ? selectedMode : null;
  const time = include('time') ? readManualTime() : null;
  if (time && editorContext?.sourceMode === 'async' && selectedMode === 'inherit') {
    const error = new Error('Choose F2F or Online when adding a time to an async class.');
    error.focusElement = els.customizationForm.querySelector('input[name="customization-mode"][value="f2f"]');
    throw error;
  }
  if (editorContext?.sourceMode === 'async' && selectedMode !== 'inherit' && !time) {
    const existingManualTime = !include('time') && editorContext.resolved?.scheduled;
    if (!existingManualTime) {
      const error = new Error('Add a day, start time, and end time for F2F or Online, or choose Automatic to keep this class async.');
      error.focusElement = els.customizationDay;
      throw error;
    }
  }
  const roomValue = els.customizationRoom.value.trim();
  if (effectiveMode === 'f2f' && /^online$/i.test(roomValue)) {
    const error = new Error('F2F classes cannot use Online as a room. Leave Room blank or enter a physical room, or choose Online delivery.');
    error.focusElement = els.customizationRoom;
    throw error;
  }
  if (effectiveMode === 'online' && isPhysicalRoomValue(roomValue)) {
    const error = new Error('Online classes use a platform or link, not a physical room. Leave it blank to show Online or enter the platform.');
    error.focusElement = els.customizationRoom;
    throw error;
  }
  const patch = {};
  if (include('courseCode')) patch.courseCode = els.customizationCourseCode.value;
  if (include('section')) patch.section = els.customizationSection.value;
  if (include('title')) patch.title = els.customizationTitle.value;
  if (include('time')) patch.time = time;
  if (include('room')) patch.room = els.customizationRoom.value;
  if (include('professor')) patch.professor = els.customizationProfessor.value;
  if (include('mode')) patch.mode = mode === 'inherit' ? null : mode;
  return patch;
}

function validateEffectiveProfile(profile) {
  if (!currentSchedule) return;
  const effectiveMeetings = resolveScheduleEntries(currentSchedule, profile)
    .filter((entry) => entry.resolved.scheduled)
    .map((entry) => entry.effective);
  validateNoOverlaps(effectiveMeetings);
}

function saveCustomizationDraft(event) {
  event.preventDefault();
  if (!editorContext) return;
  const hex = normalizeHexColor(els.customizationHex.value);
  if (!hex) {
    els.customizationHex.classList.add('invalid');
    const message = 'Enter a valid 3- or 6-digit hex color, such as #3B82F6.';
    setCustomizationValidation(message, els.customizationHex);
    setProfileStatus(message, 'error');
    return;
  }
  if (hex && editorContext.draftColor?.startsWith('#')) editorContext.draftColor = hex;
  try {
    const scope = getSelectedEditorScope();
    const syncPair = Boolean(editorContext.hasPair && scope === 'pair');
    const shouldRejoinPair = syncPair
      && editorContext.initialScope === 'meeting'
      && !editorContext.stagedProfile
      && !editorContext.conflictChoice
      && !editorContext.automaticReset;
    const hasPersistableChange = editorContext.changedFields.size > 0
      || editorContext.colorChanged
      || editorContext.automaticReset
      || Boolean(editorContext.stagedProfile)
      || Boolean(editorContext.conflictChoice)
      || shouldRejoinPair;
    if (!hasPersistableChange) {
      closeCustomizationDialog();
      return;
    }
    let next = editorContext.stagedProfile || activeProfile();
    if (editorContext.colorChanged) next = setCourseColor(next, editorContext.meeting.courseCode, editorContext.draftColor);
    let statusMessage = syncPair ? 'Paired meeting changes saved.' : "This meeting's changes saved.";
    if (editorContext.automaticReset) {
      if (syncPair || !editorContext.hasPair) {
        if (syncPair) {
          next = resetMeetingCustomization(
            next,
            editorContext.meeting.courseCode,
            editorContext.meeting.section,
            editorContext.resolved.meetingId,
          );
          next = resetSectionDefaults(next, editorContext.meeting.courseCode, editorContext.meeting.section);
        } else {
          next = resetSectionCustomization(next, editorContext.meeting.courseCode, editorContext.meeting.section);
        }
      } else {
        next = setMeetingAutomaticOverride(
          next,
          editorContext.meeting.courseCode,
          editorContext.meeting.section,
          editorContext.resolved.meetingId,
        );
      }
      statusMessage = syncPair ? 'Paired class details restored from the EAF.' : 'Class details restored from the EAF.';
    } else {
      if (syncPair) {
        const patch = readCustomizationPatch(editorContext.changedFields);
        if (Object.keys(patch).length) {
          next = setSectionCustomization(next, editorContext.meeting.courseCode, editorContext.meeting.section, patch);
          next = resetMeetingCustomization(next, editorContext.meeting.courseCode, editorContext.meeting.section, editorContext.resolved.meetingId);
        } else if (shouldRejoinPair) {
          next = resetMeetingCustomization(next, editorContext.meeting.courseCode, editorContext.meeting.section, editorContext.resolved.meetingId);
        }
      } else if (editorContext.changedFields.size) {
        const patch = readCustomizationPatch(editorContext.changedFields);
        const mergedPatch = getMergedMeetingPatch(next, patch);
        next = setMeetingCustomization(
          next,
          editorContext.meeting.courseCode,
          editorContext.meeting.section,
          editorContext.resolved.meetingId,
          mergedPatch,
        );
      }
    }
    if (editorContext.conflictChoice === 'use-pair' && !editorContext.changedFields.size && !editorContext.colorChanged) {
      statusMessage = 'This meeting now follows the pair settings.';
    }
    validateEffectiveProfile(next);
    persistStore({
      ...profileStore,
      profiles: profileStore.profiles.map((entry) => entry.id === profileStore.activeProfileId ? { ...entry, profile: next } : entry),
    }, statusMessage);
    closeCustomizationDialog();
  } catch (error) {
    const message = formatCustomizationError(error);
    setCustomizationValidation(message, error.focusElement || null);
    setProfileStatus(message, 'error');
  }
}

function resetEditorSection() {
  if (!editorContext) return;
  try {
    const syncPair = Boolean(editorContext.hasPair && getSelectedEditorScope() === 'pair');
    let baseProfile = editorContext.stagedProfile || activeProfile();
    let profile;
    if (syncPair) {
      profile = resetMeetingCustomization(baseProfile, editorContext.meeting.courseCode, editorContext.meeting.section, editorContext.resolved.meetingId);
      profile = resetSectionDefaults(profile, editorContext.meeting.courseCode, editorContext.meeting.section);
    } else if (!editorContext.hasPair) {
      profile = resetSectionCustomization(baseProfile, editorContext.meeting.courseCode, editorContext.meeting.section);
    } else {
      profile = resetMeetingCustomization(baseProfile, editorContext.meeting.courseCode, editorContext.meeting.section, editorContext.resolved.meetingId);
    }
    validateEffectiveProfile(profile);
    persistStore({
      ...profileStore,
      profiles: profileStore.profiles.map((entry) => entry.id === profileStore.activeProfileId ? { ...entry, profile } : entry),
    }, syncPair ? 'Shared pair details reset.' : editorContext.hasPair ? 'This class is synced with its pair again.' : 'Class details reset.');
    closeCustomizationDialog();
  } catch (error) {
    const message = formatCustomizationError(error);
    setCustomizationValidation(message);
    setProfileStatus(message, 'error');
  }
}

const TIME_FIELD_IDS = new Set(['customization-day', 'customization-start-time', 'customization-end-time']);

// An async class has no EAF time, so a time entered under Automatic cannot be
// saved. Picking F2F for the user removes the dead end; Online stays one tap away.
function switchAsyncTimeToF2f(event) {
  if (!editorContext || editorContext.sourceMode !== 'async') return;
  if (!TIME_FIELD_IDS.has(event.target.id) || !event.target.value) return;
  if (getSelectedEditorMode() !== 'inherit') return;
  els.customizationForm.querySelector('input[name="customization-mode"][value="f2f"]').checked = true;
  editorContext.changedFields.add('mode');
  updateEditorModePresentation();
  els.customizationModeHelp.textContent = 'Changed to F2F because this class now has a time. Choose Online if it meets online.';
}

function initCustomizationDialog() {
  els.customizationForm.addEventListener('submit', saveCustomizationDraft);
  const detailFieldNames = new Map([
    ['customization-course-code', 'courseCode'],
    ['customization-section', 'section'],
    ['customization-title', 'title'],
    ['customization-day', 'time'],
    ['customization-start-time', 'time'],
    ['customization-end-time', 'time'],
    ['customization-room', 'room'],
    ['customization-professor', 'professor'],
  ]);
  const markSyncEditDirty = (event) => {
    if (!editorContext) return;
    if (event.target.name === 'customization-scope') return;
    const isModeEvent = event.target.name === 'customization-mode';
    const selectsAutomatic = isModeEvent && event.target.value === 'inherit';
    if (editorContext.automaticReset && (!isModeEvent || !selectsAutomatic)) {
      editorContext.automaticReset = false;
      editorContext.changedFields.clear();
    }
    const fieldName = isModeEvent
      ? 'mode'
      : detailFieldNames.get(event.target.id);
    if (fieldName) editorContext.changedFields.add(fieldName);
  };
  els.customizationForm.addEventListener('input', markSyncEditDirty);
  els.customizationForm.addEventListener('input', switchAsyncTimeToF2f);
  els.customizationForm.addEventListener('change', (event) => {
    markSyncEditDirty(event);
    if (event.target.name === 'customization-mode') {
      if (event.target.value === 'inherit') restoreEditorFromEaf();
      updateEditorModePresentation();
    }
  });
  els.cancelCustomizationBtn.addEventListener('click', closeCustomizationDialog);
  els.resetSectionBtn.addEventListener('click', resetEditorSection);
  els.customizationScopeMeeting.addEventListener('change', () => handleEditorScopeChange('meeting'));
  els.customizationScopePair.addEventListener('change', () => handleEditorScopeChange('pair'));
  els.customizationColor.addEventListener('input', () => setEditorDraftColor(els.customizationColor.value.toLowerCase()));
  els.customizationHex.addEventListener('input', () => {
    const value = normalizeHexColor(els.customizationHex.value);
    if (value) setEditorDraftColor(value);
    else els.customizationHex.classList.add('invalid');
  });
  els.customizationDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeCustomizationDialog();
  });
  els.customizationConflictForm.addEventListener('submit', (event) => event.preventDefault());
  els.customizationConflictForm.addEventListener('click', (event) => {
    const action = event.target.closest?.('[data-sync-choice]');
    if (action) handleSyncConflictChoice(action.dataset.syncChoice);
  });
  els.customizationConflictDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    cancelSyncConflict();
  });
}

export function initApp() {
  if (appInitialized) return;
  appInitialized = true;
  initSiteChrome();
  requireElements();
  profileStore = loadProfileStore();
  const startupSave = saveProfileStore(profileStore);
  setStorageWarning(!startupSave.ok);
  renderProfileControls();
  initCourseLegendToggle();
  initCustomizationDialog();
  initCalendarExport();
  initViewSwitch();
  initClassStyle();
  initToast();
  initInAppNote();
  updateOpenLastButton();
  window.setInterval(() => markToday(), 60_000);

  els.form.addEventListener('submit', (event) => event.preventDefault());
  els.fileInput.addEventListener('change', () => { if (els.fileInput.files?.[0]) handleFile(els.fileInput.files[0]); });
  els.browseBtn.addEventListener('click', () => { if (!importInProgress) els.fileInput.click(); });
  els.dropZone.addEventListener('dragover', (event) => {
    if (importInProgress) return;
    event.preventDefault();
    els.dropZone.classList.add('drop-active');
  });
  els.dropZone.addEventListener('dragleave', () => els.dropZone.classList.remove('drop-active'));
  els.dropZone.addEventListener('drop', (event) => {
    event.preventDefault();
    els.dropZone.classList.remove('drop-active');
    if (!importInProgress && event.dataTransfer?.files?.[0]) handleFile(event.dataTransfer.files[0]);
  });
  els.dropZone.addEventListener('click', () => { if (!importInProgress) els.fileInput.click(); });
  els.dropZone.addEventListener('keydown', (event) => {
    if (!importInProgress && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      els.fileInput.click();
    }
  });
  els.replaceBtn.addEventListener('click', () => { if (!importInProgress) els.fileInput.click(); });
  els.clearBtn.addEventListener('click', clearScheduleWithUndo);
  els.openLastBtn.addEventListener('click', openLastTimetable);
  els.randomizeColorsBtn.addEventListener('click', handleRandomizeColors);
  els.showCourseTitles.addEventListener('change', () => {
    showCourseTitles = els.showCourseTitles.checked;
    if (currentSchedule) renderSchedule(currentSchedule);
  });
  els.pngThemeSelect.addEventListener('change', () => {
    if (currentSchedule) renderSchedule(currentSchedule);
  });
  initSheet(els.configurationPanel);
  els.customizeProfileToggle.addEventListener('click', () => setCustomizationOpen(true));
  els.hideCustomizationBtn.addEventListener('click', () => setCustomizationOpen(false));
  initMenu(els.moreMenuTrigger, els.moreMenu);
  initMenu(els.profileSelectTrigger, els.profileSelectOptions);
  initMenu(els.resetMenuTrigger, els.resetMenu);
  els.downloadPngBtn.addEventListener('click', saveScheduleImage);
  els.profileSelect.addEventListener('change', () => handleProfileSelection(els.profileSelect.value));
  els.newProfileBtn.addEventListener('click', handleNewProfile);
  els.quickImportCustomizationBtn.addEventListener('click', () => els.customizationFile.click());
  els.importCustomizationBtn.addEventListener('click', () => els.customizationFile.click());
  els.customizationFile.addEventListener('change', () => handleCustomizationFile(els.customizationFile.files?.[0]));
  els.downloadCustomizationBtn.addEventListener('click', downloadCustomization);
  els.renameProfileBtn.addEventListener('click', handleProfileRename);
  els.deleteProfileBtn.addEventListener('click', handleProfileDelete);
  els.resetColorsBtn.addEventListener('click', () => handleProfileReset('colors'));
  els.resetDetailsBtn.addEventListener('click', () => handleProfileReset('details'));
  els.resetEverythingBtn.addEventListener('click', () => handleProfileReset('all'));
  els.pngThemeSwitch.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-theme-value]');
    if (!button) return;
    for (const option of els.pngThemeSwitch.querySelectorAll('button[data-theme-value]')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
    els.pngThemeSelect.value = button.dataset.themeValue;
    els.pngThemeSelect.dispatchEvent(new Event('change'));
  });

  window.addEventListener('animosort:theme-change', () => { if (currentSchedule) renderSchedule(currentSchedule); });
  resetScheduleView();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initApp, { once: true });
  else initApp();
}
