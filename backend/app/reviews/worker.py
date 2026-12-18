from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.db import models
from app.db.init_db import seed_default_personas
from app.db.session import SessionLocal
from dataclasses import replace
import logging
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from app.reviews.meta_reviewer import ensure_meta_review_run
from app.reviews.parsing import (
    ParsedComment,
    VIOLATION_REVIEW_FAILED,
    VIOLATION_UNSTRUCTURED_OUTPUT,
    normalize_comment_output_metadata,
    normalize_output_requirements,
    parse_review_output,
    persist_comment_payloads,
)
from app.reviews.coverage import coverage_warning, review_ranges
from app.reviews.prompt_builder import (
    build_persona_execution_spec,
    build_persona_execution_specs,
    build_review_prompt,
)
from app.reviews.quality_telemetry import (
    build_review_quality_telemetry_from_entries,
    normalize_review_quality_telemetry,
)
from app.reviews.git_repo import ensure_repo
from app.reviews.review_storage import write_review_and_commit
from datetime import datetime, timezone
from app.reviews.llm_provider import generate_review_completion as generate_completion, get_provider_name, review_error

REVIEW_BACKOFF_SECONDS = (1, 2)
MAX_REVIEW_ATTEMPTS = len(REVIEW_BACKOFF_SECONDS) + 1

logger = logging.getLogger(__name__)


def _list_active_personas_for_execution(
    db: Session,
    tenant_id: str,
) -> list[models.Persona]:
    return (
        db.query(models.Persona)
        .filter(models.Persona.tenant_id == tenant_id, models.Persona.is_active.is_(True))
        .order_by(models.Persona.sort_order.asc(), models.Persona.id.asc())
        .all()
    )


def _compute_review_job_quality_telemetry(
    db: Session,
    tenant_id: str,
    review_job_id: int,
) -> dict:
    rows = (
        db.query(models.Comment.persona_id, models.Comment.output_metadata)
        .filter(
            models.Comment.tenant_id == tenant_id,
            models.Comment.review_job_id == review_job_id,
        )
        .order_by(models.Comment.id.asc())
        .all()
    )
    return build_review_quality_telemetry_from_entries(
        (row.persona_id, row.output_metadata, None) for row in rows
    )


def _auto_trigger_meta_synthesis(
    db: Session,
    tenant_id: str,
    review_job_id: int,
    document_version_id: int,
) -> None:
    if not settings.META_AUTO_SYNTHESIS_ENABLED:
        logger.info(
            "meta_auto_trigger_disabled tenant_id=%s review_job_id=%s document_version_id=%s",
            tenant_id,
            review_job_id,
            document_version_id,
        )
        return

    try:
        ensured = ensure_meta_review_run(
            db=db,
            tenant_id=tenant_id,
            document_version_id=document_version_id,
            review_job_id=review_job_id,
            force=False,
        )
    except ValueError as exc:
        logger.warning(
            "meta_auto_trigger_skipped tenant_id=%s review_job_id=%s document_version_id=%s reason=%s",
            tenant_id,
            review_job_id,
            document_version_id,
            exc,
        )
        return
    except Exception:
        logger.exception(
            "meta_auto_trigger_failed tenant_id=%s review_job_id=%s document_version_id=%s",
            tenant_id,
            review_job_id,
            document_version_id,
        )
        return

    logger.info(
        "meta_auto_triggered tenant_id=%s review_job_id=%s document_version_id=%s meta_run_id=%s resolution=%s status=%s",
        tenant_id,
        review_job_id,
        document_version_id,
        ensured.run.id,
        ensured.resolution,
        ensured.run.status,
    )


def run_queued_review_job(review_job_id: int, tenant_id: str) -> None:
    # A long-lived worker shares the settings file, not the API process's memory.
    current = Settings()
    for name in Settings.model_fields:
        if name == "LLM_PROVIDER" or name.startswith(("OPENAI_", "BEDROCK_", "ANTHROPIC_", "XAI_", "DEEPSEEK_", "ZAI_")):
            setattr(settings, name, getattr(current, name))
    run_review_job(review_job_id, tenant_id)


