import os
import uuid

import psycopg
import pytest

from app.screener import store

ADMIN_URL = os.getenv("TEST_DATABASE_URL", "postgresql:///postgres")


@pytest.fixture
def database(monkeypatch):
    """An empty Postgres database of its own for one test, removed afterwards. Never the one in DATABASE_URL."""
    try:
        admin = psycopg.connect(ADMIN_URL, autocommit=True, connect_timeout=5)
    except psycopg.OperationalError:
        if os.getenv("CI"):
            raise  # in CI a skipped database test would look like a passing one
        pytest.skip("no Postgres to test against")
    name = f"fa_test_{uuid.uuid4().hex[:12]}"
    admin.execute(f"create database {name}")
    monkeypatch.setattr(store, "DB_URL", psycopg.conninfo.make_conninfo(ADMIN_URL, dbname=name))
    monkeypatch.setattr(store, "_cache", {})  # nothing remembered from another test's database
    monkeypatch.setattr(store, "_failed", {})
    store._answers.clear()
    yield store
    admin.execute(f"drop database {name} with (force)")
    admin.close()
