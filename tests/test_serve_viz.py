"""Integration tests for the /viz static routes (mesh-grid visualizer)."""

from __future__ import annotations

import threading
import urllib.error
import urllib.request

import pytest

from lofi_focus_tui.audio.output import OutputManager
from lofi_focus_tui.audio.playback import PlaybackManager
from lofi_focus_tui.audio.player import NullPlayer
from lofi_focus_tui.backend.session_manager import SessionManager
from lofi_focus_tui.generation.mock import MockModelAdapter
from lofi_focus_tui.history import HistoryStore
from lofi_focus_tui.serve import create_server


@pytest.fixture()
def daemon(tmp_path):
    manager = SessionManager(
        model=MockModelAdapter(),
        render_seconds_limit=3,
        playback=PlaybackManager(player=NullPlayer()),
        output_manager=OutputManager(tmp_path / "outputs"),
        history_store=HistoryStore(tmp_path / "history.jsonl"),
    )
    server = create_server(manager, port=0)
    thread = threading.Thread(
        target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
    )
    thread.start()
    host, port = server.server_address[:2]
    yield f"http://{host}:{port}", manager
    server.shutdown()
    thread.join(timeout=5)
    server.server_close()
    manager.shutdown()


def fetch(base: str, path: str):
    """GET without raising on 4xx; returns (status, headers, body)."""
    try:
        with urllib.request.urlopen(base + path, timeout=10) as response:
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, dict(exc.headers), exc.read()


def test_viz_serves_index(daemon):
    base, _ = daemon
    status, headers, body = fetch(base, "/viz")
    assert status == 200
    assert headers["Content-Type"].startswith("text/html")
    assert b"<canvas" in body


def test_viz_trailing_slash_serves_index(daemon):
    base, _ = daemon
    status, _, body = fetch(base, "/viz/")
    assert status == 200
    assert b"<canvas" in body


def test_viz_serves_app_js(daemon):
    base, _ = daemon
    status, headers, _ = fetch(base, "/viz/app.js")
    assert status == 200
    assert "javascript" in headers["Content-Type"]


def test_viz_serves_three_module(daemon):
    base, _ = daemon
    status, headers, _ = fetch(base, "/viz/three.module.js")
    assert status == 200
    assert "javascript" in headers["Content-Type"]


def test_viz_serves_three_core(daemon):
    # three.module.js imports three.core.js — missing this 404s the whole
    # module graph and the visualizer never boots.
    base, _ = daemon
    status, headers, _ = fetch(base, "/viz/three.core.js")
    assert status == 200
    assert "javascript" in headers["Content-Type"]


def test_viz_unknown_asset_404s(daemon):
    base, _ = daemon
    status, _, _ = fetch(base, "/viz/nope.js")
    assert status == 404


def test_viz_rejects_path_traversal(daemon):
    base, _ = daemon
    status, _, _ = fetch(base, "/viz/..%2Fserve.py")
    assert status in (400, 404)
