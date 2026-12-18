from __future__ import annotations

from typing import Any

import httpx
from openai import OpenAIError

from app.core.config import settings
from app.reviews.openai_client import get_openai_client


PROVIDER_ENDPOINTS = {
    "openai": "https://api.openai.com/v1/responses",
    "bedrock": "https://bedrock-runtime.{region}.amazonaws.com",
    "anthropic": "https://api.anthropic.com/v1/messages",
    "xai": "https://api.x.ai/v1/chat/completions",
    "deepseek": "https://api.deepseek.com/chat/completions",
    "zai": "https://api.z.ai/api/paas/v4/chat/completions",
}
DIRECT_PROVIDERS = {"anthropic", "xai", "deepseek", "zai"}


class LLMProviderError(RuntimeError):
    pass


def get_provider_name() -> str:
    return settings.LLM_PROVIDER.strip().lower()


def get_model_label() -> str:
    provider = get_provider_name()
    if provider == "bedrock":
        return settings.BEDROCK_MODEL_ID
    if provider in DIRECT_PROVIDERS:
        return getattr(settings, f"{provider.upper()}_MODEL")
    return settings.OPENAI_MODEL


def generate_completion(prompt: str) -> str:
    provider = get_provider_name()
    if provider == "openai":
        return _generate_with_openai(prompt)
    if provider == "bedrock":
        return _generate_with_bedrock(prompt)
    if provider in DIRECT_PROVIDERS:
        return _generate_direct(provider, prompt)
    raise LLMProviderError(f"Unsupported LLM provider: {settings.LLM_PROVIDER}")


def generate_embeddings(texts: list[str]) -> list[list[float]]:
    """Return one embedding vector per input text.

    Only the OpenAI provider is supported today; Bedrock raises
    LLMProviderError so callers can decide to fall back to non-embedding
    logic. Callers MUST handle this exception — embeddings are an
    optional optimization, not a hard dependency.
    """
    if not texts:
        return []
    provider = get_provider_name()
    if provider != "openai":
        raise LLMProviderError(
            f"Embeddings not supported for provider: {settings.LLM_PROVIDER}"
        )
    client = get_openai_client()
    try:
        response = client.embeddings.create(
            model=settings.OPENAI_EMBEDDING_MODEL,
            input=texts,
        )
    except OpenAIError as exc:
        raise LLMProviderError(str(exc)) from exc
    # OpenAI returns results in the same order as input but expose the
    # `index` field so we normalize to the input order explicitly.
    ordered: list[list[float]] = [[] for _ in texts]
    for item in response.data:
        if 0 <= item.index < len(ordered):
            ordered[item.index] = list(item.embedding)
    return ordered


def provider_health() -> dict[str, Any]:
    provider = get_provider_name()
    if provider == "openai" or provider in DIRECT_PROVIDERS:
        label = {"openai": "OpenAI", "anthropic": "Anthropic", "deepseek": "DeepSeek", "xai": "xAI", "zai": "Z.AI"}[provider]
        error = None
        if not (getattr(settings, f"{provider.upper()}_API_KEY") or "").strip():
            error = f"{label} API key is missing."
        elif not get_model_label().strip():
            error = f"{label} model is missing."
        return {
            "provider": provider,
            "setup_required": bool(error),
            "ok": not error,
            "error": error,
            "model": get_model_label(),
        }
    if provider == "bedrock":
        try:
            import boto3

            if not settings.BEDROCK_MODEL_ID.strip() or not settings.BEDROCK_REGION.strip():
                return {
                    "provider": "bedrock",
                    "ok": False,
                    "setup_required": True,
                    "error": "Bedrock needs a model ID and region.",
                    "model": settings.BEDROCK_MODEL_ID,
                }
            if bool(settings.BEDROCK_AWS_ACCESS_KEY_ID) != bool(settings.BEDROCK_AWS_SECRET_ACCESS_KEY):
                return {
                    "provider": "bedrock", "ok": False, "setup_required": True,
                    "error": "Enter both AWS access keys or clear both to use the AWS credential chain.",
                    "model": settings.BEDROCK_MODEL_ID,
                }
            session = _build_bedrock_session(boto3)
            if session.get_credentials() is None:
                return {
                    "provider": "bedrock",
                    "ok": False,
                    "setup_required": True,
                    "error": "AWS credentials not found for Bedrock",
                    "model": settings.BEDROCK_MODEL_ID,
                }
            return {
                "provider": "bedrock",
                "ok": True,
                "error": None,
                "model": settings.BEDROCK_MODEL_ID,
            }
        except Exception as exc:
            return {
                "provider": "bedrock",
                "ok": False,
                "error": str(exc),
                "model": settings.BEDROCK_MODEL_ID,
            }
    return {
        "provider": provider,
        "setup_required": True,
        "ok": False,
        "error": f"Unsupported LLM provider: {settings.LLM_PROVIDER}",
        "model": None,
    }


