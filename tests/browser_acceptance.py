import base64
import json
import os
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from playwright.sync_api import Browser, Page, sync_playwright


BASE_URL = os.environ.get("ANIMOSORT_BASE_URL", "http://127.0.0.1:4173")
ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "fixtures" / "comprehensive-eaf" / "comprehensive-eaf.pdf"
SAMPLE = ROOT / "tests" / "fixtures" / "sample-8-courses.json"
PROFILE_STORAGE_KEY = "animosort_customization_profiles_v1"


def label_for_minutes(minutes: int) -> str:
    hours24, minute = divmod(minutes, 60)
    period = "PM" if hours24 >= 12 else "AM"
    hours12 = hours24 % 12 or 12
    return f"{hours12}:{minute:02d} {period}"


def meeting(
    meeting_id: str,
    course_code: str,
    section: str,
    title: str,
    day: str | None,
    start: int | None,
    end: int | None,
    location: str | None,
    modality: str,
    scheduled: bool = True,
) -> dict[str, object]:
    return {
        "id": meeting_id,
        "courseCode": course_code,
        "title": title,
        "section": section,
        "credits": 3,
        "day": day if scheduled else None,
        "startMinutes": start if scheduled else None,
        "endMinutes": end if scheduled else None,
        "startLabel": label_for_minutes(start) if scheduled and start is not None else None,
        "endLabel": label_for_minutes(end) if scheduled and end is not None else None,
        "location": location if scheduled else None,
        "expandedLocation": location if scheduled else None,
        "modality": modality,
        "scheduled": scheduled,
    }


def schedule(*meetings: dict[str, object]) -> dict[str, object]:
    return {"session": "AY 2026-2027 Term 1", "meetings": list(meetings)}


def load_schedule(page: Page, source: dict[str, object]) -> None:
    page.evaluate(
        """async (value) => {
            const app = await import('./assets/js/app.js?v=0.5.0');
            app.replaceSchedule(value);
        }""",
        source,
    )
    page.locator("#schedule-panel").wait_for(state="visible")


@contextmanager
def app_page(
    browser: Browser,
    source: dict[str, object] | None = None,
    width: int = 390,
    **context_options: object,
) -> Iterator[Page]:
    context = browser.new_context(
        viewport={"width": width, "height": 844},
        reduced_motion="reduce",
        accept_downloads=True,
        **context_options,
    )
    page = context.new_page()
    page_errors: list[str] = []
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    page.goto(f"{BASE_URL}/index.html", wait_until="networkidle")
    if source is not None:
        load_schedule(page, source)
    try:
        yield page
        assert not page_errors, page_errors
    finally:
        context.close()


def open_meeting(page: Page, meeting_id: str) -> None:
    block = page.locator(f'[data-meeting-id="{meeting_id}"]')
    if block.count():
        block.click()
    else:
        code, section, _ = meeting_id.split("::")
        item = page.locator(".manual-details-item").filter(has_text=f"{code} {section}")
        assert item.count() == 1, f"Could not find {meeting_id} in the manual-details list"
        item.get_by_role("button", name="Edit details").click()
    page.locator("#customization-dialog").wait_for(state="visible")


def mode(page: Page, value: str) -> None:
    labels = {"inherit": "Automatic", "f2f": "F2F", "online": "Online"}
    page.locator("label.customization-mode-option").filter(has_text=labels[value]).click()


def scope(page: Page, value: str) -> None:
    labels = {"meeting": "This meeting", "pair": "Paired meetings"}
    page.locator("label.customization-scope-option").filter(has_text=labels[value]).click()


def save(page: Page) -> None:
    page.locator("#save-customization-btn").click()
    validation = page.locator("#customization-validation")
    if validation.is_visible():
        raise AssertionError(validation.inner_text())
    page.locator("#customization-dialog").wait_for(state="hidden")


def profile(page: Page) -> dict[str, object]:
    value = page.evaluate(
        "key => JSON.parse(localStorage.getItem(key) || 'null')",
        PROFILE_STORAGE_KEY,
    )
    assert isinstance(value, dict), "Expected a persisted customization profile"
    active_id = value["activeProfileId"]
    active = next(item for item in value["profiles"] if item["id"] == active_id)
    return active["profile"]


def section_profile(page: Page, key: str) -> dict[str, object]:
    result = profile(page)["sections"].get(key, {})
    assert isinstance(result, dict)
    return result


def card_details(page: Page, meeting_id: str) -> str:
    # Blocks show as much text as fits, so the full details are read from the label.
    label = page.locator(f'[data-meeting-id="{meeting_id}"]').get_attribute("aria-label")
    assert label is not None, f"Missing aria-label on {meeting_id}"
    return label


def assert_grid_fits(page: Page) -> None:
    # The grid never scrolls inside itself; a tall week scrolls the page instead.
    sizes = page.locator("#schedule-scroll").evaluate(
        "el => ({scroll: el.scrollHeight, client: el.clientHeight})"
    )
    assert sizes["scroll"] <= sizes["client"] + 1, sizes


def assert_no_horizontal_overflow(page: Page) -> None:
    assert page.evaluate(
        "() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"
    )


def test_fixture_import_and_async_override(browser: Browser) -> None:
    with app_page(browser, width=390) as page:
        page.locator("#eaf-file").set_input_files(str(FIXTURE))
        page.locator("#manual-details-panel").wait_for(state="visible", timeout=60_000)
        manual_text = page.locator("#manual-details-list").inner_text()
        assert "NSTP101 N101" in manual_text
        assert "Async · no fixed time" in manual_text
        assert page.locator("#schedule-canvas .meeting-block").count() == 40
        for meeting_id, building_name in (
            ("LAGMM1::MM1::0", "St. Mutien Marie Hall"),
            ("LAGBOX1::MB1::0", "St. Mutien Marie Hall"),
            ("LAGMRR1::MR1::0", "Milagros R. del Rosario Building"),
            ("LAGUH1::UH1::0", "University Hall"),
            ("LAGEKR1::EK1::0", "Enrique K. Razon Jr. Hall"),
            ("LAGRL1::RL1::0", "Richard L. Lee Engineering Technology Block"),
            ("LAGLC1::LC1::0", "Integrated School Learning Centers"),
            ("LAGLC2::LC2::0", "Integrated School Learning Centers"),
        ):
            assert building_name in card_details(page, meeting_id)

        open_meeting(page, "NSTP101::N101::0")
        assert page.locator("input[name='customization-mode'][value='inherit']").is_checked()
        assert page.locator("#customization-start-time").input_value() == ""
        assert page.locator("#customization-end-time").input_value() == ""
        assert page.locator("#customization-room").is_disabled()

        page.locator("#customization-course-code").fill("NSTP")
        page.locator("#customization-title").fill("Community Engagement")
        page.locator("#customization-day").select_option("MON")
        page.locator("#customization-start-time").fill("10:30 PM")
        page.locator("#customization-end-time").fill("11:00 PM")
        mode(page, "online")
        page.locator("#customization-room").fill("Zoom")
        save(page)

        assert page.locator("#manual-details-panel").is_hidden()
        assert page.locator("#schedule-canvas .meeting-block").count() == 41
        card_text = card_details(page, "NSTP101::N101::0")
        assert "NSTP" in card_text
        assert "Community Engagement" in card_text
        assert "Mode: Online · Zoom" in card_text
        assert "10:30 PM - 11:00 PM" in card_text
        stored = section_profile(page, "NSTP101::N101")
        stored_text = json.dumps(stored)
        assert '"courseCode": "NSTP"' in stored_text
        assert '"title": "Community Engagement"' in stored_text