def run_review_job(review_job_id: int, tenant_id: str) -> None:
    db = SessionLocal()
    try:
        job = (
            db.query(models.ReviewJob)
            .filter(
                models.ReviewJob.id == review_job_id,
                models.ReviewJob.tenant_id == tenant_id,
            )
            .first()
        )
        if not job:
            return

        claimed = db.query(models.ReviewJob).filter_by(
            id=review_job_id, tenant_id=tenant_id, status="queued"
        ).update({"status": "running"}, synchronize_session=False)
        db.commit()
        if not claimed:
            return

        version = (
            db.query(models.DocumentVersion)
            .filter(
                models.DocumentVersion.id == job.document_version_id,
                models.DocumentVersion.tenant_id == tenant_id,
            )
            .first()
        )
        if not version:
            job.status = "failed"
            job.status_message = "Document unavailable for review."
            job.completed_at = datetime.now(timezone.utc)
            db.commit()
            return

        # Defense against doc-id reuse: if the parent document has been
        # deleted between enqueue and dequeue, abort rather than writing
        # comments that could attach to a new document with a reused id.
        parent_document = (
            db.query(models.Document)
            .filter(
                models.Document.id == version.document_id,
                models.Document.tenant_id == tenant_id,
            )
            .first()
        )
        if not parent_document:
            logger.warning(
                "review_job_aborted_parent_missing tenant_id=%s review_job_id=%s version_id=%s document_id=%s",
                tenant_id,
                review_job_id,
                version.id,
                version.document_id,
            )
            job.status = "failed"
            job.status_message = "Document unavailable for review."
            job.completed_at = datetime.now(timezone.utc)
            db.commit()
            return

        personas = _list_active_personas_for_execution(db, tenant_id)
        if not personas and not db.query(models.Persona.id).filter_by(tenant_id=tenant_id).first():
            seed_default_personas(tenant_id=tenant_id, db=db)
            personas = _list_active_personas_for_execution(db, tenant_id)

        persona_specs = build_persona_execution_specs(personas)

        results: list[dict] = []
        telemetry_entries: list[tuple[int | None, dict | None, dict | None]] = []
        max_workers = max(1, min(len(persona_specs), 6))
        job.input_prefix_chars = len(version.content) if persona_specs else None
        pending = persona_specs
        failures = 0
        retried = False
        with ThreadPoolExecutor(max_workers=max_workers) as executor:
            for attempt in range(1, MAX_REVIEW_ATTEMPTS + 1):
                futures = {
                    executor.submit(_review_document, spec, version.content): spec
                    for spec in pending
                }
                pending = []
                for future in as_completed(futures):
                    spec = futures[future]
                    failure_message = None
                    try:
                        comments = future.result()
                    except Exception as exc:
                        retryable, reason = review_error(exc)
                        logger.warning("review_attempt_failed job=%s persona=%s attempt=%s reason=%s",
                                       review_job_id, spec["id"], attempt, reason)
                        if retryable and attempt < MAX_REVIEW_ATTEMPTS:
                            pending.append(spec)
                            retried = True
                            continue
                        failures += 1
                        failure_message = f"{reason} ({attempt} of {MAX_REVIEW_ATTEMPTS} attempts used)."
                        comments = [_failure_comment(failure_message, spec)]

                    persist_comments(db, tenant_id, version.id, spec["id"], review_job_id, comments, version.content)
                    telemetry_entries.extend(
                        (spec["id"], entry.output_metadata, spec.get("output_requirements"))
                        for entry in comments
                    )
                    result = {
                        "persona_id": spec["id"],
                        "persona_name": spec["name"],
                        "comments": [entry.text for entry in comments],
                        "output_metadata": [entry.output_metadata for entry in comments],
                    }
                    if failure_message:
                        result["error"] = failure_message
                    results.append(result)

                if not pending:
                    break
                job.status = "retrying"
                job.status_message = (
                    f"Retrying {len(pending)} reviewer(s) after a temporary provider error. "
                    f"Attempt {attempt + 1} of {MAX_REVIEW_ATTEMPTS}."
                )
                db.commit()
                time.sleep(REVIEW_BACKOFF_SECONDS[attempt - 1])

        job.quality_telemetry = build_review_quality_telemetry_from_entries(telemetry_entries)
        if not persona_specs:
            job.status, job.status_message = "failed", "No active reviewers were available."
        elif failures:
            job.status = "failed" if failures == len(persona_specs) else "partial"
            first_error = next(result for result in results if "error" in result)
            job.status_message = (f"{failures} of {len(persona_specs)} reviewers failed. "
                                  f"{first_error['persona_name']}: {first_error['error']}")
        else:
            job.status = "completed"
            job.status_message = "Review completed after automatic retries." if retried else None
            job.status_message = coverage_warning(job.input_prefix_chars, len(version.content)) or job.status_message
        job.completed_at = datetime.now(timezone.utc)
        db.commit()

        if job.status == "completed":
            _auto_trigger_meta_synthesis(db, tenant_id, review_job_id, version.id)

        if settings.DOC_REPO_ENABLED:
            try:
                repo = ensure_repo(tenant_id, version.document_id)
                payload = {
                    "review_job_id": review_job_id,
                    "document_version_id": version.id,
                    "document_id": version.document_id,
                    "status": job.status,
                    "trigger": job.trigger,
                    "completed_at": job.completed_at.isoformat() if job.completed_at else None,
                    "provider": job.provider,
                    "model": job.model,
                    "quality_telemetry": normalize_review_quality_telemetry(job.quality_telemetry),
                    "results": results,
                }
                write_review_and_commit(repo, version.id, review_job_id, payload)
            except Exception as exc:
                print(f"[review] Failed to write review artifact: {exc}", flush=True)
    except Exception:
        db.rollback()
        try:
            job = (
                db.query(models.ReviewJob)
                .filter(
                    models.ReviewJob.id == review_job_id,
                    models.ReviewJob.tenant_id == tenant_id,
                )
                .first()
            )
            if job:
                job.quality_telemetry = _compute_review_job_quality_telemetry(
                    db,
                    tenant_id,
                    review_job_id,
                )
                job.status_message = "The review worker stopped before completing the review."
                job.status = "failed"
                job.completed_at = datetime.now(timezone.utc)
                db.commit()
        finally:
            raise
    finally:
        db.close()


