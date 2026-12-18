from pathlib import Path

import pytest

from app.core.config import settings


def test_document_and_versions_crud(client) -> None:
    headers = {"X-Tenant-Id": "tenant-a"}

    doc_payload = {"title": "Product Requirements v1"}
    create_doc = client.post("/api/documents", json=doc_payload, headers=headers)
    assert create_doc.status_code == 201
    document = create_doc.json()

    list_docs = client.get("/api/documents", headers=headers)
    assert list_docs.status_code == 200
    assert len(list_docs.json()) == 1

    doc_id = document["id"]
    get_doc = client.get(f"/api/documents/{doc_id}", headers=headers)
    assert get_doc.status_code == 200
    assert get_doc.json()["title"] == "Product Requirements v1"

    patch_doc = client.patch(
        f"/api/documents/{doc_id}", json={"title": "PRD v2"}, headers=headers
    )
    assert patch_doc.status_code == 200
    assert patch_doc.json()["title"] == "PRD v2"

    version_payload = {"version_label": "v1", "content": "Initial content"}
    create_version = client.post(
        f"/api/documents/{doc_id}/versions",
        json=version_payload,
        headers=headers,
    )
    assert create_version.status_code == 201
    version = create_version.json()

    library_resp = client.get("/api/documents/library", headers=headers)
    assert library_resp.status_code == 200
    library_items = library_resp.json()
    assert len(library_items) == 1
    entry = library_items[0]
    assert entry["latest_version_id"] == version["id"]
    assert entry["needs_review"] is True
    assert entry["is_archived"] is False

    list_versions = client.get(f"/api/documents/{doc_id}/versions", headers=headers)
    assert list_versions.status_code == 200
    assert len(list_versions.json()) == 1

    archive_resp = client.post(
        f"/api/documents/{doc_id}/archive",
        json={"archived": True},
        headers=headers,
    )
    assert archive_resp.status_code == 200
    assert archive_resp.json()["is_archived"] is True

    list_docs_after_archive = client.get("/api/documents", headers=headers)
    assert list_docs_after_archive.status_code == 200
    assert len(list_docs_after_archive.json()) == 0

    archived_library_resp = client.get("/api/documents/library", headers=headers)
    assert archived_library_resp.status_code == 200
    assert len(archived_library_resp.json()) == 1
    assert archived_library_resp.json()[0]["is_archived"] is True

    restore_resp = client.post(f"/api/documents/{doc_id}/restore", headers=headers)
    assert restore_resp.status_code == 200
    assert restore_resp.json()["is_archived"] is False

    version_id = version["id"]
    get_version = client.get(f"/api/documents/versions/{version_id}", headers=headers)
    assert get_version.status_code == 200
    assert get_version.json()["version_label"] == "v1"

    delete_doc = client.delete(f"/api/documents/{doc_id}", headers=headers)
    assert delete_doc.status_code == 204

    get_missing = client.get(f"/api/documents/{doc_id}", headers=headers)
    assert get_missing.status_code == 404


def test_delete_document_removes_git_repo_and_prevents_id_reuse(
    client, tmp_path, monkeypatch
) -> None:
    """Regression: deleting a document must (a) clean the git-backed
    history directory and (b) not leak that history to a subsequently
    created document. Previously the doc-repos/<tenant>/doc-<id>
    directory persisted after delete, and SQLite rowid reuse could give
    a new document the same id, inheriting the old history plus any
    in-flight comments.
    """
    monkeypatch.setattr(settings, "DOC_REPO_ROOT", str(tmp_path / "doc-repos"))
    monkeypatch.setattr(settings, "DOC_REPO_ENABLED", True)

    headers = {"X-Tenant-Id": "tenant-reuse"}

    doc_a = client.post("/api/documents", json={"title": "Doc A"}, headers=headers).json()
    version_a = client.post(
        f"/api/documents/{doc_a['id']}/versions",
        json={"version_label": "v1", "content": "Alpha content"},
        headers=headers,
    )
    assert version_a.status_code == 201

    repo_a_path = Path(settings.DOC_REPO_ROOT) / "tenant-reuse" / f"doc-{doc_a['id']}"
    assert repo_a_path.exists(), "repo should be created for doc A"
    assert (repo_a_path / ".git").exists()

    delete_resp = client.delete(f"/api/documents/{doc_a['id']}", headers=headers)
    assert delete_resp.status_code == 204
    assert not repo_a_path.exists(), "git repo must be removed on delete"

    doc_b = client.post("/api/documents", json={"title": "Doc B"}, headers=headers).json()
    assert doc_b["id"] != doc_a["id"], (
        "SQLite AUTOINCREMENT must prevent id reuse across deletes"
    )

    version_b = client.post(
        f"/api/documents/{doc_b['id']}/versions",
        json={"version_label": "v1", "content": "Beta content"},
        headers=headers,
    )
    assert version_b.status_code == 201

    repo_b_path = Path(settings.DOC_REPO_ROOT) / "tenant-reuse" / f"doc-{doc_b['id']}"
    commits = [p for p in repo_b_path.glob(".git/refs/heads/*") if p.is_file()]
    assert commits, "doc B must have its own fresh git history"