PAIR_VARIATION = schedule(
    meeting("VAR01::S01::0", "VAR01", "S01", "VARIED PAIR", "MON", 480, 570, "A101", "room"),
    meeting("VAR01::S01::1", "VAR01", "S01", "VARIED PAIR", "THU", 600, 690, "B202", "room"),
)


def test_pair_scope_keeps_eaf_variations(browser: Browser) -> None:
    with app_page(browser, PAIR_VARIATION) as page:
        open_meeting(page, "VAR01::S01::0")
        assert page.locator("#customization-scope-pair").is_checked()
        assert page.locator("#customization-sync-conflict").is_hidden()
        assert "Automatic keeps each meeting's EAF schedule." in page.locator("#customization-pair-status").inner_text()

        page.locator("#customization-title").fill("Shared title")
        save(page)
        first = card_details(page, "VAR01::S01::0")
        second = card_details(page, "VAR01::S01::1")
        assert "Shared title" in first
        assert "Shared title" in second
        assert "8:00 AM - 9:30 AM" in first
        assert "10:00 AM - 11:30 AM" in second
        stored = section_profile(page, "VAR01::S01")
        assert stored["title"] == "Shared title"
        assert "time" not in stored
        assert "room" not in stored


CONFLICT_PAIR = schedule(
    meeting("CONFLICT::S01::0", "CONFLICT", "S01", "CONFLICT CLASS", "MON", 480, 570, "G101", "room"),
    meeting("CONFLICT::S01::1", "CONFLICT", "S01", "CONFLICT CLASS", "THU", 480, 570, "G101", "room"),
)


def set_independent_online_override(page: Page) -> None:
    scope(page, "meeting")
    mode(page, "online")
    page.locator("#customization-room").fill("Zoom")
    save(page)


def test_conflict_cancel_and_winner_choices(browser: Browser) -> None:
    with app_page(browser, CONFLICT_PAIR) as page:
        open_meeting(page, "CONFLICT::S01::0")
        set_independent_online_override(page)
        before_cancel = profile(page)

        open_meeting(page, "CONFLICT::S01::0")
        scope(page, "pair")
        page.locator("#customization-sync-conflict").wait_for(state="visible")
        diff_text = page.locator("#customization-sync-diff").inner_text()
        assert "Delivery" in diff_text
        assert "Room" in diff_text
        assert "Zoom" in diff_text
        assert "G101" in diff_text
        page.locator('[data-sync-choice="cancel"]').click()
        page.locator("#customization-sync-conflict").wait_for(state="hidden")
        assert page.locator("#customization-scope-meeting").is_checked()
        assert page.evaluate("() => document.activeElement.id") == "customization-scope-meeting"
        assert profile(page) == before_cancel

        scope(page, "pair")
        page.locator("#customization-sync-conflict").wait_for(state="visible")
        page.locator('[data-sync-choice="use-pair"]').click()
        assert page.locator("#customization-sync-conflict").is_hidden()
        assert page.locator("#customization-scope-pair").is_checked()
        assert page.locator("#customization-room").input_value() == "G101"
        save(page)
        assert "CONFLICT::S01::0" not in section_profile(page, "CONFLICT::S01").get("meetings", {})

        open_meeting(page, "CONFLICT::S01::0")
        set_independent_online_override(page)
        open_meeting(page, "CONFLICT::S01::0")
        scope(page, "pair")
        page.locator("#customization-sync-conflict").wait_for(state="visible")
        page.locator('[data-sync-choice="use-current-for-pair"]').click()
        assert page.locator("#customization-scope-pair").is_checked()
        assert page.locator("#customization-room").input_value() == "Zoom"
        save(page)
        assert "Mode: Online · Zoom" in card_details(page, "CONFLICT::S01::0")
        assert "Mode: Online · Zoom" in card_details(page, "CONFLICT::S01::1")
        stored = section_profile(page, "CONFLICT::S01")
        assert stored["mode"] == "online"
        assert stored["room"] == "Zoom"
        assert "meetings" not in stored


ONLINE_PAIR = schedule(
    meeting("ONLINE::S01::0", "ONLINE", "S01", "ONLINE CLASS", "MON", 480, 570, "Canvas", "online"),
    meeting("ONLINE::S01::1", "ONLINE", "S01", "ONLINE CLASS", "THU", 480, 570, "Online", "online"),
)


def test_mode_boundaries_and_automatic_restore(browser: Browser) -> None:
    with app_page(browser, ONLINE_PAIR) as page:
        open_meeting(page, "ONLINE::S01::0")
        mode(page, "f2f")
        assert page.locator("#customization-room-label").inner_text() == "Room"
        assert page.locator("#customization-room").input_value() == ""
        page.locator("#customization-room").fill("")
        save(page)
        f2f_card_text = card_details(page, "ONLINE::S01::0")
        assert "Room: Room not specified · F2F" in f2f_card_text, f2f_card_text

        open_meeting(page, "ONLINE::S01::0")
        mode(page, "inherit")
        assert page.locator("#customization-room-label").inner_text() == "Platform or link"
        assert page.locator("#customization-room").input_value() == "Canvas"
        assert "full http:// or https:// URL" in page.locator("#customization-room-help").inner_text()
        save(page)
        assert "Mode: Online · Canvas" in card_details(page, "ONLINE::S01::0")
        assert "Room: Room not specified" not in card_details(page, "ONLINE::S01::0")


CALENDAR_SOURCE = schedule(
    meeting("CAL01::S01::0", "CAL01", "S01", "CALENDAR CLASS", "MON", 480, 570, "G404B", "room"),
    meeting("CAL01::S01::1", "CAL01", "S01", "CALENDAR CLASS", "THU", 480, 570, "G404B", "room"),
    meeting("ASYNC::S01::0", "ASYNC", "S01", "ASYNC CLASS", None, None, None, None, "async", False),
)


