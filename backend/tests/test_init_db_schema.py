from sqlalchemy import create_engine, text

from app.db.init_db import _ensure_review_job_quality_telemetry_column


def test_ensure_review_job_quality_telemetry_column_is_backward_safe() -> None:
    engine = create_engine("sqlite://")

    with engine.connect() as connection:
        connection.execute(
            text(
                "CREATE TABLE review_jobs ("
                "id INTEGER PRIMARY KEY, "
                "tenant_id TEXT, "
                "document_version_id INTEGER, "
                "status TEXT"
                ")"
            )
        )
        connection.execute(
            text(
                "INSERT INTO review_jobs (id, tenant_id, document_version_id, status) "
                "VALUES (1, 'tenant-migrate', 7, 'queued')"
            )
        )
        connection.commit()

        _ensure_review_job_quality_telemetry_column(connection)
        connection.commit()

        columns = {
            row[1]
            for row in connection.execute(text("PRAGMA table_info(review_jobs)")).fetchall()
        }
        assert "quality_telemetry" in columns

        first_value = connection.execute(
            text("SELECT quality_telemetry FROM review_jobs WHERE id=1")
        ).scalar()
        assert first_value == "{}"

        preserved_value = '{"total_comments": 5}'
        connection.execute(
            text("UPDATE review_jobs SET quality_telemetry=:value WHERE id=1"),
            {"value": preserved_value},
        )
        connection.commit()

        _ensure_review_job_quality_telemetry_column(connection)
        connection.commit()

        second_value = connection.execute(
            text("SELECT quality_telemetry FROM review_jobs WHERE id=1")
        ).scalar()
        assert second_value == preserved_value


def test_verdict_snapshot_migration_preserves_existing_runs(monkeypatch) -> None:
    from app.db import init_db
    from app.db.models import Base

    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with engine.begin() as connection:
        connection.execute(text("ALTER TABLE review_jobs DROP COLUMN input_prefix_chars"))
        connection.execute(text("ALTER TABLE meta_review_runs DROP COLUMN verdict_snapshot"))
        connection.execute(text(
            "INSERT INTO meta_review_runs "
            "(id, tenant_id, document_version_id, input_hash, status, is_synthesized, provider, model, created_at) "
            "VALUES (1, 'legacy', 1, 'hash', 'completed', 1, 'test', 'test', CURRENT_TIMESTAMP)"
        ))
    monkeypatch.setattr(init_db, "engine", engine)
    init_db._ensure_schema()
    init_db._ensure_schema()
    with engine.connect() as connection:
        assert connection.execute(text("SELECT input_prefix_chars FROM review_jobs")).all() == []
        row = connection.execute(text("SELECT status, verdict_snapshot FROM meta_review_runs")).one()
        assert tuple(row) == ("completed", None)
