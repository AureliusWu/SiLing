import time

import pytest
from fastapi.testclient import TestClient
from siling_voice.api import create_app
from siling_voice.config import Settings
from siling_voice.controller import Controller

AUTH = {"Authorization": "Bearer test-session-token"}


@pytest.fixture
def live_client(tmp_path):
    controller = Controller(Settings(), tmp_path, demo=True)
    with TestClient(create_app(controller, "test-session-token")) as http:
        yield http


def status(http):
    result = http.get("/api/status", headers=AUTH)
    assert result.status_code == 200
    return result.json()


def control(http, action, gesture=None, epoch=None):
    payload = {"action": action}
    if gesture is not None:
        payload.update(gesture=gesture, capture_epoch=epoch)
    return http.post("/api/control", json=payload, headers=AUTH)


def wait_for(http, predicate):
    until = time.monotonic() + 3
    while time.monotonic() < until:
        result = status(http)
        if predicate(result):
            return result
        time.sleep(0.02)
    pytest.fail("timed out waiting for the demo voice owner")


def current_gesture_epoch(http):
    # The pre-fix API ignored the request fields. Defaulting proves those old
    # builds terminate the wrong recording, rather than failing on new metadata.
    return status(http).get("capture_epoch", "0" * 32)


@pytest.mark.parametrize("reconnect", [False, True], ids=["two-windows", "capture-restart"])
def test_late_window_release_does_not_end_current_recording(live_client, reconnect):
    http = live_client
    first, second = "a" * 32, "b" * 32
    old_epoch = current_gesture_epoch(http)
    assert control(http, "ptt_start", first, old_epoch).status_code == 200
    old = wait_for(http, lambda s: s["state"] == "LISTENING")
    if reconnect:
        assert control(http, "mute").status_code == 200
        wait_for(http, lambda s: s["state"] == "MUTED" and not s["running"])
    new_epoch = current_gesture_epoch(http)
    assert control(http, "ptt_start", second, new_epoch).status_code == 200
    take = wait_for(http, lambda s: s["state"] == "LISTENING" and s["event_id"] > old["event_id"])
    # Before the fix the service ignores the token and ends the new hold.
    assert control(http, "ptt_stop", first, old_epoch).status_code == 200
    # Allow several real engine ticks so a wrongly queued stop cannot be missed.
    time.sleep(0.14)
    after = status(http)
    assert after["state"] == "LISTENING"
    assert after["event_id"] == take["event_id"]
    assert control(http, "ptt_stop", second, new_epoch).status_code == 200
    wait_for(http, lambda s: s["state"] == "IDLE")


def test_stale_start_and_unauthorized_or_non_ptt_scope_leave_current_recording(live_client):
    http = live_client
    first, second = "a" * 32, "b" * 32
    old_epoch = current_gesture_epoch(http)
    assert control(http, "mute").status_code == 200
    current_epoch = current_gesture_epoch(http)
    assert current_epoch != old_epoch
    assert control(http, "ptt_start", second, current_epoch).status_code == 200
    take = wait_for(http, lambda s: s["state"] == "LISTENING")

    assert control(http, "ptt_start", first, old_epoch).status_code == 409
    assert control(http, "ptt_stop", second, old_epoch).status_code == 200
    assert control(http, "cancel", second, current_epoch).status_code == 400
    assert control(http, "ptt_cancel", second).status_code == 400
    assert control(http, "ptt_cancel", "invalid", current_epoch).status_code == 422
    response = http.post(
        "/api/control",
        json={"action": "ptt_cancel", "gesture": second, "capture_epoch": current_epoch},
    )
    assert response.status_code == 401
    time.sleep(0.14)
    after = status(http)
    assert after["state"] == "LISTENING"
    assert after["event_id"] == take["event_id"]

    # The explicit Stop toolbar action is intentionally session-wide.
    assert control(http, "cancel").status_code == 200
    wait_for(http, lambda s: s["state"] == "IDLE")


@pytest.mark.parametrize("sent_first", [True, False], ids=["retry", "release-arrived-first"])
def test_replayed_or_already_cancelled_start_cannot_take_new_hold(live_client, sent_first):
    http = live_client
    first, second = "a" * 32, "b" * 32
    epoch = current_gesture_epoch(http)
    if sent_first:
        assert control(http, "ptt_start", first, epoch).status_code == 200
        wait_for(http, lambda s: s["state"] == "LISTENING")
    assert control(http, "ptt_cancel", first, epoch).status_code == 200
    if sent_first:
        wait_for(http, lambda s: s["state"] == "IDLE")
    assert control(http, "ptt_start", second, epoch).status_code == 200
    before = wait_for(http, lambda s: s["state"] == "LISTENING")
    assert control(http, "ptt_start", first, epoch).status_code == 200
    time.sleep(0.14)
    assert status(http)["event_id"] == before["event_id"]
    assert control(http, "ptt_stop", second, epoch).status_code == 200
    wait_for(http, lambda s: s["state"] == "IDLE")