def test_calendar_and_png_downloads(browser: Browser) -> None:
    with app_page(browser, CALENDAR_SOURCE) as page:
        open_meeting(page, "CAL01::S01::0")
        scope(page, "meeting")
        mode(page, "online")
        page.locator("#customization-room").fill("https://zoom.us/j/123456789?pwd=demo")
        page.locator("#customization-day").select_option("FRI")
        page.locator("#customization-start-time").fill("1:00 PM")
        page.locator("#customization-end-time").fill("2:30 PM")
        save(page)
        card_text = card_details(page, "CAL01::S01::0")
        assert "Mode: Online · https://zoom.us/j/123456789?pwd=demo" in card_text
        assert "1:00 PM - 2:30 PM" in card_text
        calendar_serialization = page.evaluate(
            """async ({source, storedProfile}) => {
                try {
                    const calendar = await import('./assets/js/calendar.js');
                    const result = calendar.formatIcsCalendar(
                        source,
                        storedProfile,
                        {startDate: '2026-08-28', endDate: '2026-08-28'},
                    );
                    return {ok: true, exportedCount: result.exportedCount, length: result.icsText.length};
                } catch (error) {
                    return {ok: false, name: error.name, code: error.code, message: error.message};
                }
            }""",
            {"source": CALENDAR_SOURCE, "storedProfile": profile(page)},
        )
        assert calendar_serialization["ok"], calendar_serialization

        page.locator("#calendar-export-toggle").click()
        page.locator("#calendar-export-controls").wait_for(state="visible")
        for field in ("#calendar-start-date", "#calendar-end-date"):
            assert page.locator(field).get_attribute("min") == "2026-06-01"
            assert page.locator(field).get_attribute("max") == "2027-08-31"
        assert "Jun 1, 2026 to Aug 31, 2027" in page.locator("#calendar-date-help").inner_text()
        page.locator("#calendar-start-date").fill("2026-09-07")
        page.locator("#calendar-end-date").fill("2026-09-01")
        assert page.locator("#calendar-date-error").is_visible()
        assert page.locator("#download-calendar-btn").is_disabled()
        assert page.locator("#calendar-range-summary").is_hidden()
        page.locator("#calendar-start-date").fill("2026-08-28")
        page.locator("#calendar-end-date").fill("2026-08-28")
        assert page.locator("#download-calendar-btn").is_enabled()
        assert page.locator("#calendar-date-error").is_hidden()
        assert page.locator("#calendar-range-summary").inner_text() == "Weekly from Fri, Aug 28 to Fri, Aug 28"
        page.locator("#calendar-start-date").fill("2026-09-06")
        page.locator("#calendar-end-date").fill("2026-09-06")
        assert "No classes fall between these dates." in page.locator("#calendar-date-error").inner_text()
        assert page.locator("#download-calendar-btn").is_disabled()
        assert page.locator("#calendar-range-summary").is_hidden()
        page.locator("#calendar-end-date").fill("2026-09-30")
        assert page.locator("#download-calendar-btn").is_enabled()
        page.locator("#download-calendar-btn").click()
        page.locator("#calendar-export-dialog").wait_for(state="visible")
        page.evaluate(
            """() => {
                document.getElementById('calendar-start-date').value = '2026-09-06';
                document.getElementById('calendar-end-date').value = '2026-09-06';
            }"""
        )
        page.locator("#confirm-calendar-export-btn").click()
        page.locator("#calendar-export-dialog").wait_for(state="hidden")
        assert page.locator("#calendar-export-controls").is_visible()
        assert "No classes fall between these dates." in page.locator("#calendar-date-error").inner_text()
        assert page.locator("#calendar-date-error").is_visible()
        page.locator("#calendar-start-date").fill("2026-08-28")
        page.locator("#calendar-end-date").fill("2026-08-28")
        page.locator("#download-calendar-btn").click()
        page.locator("#calendar-export-dialog").wait_for(state="visible")
        with page.expect_download(timeout=60_000) as calendar_download:
            page.locator("#confirm-calendar-export-btn").click()
        ics = Path(calendar_download.value.path()).read_text(encoding="utf-8").replace("\r\n ", "").replace("\n ", "")
        assert "SUMMARY:CAL01 S01 - CALENDAR CLASS" in ics
        assert "DTSTART;TZID=Asia/Manila:20260828T130000" in ics
        assert "DTEND;TZID=Asia/Manila:20260828T143000" in ics
        assert "LOCATION:Online" in ics
        assert "URL:https://zoom.us/j/123456789?pwd=demo" in ics
        assert "DESCRIPTION:Mode: Online\\nJoin link: https://zoom.us/j/123456789?pwd=demo\\nDay: Friday\\nTime: 1:00 PM - 2:30 PM" in ics
        assert "SUMMARY:ASYNC" not in ics
        toast = page.locator("#toast")
        toast.wait_for(state="visible")
        page.locator("#toast-status").filter(has_text="Calendar file saved").wait_for(state="attached")
        assert page.locator("#toast-alert").inner_text() == ""
        toast_text = page.locator("#toast-message").inner_text()
        assert toast_text.startswith("Calendar file saved with 1 weekly class."), toast_text
        assert "1 class has no time, so it was left out." in toast_text
        assert "1 class falls outside your dates and was left out." in toast_text

        with page.expect_download(timeout=60_000) as png_download:
            page.locator("#download-png-btn").click()
        assert png_download.value.suggested_filename == "animo-sort-schedule.png"
        assert Path(png_download.value.path()).read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
        page.locator("#toast-message").filter(has_text="Image saved to Downloads.").wait_for()
        assert page.locator("#download-png-btn").get_attribute("aria-disabled") is None


def test_last_timetable_and_undo_clear(browser: Browser) -> None:
    with app_page(browser, width=1280) as page:
        assert page.locator("#open-last-btn").is_hidden()
        page.locator("#eaf-file").set_input_files(str(FIXTURE))
        page.locator("#schedule-panel").wait_for(state="visible", timeout=60_000)
        page.reload(wait_until="networkidle")
        open_last = page.locator("#open-last-btn")
        open_last.wait_for(state="visible")
        assert open_last.inner_text() == "Open my last timetable (AY 2026-2027 Term 1)"
        open_last.click()
        page.locator("#schedule-panel").wait_for(state="visible")
        assert page.locator("#schedule-canvas .meeting-block").count() == 40

        page.locator("#more-menu-trigger").click()
        page.locator("#clear-btn").click()
        page.locator("#schedule-panel").wait_for(state="hidden")
        assert page.locator("#open-last-btn").is_hidden()
        assert page.evaluate("() => localStorage.getItem('animosort_last_timetable_v1')") is None
        page.locator("#toast-message").filter(has_text="Timetable cleared.").wait_for()
        page.locator("#toast-action").filter(has_text="Undo").click()
        page.locator("#schedule-panel").wait_for(state="visible")
        assert page.locator("#schedule-canvas .meeting-block").count() == 40
        assert page.locator("#toast").is_hidden()
        assert page.evaluate("() => localStorage.getItem('animosort_last_timetable_v1')") is not None


def test_reset_colors_undo(browser: Browser) -> None:
    with app_page(browser, width=1280) as page:
        store = {
            "format": "animosort-profile-store",
            "version": 1,
            "activeProfileId": "default",
            "profiles": [{
                "id": "default",
                "builtIn": True,
                "profile": {
                    "format": "animosort-customization",
                    "version": 1,
                    "name": "Default",
                    "defaults": {"color": "generated", "mode": "infer"},
                    "courses": {"VAR01": {"color": "lavender"}},
                    "sections": {},
                },
            }],
        }
        page.evaluate("([key, value]) => localStorage.setItem(key, value)", [PROFILE_STORAGE_KEY, json.dumps(store)])
        page.reload(wait_until="networkidle")
        load_schedule(page, PAIR_VARIATION)
        colored = profile(page)["courses"]
        assert colored
        page.locator("#more-menu-trigger").click()
        page.locator("#customize-profile-toggle").click()
        page.locator("#configuration-panel").wait_for(state="visible")
        page.locator("#reset-menu-trigger").click()
        page.locator("#reset-colors-btn").click()
        page.locator("#configuration-panel").wait_for(state="hidden")
        assert not profile(page).get("courses")
        page.locator("#toast-action").filter(has_text="Undo").click()
        assert profile(page)["courses"] == colored