def _generate_direct(provider: str, prompt: str) -> str:
    key = getattr(settings, f"{provider.upper()}_API_KEY")
    if not key or not key.strip():
        raise LLMProviderError(f"{provider} API key is missing")
    payload = {
        "model": getattr(settings, f"{provider.upper()}_MODEL"),
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": settings.OPENAI_MAX_TOKENS,
    }
    if provider == "anthropic":
        headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
    else:
        headers = {"Authorization": f"Bearer {key}"}
        if provider in {"deepseek", "zai"}:
            payload["thinking"] = {"type": "disabled"}
    try:
        response = httpx.post(PROVIDER_ENDPOINTS[provider], headers=headers, json=payload,
                              timeout=settings.OPENAI_TIMEOUT_SECONDS)
        response.raise_for_status()
        data = response.json()
        if provider == "anthropic":
            result = "\n".join(block["text"] for block in data["content"] if block["type"] == "text")
        else:
            result = data["choices"][0]["message"]["content"]
        if isinstance(result, str) and result.strip():
            return result
    except (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError) as exc:
        raise LLMProviderError(f"{provider} completion failed") from exc
    raise LLMProviderError(f"{provider} returned no text")


def _generate_with_openai(prompt: str, *, single_attempt: bool = False) -> str:
    client = get_openai_client()
    if single_attempt:
        client = client.with_options(max_retries=0)
    try:
        response = client.responses.create(
            model=settings.OPENAI_MODEL,
            input=prompt,
            max_output_tokens=settings.OPENAI_MAX_TOKENS,
            temperature=settings.OPENAI_TEMPERATURE,
        )
        return response.output_text
    except OpenAIError as exc:
        raise LLMProviderError(str(exc)) from exc


def _build_bedrock_session(boto3_module):
    kwargs: dict[str, str] = {}
    if settings.BEDROCK_REGION:
        kwargs["region_name"] = settings.BEDROCK_REGION
    if settings.BEDROCK_AWS_ACCESS_KEY_ID:
        kwargs["aws_access_key_id"] = settings.BEDROCK_AWS_ACCESS_KEY_ID
    if settings.BEDROCK_AWS_SECRET_ACCESS_KEY:
        kwargs["aws_secret_access_key"] = settings.BEDROCK_AWS_SECRET_ACCESS_KEY
    if settings.BEDROCK_AWS_SESSION_TOKEN:
        kwargs["aws_session_token"] = settings.BEDROCK_AWS_SESSION_TOKEN
    return boto3_module.Session(**kwargs)


def _generate_with_bedrock(prompt: str, *, single_attempt: bool = False) -> str:
    try:
        import boto3
        from botocore.config import Config as BotoConfig
    except Exception as exc:
        raise LLMProviderError(f"boto3 is required for Bedrock: {exc}") from exc

    session = _build_bedrock_session(boto3)
    client = session.client(
        "bedrock-runtime",
        config=BotoConfig(
            connect_timeout=settings.OPENAI_TIMEOUT_SECONDS,
            read_timeout=settings.OPENAI_TIMEOUT_SECONDS,
            **({"retries": {"total_max_attempts": 1}} if single_attempt else {}),
        ),
    )
    try:
        response = client.converse(
            modelId=settings.BEDROCK_MODEL_ID,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "text": prompt,
                        }
                    ],
                }
            ],
            inferenceConfig={
                "maxTokens": settings.OPENAI_MAX_TOKENS,
                "temperature": settings.OPENAI_TEMPERATURE,
            },
        )
    except Exception as exc:
        raise LLMProviderError(str(exc)) from exc

    message = (response.get("output") or {}).get("message") or {}
    content = message.get("content") or []
    text_chunks = [item.get("text", "") for item in content if isinstance(item, dict)]
    text = "\n".join(chunk for chunk in text_chunks if chunk).strip()
    if not text:
        raise LLMProviderError("Bedrock returned no text output")
    return text


def generate_review_completion(prompt: str) -> str:
    """The reviewer worker owns retries for these requests."""
    provider = get_provider_name()
    if provider == "openai":
        return _generate_with_openai(prompt, single_attempt=True)
    if provider == "bedrock":
        return _generate_with_bedrock(prompt, single_attempt=True)
    if provider in DIRECT_PROVIDERS:
        return _generate_direct(provider, prompt)
    raise LLMProviderError("Unsupported LLM provider")


def review_error(exc: Exception) -> tuple[bool, str]:
    """Classify transport failures without putting provider response bodies in documents."""
    from openai import APIConnectionError, APITimeoutError
    from botocore.exceptions import ConnectionError as AWSConnectionError, ReadTimeoutError

    cause = exc.__cause__ if isinstance(exc, LLMProviderError) and exc.__cause__ else exc
    response = getattr(cause, "response", None)
    aws_code = response.get("Error", {}).get("Code") if isinstance(response, dict) else None
    status = getattr(cause, "status_code", None)
    if isinstance(response, httpx.Response):
        status = response.status_code
    if isinstance(response, dict):
        status = response.get("ResponseMetadata", {}).get("HTTPStatusCode")
    if isinstance(cause, (TimeoutError, APITimeoutError, ReadTimeoutError, httpx.TimeoutException)) or status == 408 or aws_code == "ModelTimeoutException":
        return True, "The provider timed out"
    if status == 429 or aws_code in {"ThrottlingException", "ModelNotReadyException", "TooManyRequestsException"}:
        return True, "The provider rate-limited the request"
    if isinstance(cause, (ConnectionError, APIConnectionError, AWSConnectionError, httpx.NetworkError)) or (
        isinstance(status, int) and 500 <= status < 600
    ):
        return True, "The provider was temporarily unavailable"
    if status in (401, 403):
        return False, "The provider denied access. Check credentials and model permissions"
    return False, "The review request failed. Check the provider configuration and worker logs"
