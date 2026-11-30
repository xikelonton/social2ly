"""Migrations: up/down/up on a fresh DB, and models ↔ migrations have no drift."""
from sqlalchemy import create_engine, inspect

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from app.core.config import get_settings
from app.models import Base
from tests.conftest import alembic_cfg


def test_upgrade_downgrade_cycle(tmp_path):
    url = f"sqlite:///{(tmp_path / 'mig.db').as_posix()}"
    cfg = alembic_cfg(url)
    command.upgrade(cfg, "head")
    engine = create_engine(url)
    assert {"users", "websites", "vouchers", "voucher_revisions", "outbox", "audit_logs"} <= set(inspect(engine).get_table_names())
    command.downgrade(cfg, "base")
    assert set(inspect(engine).get_table_names()) <= {"alembic_version"}
    command.upgrade(cfg, "head")
    engine.dispose()


def test_no_drift_between_models_and_migrations():
    # Runs against the session DB (SQLite locally, MariaDB in compose.test.yaml).
    engine = create_engine(get_settings().database_url)
    with engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn, opts={"compare_type": False}), Base.metadata)
    engine.dispose()
    assert diff == [], diff