def test_async_time_switches_to_f2f(browser: Browser) -> None:
    with app_page(browser, CALENDAR_SOURCE, has_touch=True, is_mobile=True) as page:
        open_meeting(page, "ASYNC::S01::0")
        assert page.evaluate("() => matchMedia('(pointer: coarse)').matches")
        assert page.evaluate("() => document.activeElement.tagName") != "INPUT"
        assert page.locator("input[name='customization-mode'][value='inherit']").is_checked()
        page.locator("#customization-day").select_option("WED")
        assert page.locator("input[name='customization-mode'][value='f2f']").is_checked()
        assert "Changed to F2F" in page.locator("#customization-mode-help").inner_text()
        page.locator("#customization-start-time").fill("1:00 PM")
        page.locator("#customization-end-time").fill("2:30 PM")
        save(page)
        assert "1:00 PM - 2:30 PM" in card_details(page, "ASYNC::S01::0")


def test_wrong_file_errors(browser: Browser) -> None:
    with app_page(browser) as page:
        assert not page.locator("#import-hint").evaluate("element => element.open")
        page.locator("#eaf-file").set_input_files(
            files=[{"name": "eaf.png", "mimeType": "image/png", "buffer": b"\x89PNG\r\n\x1a\n"}]
        )
        status = page.locator("#status-region")
        assert status.inner_text() == "That's an image. AnimoSort needs the EAF PDF from Archershub, not a screenshot."
        assert status.get_attribute("role") == "alert"
        assert page.locator("#import-hint").evaluate("element => element.open")
        page.locator("#eaf-file").set_input_files(
            files=[{"name": "big.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4" + b"0" * (1024 * 1024)}]
        )
        assert "larger than 1 MB" in status.inner_text()

    with app_page(browser, width=390) as page:
        page.locator("#eaf-file").set_input_files(
            files=[{"name": "eaf.jpg", "mimeType": "image/jpeg", "buffer": b"\xff\xd8\xff"}]
        )
        page.wait_for_timeout(300)
        box = page.locator("#status-region").bounding_box()
        assert box is not None
        assert 0 <= box["y"] and box["y"] + box["height"] <= 844, box


def test_keyboard_undo_after_clear(browser: Browser) -> None:
    with app_page(browser, CALENDAR_SOURCE) as page:
        page.locator("#more-menu-trigger").focus()
        page.keyboard.press("Enter")
        page.locator("#clear-btn").focus()
        page.keyboard.press("Enter")
        page.locator("#schedule-panel").wait_for(state="hidden")
        assert page.evaluate("() => document.activeElement.id") == "toast-action"
        page.wait_for_timeout(9000)
        assert page.locator("#toast").is_visible()
        page.keyboard.press("Enter")
        page.locator("#schedule-panel").wait_for(state="visible")
        assert page.evaluate("() => document.activeElement.id") == "download-png-btn"


FACEBOOK_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0.0.0;FBBV/1]"
)


def test_in_app_browser_note(browser: Browser) -> None:
    with app_page(browser, PAIR_VARIATION) as page:
        assert page.locator("#in-app-note").is_hidden()
    for width in (390, 1280):
        with app_page(browser, PAIR_VARIATION, width=width, user_agent=FACEBOOK_UA) as page:
            note = page.locator("#in-app-note")
            note.wait_for(state="visible")
            assert "This app's built-in browser may not save files." in note.inner_text()
            assert page.locator("#download-png-btn").is_enabled()
            with page.expect_download():
                page.locator("#download-png-btn").click()
            page.locator("#toast").wait_for(state="visible")
            page.locator("#more-menu-trigger").click()
            page.locator("#clear-btn").click(timeout=5000)
            page.locator("#schedule-panel").wait_for(state="hidden")
            page.locator("#toast-action").click()
            page.locator("#schedule-panel").wait_for(state="visible")
            page.locator("#in-app-note-close").click()
            assert note.is_hidden()


def test_about_output_image(browser: Browser) -> None:
    context = browser.new_context(
        viewport={"width": 390, "height": 844},
        reduced_motion="reduce",
    )
    page = context.new_page()
    try:
        page.goto(f"{BASE_URL}/about.html", wait_until="networkidle")
        output = page.locator("#story-demo-output")
        output.wait_for(state="visible")
        assert output.get_attribute("src") == "assets/images/animosort-schedule-export.png"
        assert "eight courses and fifteen meetings" in (output.get_attribute("alt") or "")
        assert page.locator("#story-output-dialog-image").get_attribute("src") == "assets/images/animosort-schedule-export.png"

        page.locator("#story-output-trigger").click()
        page.locator("#story-output-dialog").wait_for(state="visible")
        assert "made from the Term 3 example." in page.locator("#story-output-dialog").inner_text()
        page.locator("#story-output-close").click()
        page.locator("#story-output-dialog").wait_for(state="hidden")
    finally:
        context.close()


def test_how_to_use_guide(browser: Browser) -> None:
    context = browser.new_context(
        viewport={"width": 390, "height": 844},
        reduced_motion="reduce",
    )
    page = context.new_page()
    try:
        page.goto(f"{BASE_URL}/how-to-use.html", wait_until="networkidle")
        assert page.locator("#building-codes").count() == 1
        figure_links = page.locator(".guide-figure-link")
        figure_images = page.locator(".guide-figure img")
        assert figure_links.count() == 5
        assert figure_images.count() == 5
        expected_images = {
            "assets/images/animosort-schedule-export.png",
            "assets/images/animosort-customization-editor.png",
            "assets/images/animosort-customization-color-picker.png",
            "assets/images/animosort-profile-controls.png",
            "assets/images/animosort-calendar-handoff.png",
        }
        assert set(page.locator(".guide-figure img").evaluate_all("images => images.map(image => image.getAttribute('src'))")) == expected_images
        assert set(page.locator(".guide-figure-link").evaluate_all("links => links.map(link => link.getAttribute('href'))")) == expected_images
        page.locator('[data-guide-target="building-codes"]').click()
        assert page.locator("#building-codes").evaluate("element => element.open")
        building_text = page.locator("#building-codes").inner_text()
        assert "St. Mutien Marie Hall" in building_text
        assert "Milagros R. del Rosario Building" in building_text
        assert "LC1 / LC2" in building_text
        assert "MM-BLACKBOX" in building_text
        assert_no_horizontal_overflow(page)

        page.locator('[data-guide-target="google-calendar"]').click()
        assert page.locator("#google-calendar").evaluate("element => element.open")
        calendar_text = page.locator("#google-calendar").inner_text()
        assert "Add to a calendar" in page.locator('[data-guide-target="google-calendar"]').inner_text()
        assert "Google or Apple Calendar" in calendar_text
        assert page.locator("#google-calendar .guide-calendar-paths article").count() == 2
        assert "Import the file on a computer" in calendar_text
        assert "Use the iPhone handoff" in calendar_text
        assert "Save to Files" in calendar_text
        assert "one-time import" in calendar_text
        calendar_links = page.locator("#google-calendar .guide-calendar-links a")
        assert set(calendar_links.evaluate_all("links => links.map(link => link.getAttribute('href'))")) == {
            "https://support.google.com/calendar/answer/37118?hl=en",
            "https://support.apple.com/en-mide/guide/iphone/-iph3d1110d4/ios",
        }
        assert "standard URL field" in calendar_text
        assert "native Join button is not guaranteed" in calendar_text
    finally:
        context.close()