def generate_comments(persona: models.Persona, content: str) -> list[ParsedComment]:
    return _review_document(build_persona_execution_spec(persona), content)


def generate_comments_for_spec(persona: dict, content: str) -> list[ParsedComment]:
    prompt = build_prompt(
        persona["name"],
        persona.get("description"),
        persona.get("system_prompt"),
        persona.get("focus_areas"),
        persona.get("tone"),
        content,
        persona.get("reference_notes"),
        persona.get("output_requirements"),
        persona.get("examples"),
    )
    start = time.time()
    print(
        f"[review] Persona {persona['id']} timeout {settings.OPENAI_TIMEOUT_SECONDS}s",
        flush=True,
    )

    text = generate_completion(prompt)
    print(
        f"[review] {get_provider_name()} call took {time.time() - start:.2f}s",
        flush=True,
    )
    return parse_review_output(text, persona.get("output_requirements"))


def _failure_comment(message: str, spec: dict) -> ParsedComment:
    return ParsedComment(
        text=f"Review failed: {message}",
        output_metadata={
            "requirements": normalize_output_requirements(spec.get("output_requirements")),
            "violations": [VIOLATION_REVIEW_FAILED],
            "used_fallback": True,
            "truncated": False,
        },
    )


def build_prompt(
    name: str,
    description: str | None,
    system_prompt: str | None,
    focus_areas: list[str] | None,
    tone: str | None,
    content: str,
    reference_notes: str | None = None,
    output_requirements: dict | None = None,
    examples: list[str] | None = None,
) -> str:
    return build_review_prompt(
        name=name,
        description=description,
        system_prompt=system_prompt,
        focus_areas=focus_areas,
        tone=tone,
        content=content,
        reference_notes=reference_notes,
        output_requirements=output_requirements,
        examples=examples,
    )


def _review_document(spec: dict, content: str) -> list[ParsedComment]:
    # Publish only after every passage succeeds, including on manual retries.
    comments = []
    for start, end in review_ranges(content, settings.OPENAI_MAX_INPUT_CHARS):
        entries = generate_comments_for_spec(spec, content[start:end])
        for entry in _normalize_parsed_comments(entries, spec.get("output_requirements")):
            comments.append(replace(entry, source_start=start, source_end=end))
    return comments


def _normalize_output_metadata(
    output_metadata: dict | None,
    requirements: dict,
    *,
    default_violations: list[str] | None = None,
    default_used_fallback: bool = False,
) -> dict:
    return normalize_comment_output_metadata(
        output_metadata,
        requirements,
        default_violations=default_violations,
        default_used_fallback=default_used_fallback,
    )


def _normalize_parsed_comments(raw_comments: list[ParsedComment] | list[str], output_requirements: dict | None) -> list[ParsedComment]:
    if not raw_comments:
        return []
    normalized: list[ParsedComment] = []
    requirements = normalize_output_requirements(output_requirements)
    for entry in raw_comments:
        if isinstance(entry, ParsedComment):
            normalized.append(
                ParsedComment(
                    text=entry.text,
                    source_start=entry.source_start,
                    source_end=entry.source_end,
                    output_metadata=_normalize_output_metadata(
                        entry.output_metadata,
                        requirements,
                    ),
                )
            )
            continue
        normalized.append(
            ParsedComment(
                text=str(entry),
                output_metadata=_normalize_output_metadata(
                    None,
                    requirements,
                    default_violations=[VIOLATION_UNSTRUCTURED_OUTPUT],
                    default_used_fallback=True,
                ),
            )
        )
    return normalized


