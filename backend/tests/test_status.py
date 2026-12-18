from fastapi.testclient import TestClient


def test_status_endpoint(client: TestClient) -> None:
    resp = client.get("/api/status")
    assert resp.status_code == 200
    data = resp.json()
    assert "redis" in data
    assert "llm" in data
    assert "openai" in data
    assert "doc_repo_enabled" in data


def test_status_reports_missing_oidc_issuer_without_authentication(client, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "AUTH_MODE", "oidc")
    monkeypatch.setattr(settings, "OIDC_ISSUER_URL", None)
    assert client.get("/api/status").json()["auth"]["oidc_issuer_missing"] is True
    monkeypatch.setattr(settings, "OIDC_ISSUER_URL", "https://identity.example")
    assert client.get("/api/status").json()["auth"]["oidc_issuer_missing"] is False