def test_focus_responsive_and_reduced_motion(browser: Browser) -> None:
    for width in (320, 390, 480, 768, 1024, 1440):
        with app_page(browser, PAIR_VARIATION, width=width) as page:
            open_meeting(page, "VAR01::S01::0")
            assert page.evaluate("() => document.activeElement.id") == "customization-course-code"
            assert_no_horizontal_overflow(page)
            page.keyboard.press("Escape")
            page.locator("#customization-dialog").wait_for(state="hidden")
            assert page.evaluate("() => document.activeElement.dataset.meetingId") == "VAR01::S01::0"


def test_views_block_opens_editor_and_class_style(browser: Browser) -> None:
    with app_page(browser, PAIR_VARIATION, width=390) as page:
        assert page.locator("#view-switch button[aria-pressed='true']").inner_text() == "Week"
        assert_grid_fits(page)
        page.locator("#view-switch button[data-view='3day']").click()
        assert page.locator("#schedule-scroll").get_attribute("data-view") == "3day"
        assert_grid_fits(page)
        assert_no_horizontal_overflow(page)
        page.locator("#view-switch button[data-view='week']").click()

        block = page.locator('[data-meeting-id="VAR01::S01::0"]')
        block.focus()
        page.keyboard.press("Enter")
        dialog = page.locator("#customization-dialog")
        dialog.wait_for(state="visible")
        assert "VAR01 S01" in page.locator("#customization-context").inner_text()
        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")
        assert page.evaluate("() => document.activeElement.dataset.meetingId") == "VAR01::S01::0"
        assert page.locator("#event-sheet").count() == 0

        assert page.evaluate("() => document.documentElement.dataset.classStyle") == "frosted"
        page.locator("#course-legend-toggle").click()
        page.locator("#class-style-switch button[data-class-style='soft']").click()
        assert page.evaluate("() => localStorage.getItem('animosort_class_style')") == "soft"
        page.reload()
        assert page.evaluate("() => document.documentElement.dataset.classStyle") == "soft"

    with app_page(browser, PAIR_VARIATION, width=1280) as page:
        assert page.locator("#view-switch button[aria-pressed='true']").inner_text() == "Week"


LONG_DAY = schedule(
    meeting("LONG01::S11::0", "LONG01", "S11", "BUSINESS RESEARCH", "MON", 420, 510, "A101", "room"),
    meeting("LONG02::S12::0", "LONG02", "S12", "INVESTMENT AND PORTFOLIO MANAGEMENT", "FRI", 1200, 1290, "B202", "room"),
)
LONG_TITLE = "Applied regression and time series analysis for financial research"


def hour_height(page: Page) -> float:
    return page.locator(".timetable").evaluate("t => parseFloat(t.style.getPropertyValue('--hour-height'))")


def test_block_grows_with_professor_and_long_title(browser: Browser) -> None:
    with app_page(browser, LONG_DAY, width=1280) as page:
        block = page.locator('[data-meeting-id="LONG01::S11::0"]')
        assert block.locator(".meeting-title").inner_text() == "Business Research"
        assert page.locator('[data-meeting-id="LONG02::S12::0"] .meeting-title').inner_text() == (
            "Investment and Portfolio Management"
        )
        before = hour_height(page)

        open_meeting(page, "LONG01::S11::0")
        assert page.locator("#customization-title").input_value() == "Business Research"
        page.locator("#customization-title").fill(LONG_TITLE)
        page.locator("#customization-more-details summary").click()
        page.locator("#customization-professor").fill("Maria Clara Santos")
        save(page)
        assert LONG_TITLE in str(profile(page)), "the title is stored as typed"
        title = block.locator(".meeting-title")
        assert title.is_visible() and title.inner_text() == LONG_TITLE
        assert title.evaluate("t => t.scrollHeight <= t.clientHeight + 1"), "title cut short"
        assert block.locator(".meeting-professor").inner_text() == "Maria Clara Santos"
        assert block.locator(".meeting-professor").is_visible()
        assert block.locator(".meeting-location").is_visible()
        assert block.locator(".meeting-time").is_visible()
        grown = hour_height(page)
        assert grown > before, (before, grown)
        assert_grid_fits(page)

        open_meeting(page, "LONG01::S11::0")
        page.locator("#customization-title").fill("")
        if not page.locator("#customization-more-details").evaluate("d => d.open"):
            page.locator("#customization-more-details summary").click()
        page.locator("#customization-professor").fill("")
        save(page)
        assert block.locator(".meeting-professor").count() == 0
        assert hour_height(page) < grown


# Every element in every class block: nothing overflows its box, nothing is
# cut with an ellipsis or a line clamp, and no field with text is hidden,
# except titles while "Show full course names" is off.
TEXT_CHECK = """() => {
  const problems = [];
  const titlesOff = !!document.querySelector('.timetable.course-titles-hidden');
  for (const block of document.querySelectorAll('.timetable .meeting-block')) {
    const id = block.dataset.meetingId;
    for (const node of [block, ...block.querySelectorAll('*')]) {
      const name = node === block ? 'block' : node.className || node.tagName;
      const style = getComputedStyle(node);
      if (node.scrollWidth > node.clientWidth) {
        problems.push(`${id} ${name} width ${node.scrollWidth}>${node.clientWidth}`);
      }
      if (node.scrollHeight > node.clientHeight) {
        problems.push(`${id} ${name} height ${node.scrollHeight}>${node.clientHeight}`);
      }
      if (style.textOverflow === 'ellipsis') problems.push(`${id} ${name} ellipsis`);
      const clamp = style.webkitLineClamp || style.getPropertyValue('-webkit-line-clamp');
      if (clamp && clamp !== 'none') problems.push(`${id} ${name} line-clamp ${clamp}`);
      const titleOff = titlesOff && node.classList.contains('meeting-title');
      const hidden = style.display === 'none' || style.visibility === 'hidden';
      if (hidden && node.textContent.trim() && !titleOff) {
        problems.push(`${id} ${name} hidden`);
      }
      if (!hidden && node.textContent.trim()) {
        if (Number(style.opacity) === 0) problems.push(`${id} ${name} opacity 0`);
        if (parseFloat(style.fontSize) === 0) problems.push(`${id} ${name} font-size 0`);
        if (style.clipPath !== 'none') problems.push(`${id} ${name} clip-path ${style.clipPath}`);
        const mask = style.maskImage || style.webkitMaskImage || 'none';
        if (mask !== 'none') problems.push(`${id} ${name} mask ${mask}`);
      }
    }
    for (const field of ['.meeting-code', '.meeting-location', '.meeting-time']) {
      if (!block.querySelector(field)?.textContent.trim()) problems.push(`${id} ${field} missing`);
    }
  }
  for (const body of document.querySelectorAll('.timetable .day-body')) {
    const blocks = [...body.querySelectorAll('.meeting-block')].map((block) => [
      block.dataset.meetingId,
      block.getBoundingClientRect(),
    ]);
    for (let i = 0; i < blocks.length; i += 1) {
      for (let j = i + 1; j < blocks.length; j += 1) {
        const [a, ra] = blocks[i];
        const [b, rb] = blocks[j];
        const across = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const down = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (across > 0.5 && down > 0.5) problems.push(`${a} overlaps ${b}`);
      }
    }
  }
  return problems;
}"""
TEXT_CHECK_WIDTHS = (320, 390, 720, 1024, 1280, 1440)
CLASS_STYLES = ("frosted", "bold", "soft")
OVERLAP_SET = schedule(
    meeting("FACEDIFF1::S11::0", "FACEDIFF1", "S11", "FINANCIAL ACCOUNTING", "MON", 540, 630, "G301", "room"),
    meeting("GEMATMW::S12::0", "GEMATMW", "S12", "MATHEMATICS IN THE MODERN WORLD", "MON", 570, 660, "Online", "online"),
    meeting("LCFAITH::S13::0", "LCFAITH", "S13", "FAITH WORTH LIVING", "MON", 600, 690, "St. Joseph Hall 404", "room"),
    meeting("NSTPCW1::CW1::0", "NSTPCW1", "CW1", "CIVIC WELFARE TRAINING SERVICE", "MON", 615, 660, "Y409", "room"),
    meeting("STATRES::S15::0", "STATRES", "S15", "STATISTICS FOR RESEARCH", "TUE", 480, 525, "Gokongwei Hall 210", "room"),
)
LONG_CONTENT = schedule(
    meeting(
        "INTERDISC::X99::0",
        "INTERDISC",
        "X99",
        "INTERDISCIPLINARY FOUNDATIONS OF QUANTITATIVE FINANCE, ECONOMETRICS AND DATA",
        "WED",
        780,
        825,
        "Brother Andrew Gonzalez Hall Room 1204 Multipurpose Laboratory Annex",
        "room",
    ),
    meeting("ECONMAC::S01::0", "ECONMAC", "S01", "INTRODUCTION TO MACROECONOMICS", "MON", 555, 645, "L318", "room"),
)
LONG_PROFESSOR = "Maria Clarissa Concepcion Villanueva-Santiago de los Reyes"