def test_document_version_content_size_limit(client) -> None:
    headers = {"X-Tenant-Id": "tenant-limit"}
    doc = client.post("/api/documents", json={"title": "Small doc"}, headers=headers).json()
    oversize = "x" * (settings.DOC_MAX_CHARS + 1)
    response = client.post(
        f"/api/documents/{doc['id']}/versions",
        json={"version_label": "v1", "content": oversize},
        headers=headers,
    )
    assert response.status_code == 422


@pytest.mark.parametrize("legacy", [False, True])
def test_import_review_bundle_restores_comments_and_meta(client, monkeypatch, legacy) -> None:
    headers = {"X-Tenant-Id": "tenant-import"}
    bundle_payload = {
        "schema_version": "odr.review-bundle.v2",
        "document": {"title": "Imported Bundle Doc"},
        "version": {"version_label": "Imported v1", "content": "Alpha beta gamma delta"},
        "review_job": {
            "status": "completed",
            "trigger": "import",
            "provider": "openai",
            "model": "gpt-4o-mini",
            "quality_telemetry": {"total_comments": 1},
        },
        "personas": [
            {
                "id": 99,
                "name": "Bundle Persona",
                "description": "from bundle",
                "system_prompt": "review",
                "focus_areas": ["clarity"],
                "tone": "direct",
                "output_requirements": {"format": "bullet_list"},
                "examples": [],
                "sort_order": 10,
                "color_theme": "#1d8a7a",
                "is_active": True,
            }
        ],
        "comments": [
            {
                "id": 1001,
                "persona_id": 99,
                "persona_name": "Bundle Persona",
                "text": "Clarify opening",
                "start_offset": 0,
                "end_offset": 5,
                "excerpt": "Alpha",
                "output_metadata": {"severity": "low"},
            }
        ],
        "meta_review_run": {
            "status": "completed",
            "is_synthesized": True,
            "provider": "openai",
            "model": "gpt-4o-mini",
            "summary": {
                "verdict": "problems",
                "bottom_line": "Rework the opening.",
                "top_blockers": ["Missing context"],
                "synthesized_by_llm": True,
                "attention_points": [
                    {
                        "meta_comment_id": 1,
                        "location": "Paragraph 1",
                        "reason": "Tighten intro",
                        "priority": "medium",
                        "start_offset": 0,
                        "end_offset": 5,
                        "source_comment_ids": [1001],
                    }
                ],
                "clean_sections": [],
                "clean_statement": "No section is clean enough to skip yet.",
            },
            "comments": [
                {
                    "content": "Tighten intro",
                    "category": "clarity",
                    "priority": "medium",
                    "start_offset": 0,
                    "end_offset": 5,
                    "order_index": 0,
                    "is_unsynthesized": False,
                    "sources": [
                        {
                            "comment_id": 1001,
                            "reviewer_name": "Bundle Persona",
                            "reviewer_id": 99,
                            "original_comment_text": "Clarify opening",
                        }
                    ],
                }
            ],
        },
    }

    if legacy:
        for key in ("bottom_line", "top_blockers", "synthesized_by_llm"):
            del bundle_payload["meta_review_run"]["summary"][key]
    monkeypatch.setattr(settings, "META_VERDICT_USE_LLM", True)
    monkeypatch.setattr(
        "app.reviews.verdict.generate_completion",
        lambda _: pytest.fail("Import and reopen must be inference-free"),
    )
    import_resp = client.post("/api/documents/import-bundle", json=bundle_payload, headers=headers)
    assert import_resp.status_code == 201
    result = import_resp.json()
    assert result["comments_imported"] == 1
    assert result["meta_comments_imported"] == 1

    jobs_resp = client.get(
        f"/api/review-jobs?document_version_id={result['version_id']}",
        headers=headers,
    )
    assert jobs_resp.status_code == 200
    jobs = jobs_resp.json()
    assert len(jobs) == 1
    telemetry = jobs[0]["quality_telemetry"]
    assert telemetry["total_comments"] == 1
    assert telemetry["fallback_count"] == 0
    assert telemetry["truncated_count"] == 0

    library_resp = client.get("/api/documents/library", headers=headers)
    assert library_resp.status_code == 200
    assert any(item["id"] == result["document_id"] for item in library_resp.json())

    comments_resp = client.get(
        f"/api/comments?document_version_id={result['version_id']}&review_job_id={result['review_job_id']}",
        headers=headers,
    )
    assert comments_resp.status_code == 200
    comments = comments_resp.json()
    assert len(comments) == 1
    assert comments[0]["text"] == "Clarify opening"

    meta_resp = client.get(
        f"/api/meta-reviews/latest?document_version_id={result['version_id']}&review_job_id={result['review_job_id']}",
        headers=headers,
    )
    assert meta_resp.status_code == 200
    meta = meta_resp.json()
    assert meta["summary"]["verdict"] == ("review_needed" if legacy else "problems")
    assert meta["summary"]["bottom_line"] == (None if legacy else "Rework the opening.")
    assert meta["summary"]["top_blockers"] == ([] if legacy else ["Missing context"])
    assert meta["summary"]["synthesized_by_llm"] == (not legacy)
    assert len(meta["comments"]) == 1
    assert meta["comments"][0]["sources"][0]["reviewer_name"] == "Bundle Persona"
