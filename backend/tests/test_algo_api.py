"""The Algo page's endpoints: who gets in, the Zerodha login, and the switches in front of real orders."""
from datetime import timedelta
from types import SimpleNamespace

import kiteconnect
import pytest
from fastapi.testclient import TestClient

import main
from app.algo import api, live, state
from tests.test_algo import BREAK, FLAT, day

PASS = "a-long-passphrase"
OWN = {"X-Algo-Token": PASS}


class Kite:
    """Zerodha. `user` is whoever logs in there."""
    user, down = "AB1234", False

    def __init__(self, api_key, access_token=None): self.key = api_key
    def login_url(self): return f"https://kite.test/login?api_key={self.key}"

    def generate_session(self, request_token, api_secret):
        if Kite.down or request_token != "good":
            raise ValueError("bad token")
        return {"user_id": Kite.user, "access_token": "the-secret-token"}


@pytest.fixture
def c(database, monkeypatch):
    database.init()
    for k, v in {"ALGO_TOKEN": PASS, "KITE_API_KEY": "key", "KITE_API_SECRET": "secret", "KITE_USER_ID": "AB1234", "ALGO_LIVE": "1"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(kiteconnect, "KiteConnect", Kite)
    monkeypatch.setattr(Kite, "user", "AB1234")
    monkeypatch.setattr(Kite, "down", False)
    return TestClient(main.app, follow_redirects=False)


def nonce(c):
    return c.get("/api/algo/kite/login", headers=OWN).json()["url"].split("state%3D")[1]


def back(c, state_, token="good"):
    """The browser returning from Zerodha. It carries no passphrase. Answers with what the page is told."""
    return c.get("/api/algo/kite/callback", params={"request_token": token, "state": state_}).headers["location"].split("login=")[1]


def test_only_the_passphrase_opens_anything(c, monkeypatch):
    calls = [("get", "/state"), ("put", "/config"), ("post", "/backtest"), ("get", "/paper/today"),
             ("get", "/kite/login"), ("post", "/arm"), ("post", "/stop")]
    for how, path in calls:
        for headers in ({}, {"X-Algo-Token": "wrong"}, {"X-Algo-Token": PASS[:-1]}):
            assert getattr(c, how)("/api/algo" + path, headers=headers).status_code == 401, path
    assert {p.removeprefix("/api/algo") for p in main.app.openapi()["paths"] if p.startswith("/api/algo")} == {p for _, p in calls} | {"/kite/callback"}  # none forgotten
    for weak in ("", "short"):  # no passphrase on the server means off, not open
        monkeypatch.setenv("ALGO_TOKEN", weak)
        assert c.get("/api/algo/state", headers={"X-Algo-Token": weak}).status_code == 503


def test_login_works_once_and_the_token_stays_on_the_server(c):
    n = nonce(c)
    assert back(c, n) == "ok" and live.session()
    assert back(c, n) == "expired"
    shown = c.get("/api/algo/state", headers=OWN)
    assert shown.json()["live"]["login"] and "the-secret-token" not in shown.text


def test_a_login_that_did_not_start_here_is_refused(c):
    assert back(c, "") == back(c, "guess") == "expired"  # before any login was started
    nonce(c)
    assert back(c, "guess") == back(c, "") == "expired"
    assert live.session() is None


def test_somebody_elses_account_and_a_failed_login_attach_nothing(c):
    Kite.user = "ZZ9999"
    assert back(c, nonce(c)) == "wrong-account"
    Kite.user = "AB1234"
    assert back(c, nonce(c), "bad") == "failed"
    assert live.session() is None


def test_yesterdays_login_and_yesterdays_arm_do_not_count(c):
    assert back(c, nonce(c)) == "ok"
    assert c.post("/api/algo/arm", json={"confirm": "TRADE LIVE"}, headers=OWN).json() == {"enabled": True, "login": True, "armed": True}
    yesterday = (state.today() - timedelta(days=1)).isoformat()
    state.put("kite_token", {**state.get("kite_token"), "day": yesterday})
    state.put("armed", {**state.get("armed"), "day": yesterday})
    assert live.ready() == {"enabled": True, "login": False, "armed": False}


def test_real_orders_need_the_words_the_server_switch_and_a_login(c, monkeypatch):
    arm = lambda words="TRADE LIVE": c.post("/api/algo/arm", json={"confirm": words}, headers=OWN).status_code  # noqa: E731
    assert arm() == 409  # not logged in
    assert back(c, nonce(c)) == "ok"
    assert arm("trade live") == arm("") == 400
    monkeypatch.setenv("ALGO_LIVE", "0")
    assert arm() == 409 and not live.ready()["armed"]
    monkeypatch.setenv("ALGO_LIVE", "1")
    assert arm() == 200 and live.ready()["armed"]


def test_arming_freezes_the_settings_and_stop_is_remembered(c):
    cfg = c.get("/api/algo/state", headers=OWN).json()["config"]
    c.put("/api/algo/config", json={**cfg, "capital": 50_000}, headers=OWN)
    assert back(c, nonce(c)) == "ok"
    c.post("/api/algo/arm", json={"confirm": "TRADE LIVE"}, headers=OWN)
    c.put("/api/algo/config", json={**cfg, "capital": 90_000}, headers=OWN)
    got = c.get("/api/algo/state", headers=OWN).json()
    assert got["config"]["capital"] == 90_000 and got["armedConfig"]["capital"] == 50_000 and not got["live"]["stopped"]
    assert c.post("/api/algo/stop", headers=OWN).json() == {"stopped": True}
    assert c.get("/api/algo/state", headers=OWN).json()["live"]["stopped"]


def test_settings_that_make_no_sense_are_refused(c):
    cfg = c.get("/api/algo/state", headers=OWN).json()["config"]
    assert c.put("/api/algo/config", json={**cfg, "capital": -1}, headers=OWN).status_code == 422
    assert c.post("/api/algo/backtest", json={"config": cfg, "days": 500}, headers=OWN).status_code == 422


def test_backtest_and_todays_paper_result(c, monkeypatch):
    today = day([FLAT] * 3 + [BREAK, (101, 104.5, 100.8, 104, 2000)] + [FLAT] * 3, state.today().isoformat())
    monkeypatch.setattr(api, "feed", SimpleNamespace(default_symbols=lambda: ["X", "GONE"], yahoo_bars=lambda s, d: {"X": today}))
    cfg = c.get("/api/algo/state", headers=OWN).json()["config"]
    r = c.post("/api/algo/backtest", json={"config": {**cfg, "symbols": []}}, headers=OWN).json()
    assert r["symbols"] == ["X"] and r["missing"] == ["GONE"] and len(r["trades"]) == 1
    p = c.get("/api/algo/paper/today", headers=OWN).json()
    assert p["open"] and p["net"] > 0 and p["trades"][0]["reason"] == "target"
    monkeypatch.setattr(api, "feed", SimpleNamespace(default_symbols=lambda: [], yahoo_bars=lambda s, d: {}))
    assert c.post("/api/algo/backtest", json={"config": {**cfg, "symbols": []}}, headers=OWN).status_code == 409
    assert c.post("/api/algo/backtest", json={"config": {**cfg, "symbols": ["X"]}}, headers=OWN).status_code == 404