def text_problems(page: Page) -> list[str]:
    return page.evaluate(TEXT_CHECK)


# Words split across two lines in single-lane blocks. The browser does not
# say whether it drew a hyphen, so every split is counted.
WORD_BREAK_CHECK = """() => {
    const out = [];
    const fields = '.meeting-title, .meeting-professor, .meeting-location, .meeting-time';
    for (const block of document.querySelectorAll('.timetable .meeting-block:not(.is-overlap)')) {
        for (const field of block.querySelectorAll(fields)) {
            if (getComputedStyle(field).display === 'none') continue;
            const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
                for (const match of node.data.matchAll(/\\S+/g)) {
                    const range = document.createRange();
                    range.setStart(node, match.index);
                    range.setEnd(node, match.index + match[0].length);
                    const tops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
                    if (tops.size > 1) out.push(`${block.dataset.meetingId} ${match[0]}`);
                }
            }
        }
    }
    return out;
}"""
WORD_BREAK_MIN_WIDTH = 720
PHONE_WORD_BREAKS: dict[str, int] = {}


def check_word_breaks(page: Page, label: str, width: int, view: str) -> list[str]:
    breaks = page.evaluate(WORD_BREAK_CHECK)
    if width >= WORD_BREAK_MIN_WIDTH:
        assert not breaks, (label, width, view, "words split mid-word", breaks[:8])
    else:
        key = f"{label} {width} {view}"
        PHONE_WORD_BREAKS[key] = max(PHONE_WORD_BREAKS.get(key, 0), len(breaks))
    return breaks


def check_all_text(page: Page, label: str, widths: tuple[int, ...] = TEXT_CHECK_WIDTHS) -> int:
    checked = 0
    for width in widths:
        page.set_viewport_size({"width": width, "height": 844})
        for style in CLASS_STYLES:
            page.evaluate("s => { document.documentElement.dataset.classStyle = s; }", style)
            for view in ("day", "3day", "week"):
                page.locator(f"#view-switch button[data-view='{view}']").click()
                page.wait_for_timeout(60)
                problems = text_problems(page)
                assert not problems, (label, width, style, view, problems[:8])
                check_word_breaks(page, label, width, view)
                checked += 1
    return checked


def test_timetable_never_hides_text(browser: Browser) -> None:
    sample = json.loads(SAMPLE.read_text())
    for label, source in (("sample", sample), ("overlaps", OVERLAP_SET), ("long", LONG_CONTENT)):
        with app_page(browser, source, width=1280) as page:
            if label == "long":
                open_meeting(page, "INTERDISC::X99::0")
                page.locator("#customization-more-details summary").click()
                page.locator("#customization-professor").fill(LONG_PROFESSOR)
                save(page)
            check_all_text(page, label)
            page.locator("#show-course-titles").uncheck()
            assert page.locator(".timetable.course-titles-hidden").count() == 1
            check_all_text(page, f"{label} titles off", (390, 1280))
    with app_page(browser, None, width=1280) as page:
        page.set_input_files("#eaf-file", str(FIXTURE))
        page.locator("#schedule-panel").wait_for(state="visible")
        check_all_text(page, "fixture")
    split = {key: count for key, count in PHONE_WORD_BREAKS.items() if count}
    print(f"phone-width words split (report only): {sum(split.values())} {split}")


# Draws the export SVG in the page and measures every line the way the
# browser rasterises it, against the block it belongs to.
SVG_TEXT_CHECK = """async ({source: given, options}) => {
    const exporter = await import('./assets/js/export.js?v=0.5.0');
    const custom = await import('./assets/js/customization.js?v=0.5.0');
    const {loadLastTimetable} = await import('./assets/js/last-timetable.js?v=0.5.0');
    const source = given || loadLastTimetable();
    const profile = custom.getActiveProfile(custom.loadProfileStore(localStorage));
    const svgText = exporter.createScheduleSvg(source, {...options, profile});
    const holder = document.createElement('div');
    holder.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden';
    holder.innerHTML = svgText;
    document.body.append(holder);
    const problems = [];
    if (svgText.includes('\u2026')) problems.push('ellipsis character');
    for (const block of holder.querySelectorAll('.class-block')) {
        const width = Number(block.dataset.width);
        const height = Number(block.dataset.height);
        for (const text of block.querySelectorAll('text')) {
            const box = text.getBBox();
            const x = Number(text.getAttribute('x'));
            if (x + text.getComputedTextLength() > width - 2 + 0.5) {
                problems.push(`${block.dataset.meetingId} "${text.textContent}" too wide`);
            }
            if (box.y < 0 || box.y + box.height > height + 0.5) {
                problems.push(`${block.dataset.meetingId} "${text.textContent}" outside its block`);
            }
        }
    }
    const blocks = [...holder.querySelectorAll('.class-block')].map((block) => {
        const box = block.getBoundingClientRect();
        return {id: block.dataset.meetingId, box};
    });
    for (let i = 0; i < blocks.length; i += 1) {
        for (let j = i + 1; j < blocks.length; j += 1) {
            const a = blocks[i].box;
            const b = blocks[j].box;
            const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const tall = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (wide > 0.5 && tall > 0.5) problems.push(`${blocks[i].id} overlaps ${blocks[j].id}`);
        }
    }
    holder.remove();
    return problems;
}"""


def png_size(path: Path) -> tuple[int, int]:
    header = path.read_bytes()[:24]
    assert header[:8] == b"\x89PNG\r\n\x1a\n"
    return int.from_bytes(header[16:20], "big"), int.from_bytes(header[20:24], "big")