def persist_comments(
    db: Session,
    tenant_id: str,
    version_id: int,
    persona_id: int,
    review_job_id: int,
    comments: list[ParsedComment],
    content: str,
    *,
    commit: bool = True,
) -> None:
    for comment, excerpt, start, end, output_metadata in persist_comment_payloads(comments, content):
        db.add(
            models.Comment(
                tenant_id=tenant_id,
                document_version_id=version_id,
                review_job_id=review_job_id,
                persona_id=persona_id,
                text=comment,
                start_offset=start,
                end_offset=end,
                excerpt=excerpt,
                output_metadata=output_metadata or {},
            )
        )
    if commit:
        db.commit()
    else:
        db.flush()


class RetryConflict(ValueError):
    pass


def retry_failed_persona_in_job(
    review_job_id: int,
    tenant_id: str,
    persona_id: int,
) -> int | None:
    db = SessionLocal()
    previous_status = None
    try:
        job = (
            db.query(models.ReviewJob)
            .filter(
                models.ReviewJob.id == review_job_id,
                models.ReviewJob.tenant_id == tenant_id,
            )
            .first()
        )
        if not job:
            return None
        version = (
            db.query(models.DocumentVersion)
            .filter(
                models.DocumentVersion.id == job.document_version_id,
                models.DocumentVersion.tenant_id == tenant_id,
            )
            .first()
        )
        if not version:
            return None
        persona = (
            db.query(models.Persona)
            .filter(
                models.Persona.tenant_id == tenant_id,
                models.Persona.id == persona_id,
            )
            .first()
        )
        if not persona:
            return None

        failed_rows = db.query(models.Comment).filter(
            models.Comment.tenant_id == tenant_id,
            models.Comment.review_job_id == review_job_id,
            models.Comment.persona_id == persona_id,
            models.Comment.text.like("Review failed:%"),
        )
        terminal_status = job.status
        if terminal_status not in {"completed", "partial", "failed"}:
            raise RetryConflict("Wait for the current review attempt to finish.")
        claimed = db.query(models.ReviewJob).filter(
            models.ReviewJob.id == job.id,
            models.ReviewJob.tenant_id == tenant_id,
            models.ReviewJob.status == terminal_status,
            failed_rows.exists(),
        ).update({"status": "retrying", "status_message": f"Retrying {persona.name}. Attempt 1 of {MAX_REVIEW_ATTEMPTS}."},
                 synchronize_session=False)
        if not claimed:
            raise RetryConflict("This reviewer has no pending failure or a retry is already running.")
        db.commit()
        previous_status = terminal_status
        spec = build_persona_execution_spec(persona)
        for attempt in range(1, MAX_REVIEW_ATTEMPTS + 1):
            try:
                comments = _review_document(spec, version.content)
                succeeded = True
                break
            except Exception as exc:
                retryable, reason = review_error(exc)
                if retryable and attempt < MAX_REVIEW_ATTEMPTS:
                    job.status_message = f"Retrying {persona.name}. Attempt {attempt + 1} of {MAX_REVIEW_ATTEMPTS}."
                    db.commit()
                    time.sleep(REVIEW_BACKOFF_SECONDS[attempt - 1])
                    continue
                comments = [_failure_comment(f"{reason} ({attempt} of {MAX_REVIEW_ATTEMPTS} attempts used).", spec)]
                succeeded = False
                break

        if succeeded and job.input_prefix_chars is not None:
            job.input_prefix_chars = min(job.input_prefix_chars, len(version.content))
        failed_rows.delete(synchronize_session=False)
        persist_comments(
            db,
            tenant_id,
            version.id,
            persona.id,
            review_job_id,
            comments,
            version.content,
            commit=False,
        )

        job.quality_telemetry = _compute_review_job_quality_telemetry(
            db,
            tenant_id,
            review_job_id,
        )
        remaining = job.quality_telemetry["violation_count_by_type"].get(VIOLATION_REVIEW_FAILED, 0)
        if not remaining:
            job.status = "completed"
            job.status_message = "Review completed after a reviewer retry."
            job.status_message = coverage_warning(job.input_prefix_chars, len(version.content)) or job.status_message
        else:
            job.status = "partial" if succeeded or previous_status in {"completed", "partial"} else "failed"
            job.status_message = f"{remaining} reviewer(s) failed. See individual reviewer errors."
        job.completed_at = datetime.now(timezone.utc)
        db.commit()
        previous_status = None
        if job.status == "completed":
            _auto_trigger_meta_synthesis(db, tenant_id, review_job_id, version.id)
        return len(comments)
    finally:
        if previous_status is not None:
            db.rollback()
            job.status = previous_status
            job.status_message = "Reviewer retry interrupted. Retry again."
            db.commit()
        db.close()
