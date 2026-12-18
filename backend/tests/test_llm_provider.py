import pytest

from app.reviews import llm_provider


def test_provider_health_openai_missing_key(monkeypatch) -> None:
    monkeypatch.setattr(llm_provider.settings, "LLM_PROVIDER", "openai")
    monkeypatch.setattr(llm_provider.settings, "OPENAI_API_KEY", None)
    health = llm_provider.provider_health()
    assert health["provider"] == "openai"
    assert health["ok"] is False


def test_provider_health_openai_with_key(monkeypatch) -> None:
    monkeypatch.setattr(llm_provider.settings, "LLM_PROVIDER", "openai")
    monkeypatch.setattr(llm_provider.settings, "OPENAI_API_KEY", "x-test")
    health = llm_provider.provider_health()
    assert health["provider"] == "openai"
    assert health["ok"] is True


def test_generate_completion_bedrock_dispatch(monkeypatch) -> None:
    monkeypatch.setattr(llm_provider.settings, "LLM_PROVIDER", "bedrock")
    monkeypatch.setattr(llm_provider, "_generate_with_bedrock", lambda prompt: f"ok:{prompt}")
    assert llm_provider.generate_completion("hello") == "ok:hello"


def test_generate_completion_unsupported_provider_raises(monkeypatch) -> None:
    monkeypatch.setattr(llm_provider.settings, "LLM_PROVIDER", "unknown-provider")
    with pytest.raises(llm_provider.LLMProviderError) as exc:
        llm_provider.generate_completion("hello")
    assert "Unsupported LLM provider" in str(exc.value)


def test_generate_with_openai_wraps_provider_errors(monkeypatch) -> None:
    class _DummyOpenAIError(Exception):
        pass

    class _DummyClient:
        class responses:
            @staticmethod
            def create(**_kwargs):
                raise _DummyOpenAIError("provider down")

    monkeypatch.setattr(llm_provider, "OpenAIError", _DummyOpenAIError)
    monkeypatch.setattr(llm_provider, "get_openai_client", lambda: _DummyClient())

    with pytest.raises(llm_provider.LLMProviderError) as exc:
        llm_provider._generate_with_openai("prompt")
    assert "provider down" in str(exc.value)


def test_generate_with_bedrock_wraps_client_errors(monkeypatch) -> None:
    class _DummyClient:
        def converse(self, **_kwargs):
            raise RuntimeError("bedrock unavailable")

    class _DummySession:
        def client(self, *_args, **_kwargs):
            return _DummyClient()

        def get_credentials(self):
            return object()

    class _DummyBoto3:
        @staticmethod
        def Session(**_kwargs):
            return _DummySession()

    class _DummyBotoConfig:
        def __init__(self, **_kwargs):
            pass

    import builtins

    real_import = builtins.__import__

    def _fake_import(name, globals=None, locals=None, fromlist=(), level=0):  # noqa: ANN001
        if name == "boto3":
            return _DummyBoto3
        if name == "botocore.config":
            return type("_BC", (), {"Config": _DummyBotoConfig})
        return real_import(name, globals, locals, fromlist, level)

    monkeypatch.setattr(llm_provider.settings, "BEDROCK_MODEL_ID", "model")
    monkeypatch.setattr(builtins, "__import__", _fake_import)

    with pytest.raises(llm_provider.LLMProviderError) as exc:
        llm_provider._generate_with_bedrock("prompt")
    assert "bedrock unavailable" in str(exc.value)


@pytest.mark.parametrize(("status", "retryable"), [(403, False), (400, False), (408, True), (429, True), (503, True)])
def test_review_error_classifies_wrapped_provider_status_without_leaking_body(status, retryable):
    cause = RuntimeError("private provider response")
    cause.status_code = status
    error = llm_provider.LLMProviderError(str(cause))
    error.__cause__ = cause
    can_retry, message = llm_provider.review_error(error)
    assert can_retry is retryable
    assert "private" not in message


def test_incomplete_bedrock_key_pair_requires_setup(monkeypatch):
    monkeypatch.setattr(llm_provider.settings, "LLM_PROVIDER", "bedrock")
    monkeypatch.setattr(llm_provider.settings, "BEDROCK_AWS_ACCESS_KEY_ID", None)
    monkeypatch.setattr(llm_provider.settings, "BEDROCK_AWS_SECRET_ACCESS_KEY", "placeholder")
    assert llm_provider.provider_health()["setup_required"] is True


@pytest.mark.parametrize("provider", ["anthropic", "xai", "deepseek", "zai"])
def test_direct_provider_contract(provider, monkeypatch):
    import httpx

    monkeypatch.setattr(llm_provider.settings, "LLM_PROVIDER", provider)
    monkeypatch.setattr(llm_provider.settings, f"{provider.upper()}_API_KEY", "")
    assert llm_provider.provider_health()["setup_required"]
    monkeypatch.setattr(llm_provider.settings, f"{provider.upper()}_API_KEY", "provider-specific")
    monkeypatch.setattr(llm_provider.settings, f"{provider.upper()}_MODEL", "chosen-model")
    assert llm_provider.provider_health()["model"] == "chosen-model"
    assert llm_provider.provider_health()["ok"]

    def post(url, *, headers, json, timeout):
        assert url == llm_provider.PROVIDER_ENDPOINTS[provider]
        assert json["model"] == "chosen-model"
        assert json["messages"] == [{"role": "user", "content": "Review"}]
        assert timeout > 0
        if provider == "anthropic":
            assert headers == {"x-api-key": "provider-specific", "anthropic-version": "2023-06-01"}
            body = {"content": [{"type": "text", "text": "Feedback"}]}
        else:
            assert headers == {"Authorization": "Bearer provider-specific"}
            body = {"choices": [{"message": {"content": "Feedback"}}]}
        return httpx.Response(200, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(llm_provider.httpx, "post", post)
    assert llm_provider.generate_review_completion("Review") == "Feedback"
    assert llm_provider.generate_completion("Review") == "Feedback"