def test_png_matches_timetable(browser: Browser) -> None:
    sample = json.loads(SAMPLE.read_text())
    sources = (("sample", sample), ("overlaps", OVERLAP_SET), ("long", LONG_CONTENT), ("fixture", None))
    for label, source in sources:
        with app_page(browser, source, width=1280) as page:
            if source is None:
                page.set_input_files("#eaf-file", str(FIXTURE))
                page.locator("#schedule-panel").wait_for(state="visible")
            if label == "long":
                open_meeting(page, "INTERDISC::X99::0")
                page.locator("#customization-more-details summary").click()
                page.locator("#customization-professor").fill(LONG_PROFESSOR)
                save(page)
            for style in CLASS_STYLES:
                for theme in ("light", "dark"):
                    for titles in (True, False):
                        options = {"classStyle": style, "theme": theme, "showCourseTitles": titles}
                        problems = page.evaluate(SVG_TEXT_CHECK, {"source": source, "options": options})
                        assert not problems, (label, options, problems[:5])

            bold = page.locator("#class-style-switch button[data-class-style='bold']")
            if not bold.is_visible():
                page.locator("#course-legend-toggle").click()
            bold.click()
            page.locator("#png-theme-switch button[data-theme-value='dark']").click()
            expected = page.evaluate(
                """async (given) => {
                    const exporter = await import('./assets/js/export.js?v=0.5.0');
                    const custom = await import('./assets/js/customization.js?v=0.5.0');
                    const {loadLastTimetable} = await import('./assets/js/last-timetable.js?v=0.5.0');
                    const profile = custom.getActiveProfile(custom.loadProfileStore(localStorage));
                    const source = given || loadLastTimetable();
                    const {svgWidth, svgHeight} = exporter.getTimelineLayout(source, true, profile);
                    const scale = exporter.pngScale(svgWidth, svgHeight, 2);
                    return [Math.round(svgWidth * scale), Math.round(svgHeight * scale)];
                }""",
                source,
            )
            with page.expect_download(timeout=60_000) as download:
                page.locator("#download-png-btn").click()
            path = Path(download.value.path())
            assert download.value.suggested_filename == "animo-sort-schedule.png"
            width, height = png_size(path)
            assert width * height <= 16_777_216, (label, width, height)
            assert (width, height) == tuple(expected), (label, width, height, expected)


# Keeps every SVG the export turns into a Blob URL, so the test can read the
# exact image the Save image button drew.
CAPTURE_SVG = """() => {
    if (window.__savedSvgs) return;
    window.__savedSvgs = [];
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (value) => {
        if (value?.type?.startsWith('image/svg')) window.__savedSvgs.push(value.text());
        return original(value);
    };
}"""

# Compares the saved SVG and PNG with the timetable on screen. Screen colours
# are read with the page briefly in the image's theme, and every colour is
# drawn over white and over black so both its colour and opacity count.
COMPARE_EXPORT = """async ({theme, titles, png}) => {
    const problems = [];
    const svgText = await window.__savedSvgs.at(-1);
    const svg = new DOMParser().parseFromString(svgText, 'image/svg+xml').documentElement;
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    const over = (color, base) => {
        ctx.clearRect(0, 0, 2, 1);
        ctx.fillStyle = base;
        ctx.fillRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const near = (a, b, tolerance) => a.every((value, i) => Math.abs(value - b[i]) <= tolerance);
    const svgColor = (node, kind = 'fill') => {
        const hex = node.getAttribute(kind);
        const opacity = Number(node.getAttribute(`${kind}-opacity`) ?? 1);
        const n = parseInt(hex.slice(1), 16);
        return `rgb(${n >> 16 & 255} ${n >> 8 & 255} ${n & 255} / ${opacity})`;
    };
    const same = (label, a, b, tolerance = 4) => {
        for (const base of ['#ffffff', '#000000']) {
            const x = over(a, base);
            const y = over(b, base);
            if (!near(x, y, tolerance)) problems.push(`${label}: image ${x} screen ${y} over ${base}`);
        }
    };
    const root = document.documentElement;
    const previousTheme = root.getAttribute('data-theme');
    root.setAttribute('data-theme', theme);
    const probe = (host, token) => {
        const span = document.createElement('span');
        span.style.color = `var(${token})`;
        host.append(span);
        const value = getComputedStyle(span).color;
        span.remove();
        return value;
    };
    const timetable = document.querySelector('.timetable');
    const screen = new Map();
    for (const block of document.querySelectorAll('.timetable .meeting-block')) {
        const text = (selector) => block.querySelector(selector)?.textContent.trim() ?? '';
        screen.set(block.dataset.meetingId, {
            day: block.closest('[data-day]')?.dataset.day,
            pane: probe(block, '--pane'),
            rim: probe(block, '--rim'),
            ink: getComputedStyle(block.querySelector('.meeting-code')).color,
            ink2: getComputedStyle(block.querySelector('.meeting-location')).color,
            text: {
                code: text('.meeting-code'),
                section: text('.meeting-section'),
                title: titles ? text('.meeting-title') : '',
                professor: text('.meeting-professor'),
                location: text('.meeting-location'),
                time: text('.meeting-time'),
            },
        });
    }
    const page = probe(document.body, '--bg');
    const surface = probe(timetable, '--tt-surface');
    const text1 = probe(timetable, '--tt-text-1');
    if (previousTheme === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', previousTheme);

    const pageRect = svg.querySelector(':scope > rect');
    same('page background', svgColor(pageRect), page);
    const frame = svg.querySelector(':scope > rect:nth-of-type(2)');
    same('grid surface', svgColor(frame), surface);
    same('session text', svgColor(svg.querySelector(':scope > text')), text1);
    if (/now|today|aria-current/i.test(svgText)) problems.push('today or now mark');
    const strokes = new Set([...svg.querySelectorAll('line')].map((line) => line.getAttribute('stroke')));
    if (strokes.size !== 1) problems.push(`extra line colours ${[...strokes]}`);

    const blocks = [...svg.querySelectorAll('.class-block')];
    const ids = blocks.map((block) => block.dataset.meetingId).sort();
    if (ids.join() !== [...screen.keys()].sort().join()) problems.push(`blocks differ ${ids}`);
    for (const block of blocks) {
        const id = block.dataset.meetingId;
        const expected = screen.get(id);
        if (!expected) continue;
        const day = block.closest('.classes').dataset.day;
        if (day !== expected.day) problems.push(`${id} on ${day}, screen ${expected.day}`);
        const pane = block.querySelector('rect');
        same(`${id} pane`, svgColor(pane), expected.pane);
        same(`${id} rim`, svgColor(pane, 'stroke'), expected.rim);
        const lines = (role, joiner = ' ') => [...block.querySelectorAll(`text.${role}`)]
            .map((node) => node.textContent).join(joiner);
        const code = block.querySelector('text.code');
        same(`${id} code colour`, svgColor(code), expected.ink);
        const location = block.querySelector('text.location');
        same(`${id} room colour`, svgColor(location), expected.ink2);
        const got = {
            code: lines('code', ''),
            section: lines('section'),
            title: lines('title'),
            professor: lines('professor'),
            location: lines('location'),
            time: lines('time'),
        };
        for (const [field, value] of Object.entries(expected.text)) {
            if (got[field] !== value) problems.push(`${id} ${field}: image "${got[field]}" screen "${value}"`);
        }
    }

    // Raster check: one pixel inside the first block's pane, clear of text
    // and hour lines, should be that pane drawn over the grid surface.
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const raster = document.createElement('canvas');
    raster.width = image.naturalWidth;
    raster.height = image.naturalHeight;
    const rctx = raster.getContext('2d', {willReadFrequently: true});
    rctx.drawImage(image, 0, 0);
    const scale = image.naturalWidth / svg.viewBox.baseVal.width;
    const hourLines = [...svg.querySelectorAll(':scope > line')].map((line) => Number(line.getAttribute('y1')));
    const first = blocks[0];
    const [, bx, by] = /translate\\(([0-9.]+) ([0-9.]+)\\)/.exec(first.getAttribute('transform')).map(Number);
    const width = Number(first.dataset.width);
    const height = Number(first.dataset.height);
    const y = [0.5, 0.35, 0.65, 0.8].map((share) => by + height * share)
        .find((value) => hourLines.every((line) => Math.abs(line - value) > 3));
    const px = Math.floor((bx + width - 3.5) * scale);
    const py = Math.floor(y * scale);
    const pixel = [...rctx.getImageData(px, py, 1, 1).data.slice(0, 3)];
    const expectedPixel = over(svgColor(first.querySelector('rect')), svgColor(frame));
    if (!near(pixel, expectedPixel, 4)) {
        problems.push(`PNG pixel ${pixel} expected ${expectedPixel} in ${first.dataset.meetingId}`);
    }
    return {problems, blocks: blocks.length, titleLines: svg.querySelectorAll('text.title').length};
}"""


