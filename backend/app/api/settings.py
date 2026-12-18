from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import get_tenant_id, require_admin_user
from app.core.config import save_config_values, settings
from app.reviews.llm_provider import PROVIDER_ENDPOINTS
from app.schemas.settings import SystemConfigRead, SystemConfigUpdate

router = APIRouter(
    prefix="/settings",
    tags=["settings"],
    dependencies=[Depends(require_admin_user)],
)


def _bool_set(value: str | None) -> bool:
    return bool(value and value.strip())


def _read_settings() -> SystemConfigRead:
    return SystemConfigRead(
        provider_endpoints=PROVIDER_ENDPOINTS,
        anthropic_model=settings.ANTHROPIC_MODEL,
        anthropic_api_key_set=_bool_set(settings.ANTHROPIC_API_KEY),
        xai_model=settings.XAI_MODEL,
        xai_api_key_set=_bool_set(settings.XAI_API_KEY),
        deepseek_model=settings.DEEPSEEK_MODEL,
        deepseek_api_key_set=_bool_set(settings.DEEPSEEK_API_KEY),
        zai_model=settings.ZAI_MODEL,
        zai_api_key_set=_bool_set(settings.ZAI_API_KEY),
        llm_provider=settings.LLM_PROVIDER,
        openai_model=settings.OPENAI_MODEL,
        openai_max_tokens=settings.OPENAI_MAX_TOKENS,
        openai_temperature=settings.OPENAI_TEMPERATURE,
        openai_timeout_seconds=settings.OPENAI_TIMEOUT_SECONDS,
        bedrock_model_id=settings.BEDROCK_MODEL_ID,
        bedrock_region=settings.BEDROCK_REGION,
        review_inline=settings.REVIEW_INLINE,
        redis_url=settings.REDIS_URL,
        review_queue_name=settings.REVIEW_QUEUE_NAME,
        doc_repo_enabled=settings.DOC_REPO_ENABLED,
        doc_repo_root=settings.DOC_REPO_ROOT,
        cors_allow_origins=settings.CORS_ALLOW_ORIGINS,
        cors_allow_origin_regex=settings.CORS_ALLOW_ORIGIN_REGEX,
        cors_allow_credentials=settings.CORS_ALLOW_CREDENTIALS,
        cors_allow_methods=settings.CORS_ALLOW_METHODS,
        cors_allow_headers=settings.CORS_ALLOW_HEADERS,
        cors_max_age=settings.CORS_MAX_AGE,
        meta_agent_name=settings.META_AGENT_NAME,
        meta_agent_description=settings.META_AGENT_DESCRIPTION,
        meta_agent_system_prompt=settings.META_AGENT_SYSTEM_PROMPT,
        meta_agent_focus_areas=settings.META_AGENT_FOCUS_AREAS,
        meta_agent_tone=settings.META_AGENT_TONE,
        meta_agent_reference_notes=settings.META_AGENT_REFERENCE_NOTES,
        meta_agent_output_format=settings.META_AGENT_OUTPUT_FORMAT,
        meta_agent_output_max_bullets=settings.META_AGENT_OUTPUT_MAX_BULLETS,
        meta_agent_output_require_quote_excerpt=settings.META_AGENT_OUTPUT_REQUIRE_QUOTE_EXCERPT,
        meta_agent_output_require_actionable=settings.META_AGENT_OUTPUT_REQUIRE_ACTIONABLE,
        meta_agent_output_include_severity=settings.META_AGENT_OUTPUT_INCLUDE_SEVERITY,
        meta_agent_examples=settings.META_AGENT_EXAMPLES,
        meta_max_directives_per_group=settings.META_MAX_DIRECTIVES_PER_GROUP,
        meta_global_dedupe_threshold=settings.META_GLOBAL_DEDUPE_THRESHOLD,
        openai_api_key_set=_bool_set(settings.OPENAI_API_KEY),
        bedrock_access_key_set=_bool_set(settings.BEDROCK_AWS_ACCESS_KEY_ID),
        bedrock_secret_key_set=_bool_set(settings.BEDROCK_AWS_SECRET_ACCESS_KEY),
        bedrock_session_token_set=_bool_set(settings.BEDROCK_AWS_SESSION_TOKEN),
    )


@router.get("", response_model=SystemConfigRead)
def get_settings(_: str = Depends(get_tenant_id)) -> SystemConfigRead:
    return _read_settings()


@router.put("", response_model=SystemConfigRead)
def update_settings(payload: SystemConfigUpdate, _: str = Depends(get_tenant_id)) -> SystemConfigRead:
    optional_strings = {
        "ANTHROPIC_API_KEY", "XAI_API_KEY", "DEEPSEEK_API_KEY", "ZAI_API_KEY",
        "OPENAI_API_KEY", "BEDROCK_AWS_ACCESS_KEY_ID", "BEDROCK_AWS_SECRET_ACCESS_KEY",
        "BEDROCK_AWS_SESSION_TOKEN", "CORS_ALLOW_ORIGIN_REGEX", "META_AGENT_REFERENCE_NOTES",
    }
    updates = {}
    for field, value in payload.model_dump(exclude_none=True).items():
        name = field.upper()
        updates[name] = value.strip() if name in optional_strings else value
    for optional in ("CORS_ALLOW_ORIGIN_REGEX", "META_AGENT_REFERENCE_NOTES"):
        updates.setdefault(optional, "")
    save_config_values(updates)
    for name, value in updates.items():
        setattr(settings, name, None if name in optional_strings and not value else value)
    return _read_settings()