def save_and_compare(page: Page, case: str, theme: str, titles: bool = True) -> dict[str, object]:
    page.evaluate(CAPTURE_SVG)
    with page.expect_download(timeout=60_000) as download:
        page.locator("#download-png-btn").click()
    png = Path(download.value.path()).read_bytes()
    assert png[:8] == b"\x89PNG\r\n\x1a\n", case
    page.locator("#toast-message").filter(has_text="Image saved").wait_for()
    result = page.evaluate(
        COMPARE_EXPORT,
        {"theme": theme, "titles": titles, "png": base64.b64encode(png).decode()},
    )
    assert not result["problems"], (case, result["problems"][:6])
    assert result["blocks"] > 0, case
    if not titles:
        assert result["titleLines"] == 0, case
    return result


def class_style(page: Page, value: str) -> None:
    button = page.locator(f"#class-style-switch button[data-class-style='{value}']")
    if not button.is_visible():
        page.locator("#course-legend-toggle").click()
    button.click()
    assert page.evaluate("() => document.documentElement.dataset.classStyle") == value


def image_colors(page: Page, value: str) -> None:
    page.locator(f"#png-theme-switch button[data-theme-value='{value}']").click()


EFFECTIVE_THEME = """() => document.documentElement.getAttribute('data-theme')
    || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')"""


def page_theme(page: Page, value: str) -> None:
    if page.evaluate(EFFECTIVE_THEME) != value:
        page.locator("#theme-toggle").click()
    assert page.evaluate(EFFECTIVE_THEME) == value


def open_profiles(page: Page) -> None:
    page.locator("#more-menu-trigger").click()
    page.locator("#customize-profile-toggle").click()
    page.locator("#configuration-panel").wait_for(state="visible")


def test_saved_image_follows_site_settings(browser: Browser) -> None:
    sample = json.loads(SAMPLE.read_text())
    with app_page(browser, sample, width=1280) as page:
        page.on("dialog", lambda dialog: dialog.accept("Second"))
        page_theme(page, "light")
        save_and_compare(page, "default frosted, same as light page", "light")

        class_style(page, "bold")
        image_colors(page, "dark")
        save_and_compare(page, "bold, image dark on a light page", "dark")

        class_style(page, "soft")
        page_theme(page, "dark")
        image_colors(page, "light")
        save_and_compare(page, "soft, image light on a dark page", "light")

        class_style(page, "frosted")
        image_colors(page, "match")
        save_and_compare(page, "frosted, same as dark page", "dark")

        class_style(page, "bold")
        page.locator("#show-course-titles").uncheck()
        save_and_compare(page, "bold, names off, same as dark page", "dark", titles=False)
        page.locator("#show-course-titles").check()
        page_theme(page, "light")

        open_meeting(page, "ECONMAC::V03::0")
        scope(page, "pair")
        page.locator("#customization-more-details summary").click()
        page.locator("#customization-hex").fill("#d946ef")
        page.locator("#customization-professor").fill("Prof. Example Reyes")
        save(page)
        open_meeting(page, "COBFSFM::C01::0")
        scope(page, "meeting")
        mode(page, "f2f")
        page.locator("#customization-room").fill("V505")
        page.locator("#customization-day").select_option("SAT")
        page.locator("#customization-start-time").fill("1:00 PM")
        page.locator("#customization-end-time").fill("2:30 PM")
        save(page)
        moved = page.locator('[data-meeting-id="COBFSFM::C01::0"]')
        assert moved.evaluate("b => b.closest('[data-day]').dataset.day") == "SAT"
        assert "1:00 PM – 2:30 PM" in moved.inner_text()
        assert page.locator('[data-meeting-id="ECONMAC::V03::1"]').inner_text().count("Prof. Example Reyes") == 1
        for style in CLASS_STYLES:
            class_style(page, style)
            save_and_compare(page, f"{style} with edits", "light")

        page.locator("#randomize-colors-btn").click()
        save_and_compare(page, "shuffled colours", "light")

        open_profiles(page)
        page.locator("#new-profile-btn").click()
        page.locator("#profile-select-label").filter(has_text="Second").wait_for()
        page.locator("#hide-customization-btn").click()
        assert "Prof. Example Reyes" not in page.locator(".timetable").inner_text()
        save_and_compare(page, "second profile", "light")

        open_profiles(page)
        page.locator("#profile-select-trigger").click()
        page.locator("#profile-select-options [role='menuitemradio']").filter(has_text="Default").click()
        page.locator("#profile-select-label").filter(has_text="Default").wait_for()
        page.locator("#hide-customization-btn").click()
        assert "Prof. Example Reyes" in page.locator(".timetable").inner_text()
        save_and_compare(page, "back to default profile", "light")

        open_profiles(page)
        page.locator("#reset-menu-trigger").click()
        page.locator("#reset-colors-btn").click()
        page.locator("#configuration-panel").wait_for(state="hidden")
        save_and_compare(page, "colours reset", "light")


def main() -> None:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        tests = [
            test_fixture_import_and_async_override,
            test_pair_scope_keeps_eaf_variations,
            test_conflict_cancel_and_winner_choices,
            test_mode_boundaries_and_automatic_restore,
            test_calendar_and_png_downloads,
            test_last_timetable_and_undo_clear,
            test_reset_colors_undo,
            test_async_time_switches_to_f2f,
            test_wrong_file_errors,
            test_in_app_browser_note,
            test_keyboard_undo_after_clear,
            test_about_output_image,
            test_how_to_use_guide,
            test_focus_responsive_and_reduced_motion,
            test_views_block_opens_editor_and_class_style,
            test_block_grows_with_professor_and_long_title,
            test_timetable_never_hides_text,
            test_png_matches_timetable,
            test_saved_image_follows_site_settings,
        ]
        for check in tests:
            check(browser)
            print(f"PASS {check.__name__}")
        browser.close()


if __name__ == "__main__":
    main()
