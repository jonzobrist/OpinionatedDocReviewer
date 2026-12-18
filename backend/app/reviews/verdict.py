from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

import json
import logging
import re

from app.core.config import settings
from app.reviews.llm_provider import LLMProviderError, generate_completion

logger = logging.getLogger(__name__)
VALID_VERDICTS = {"clean", "review_needed", "problems"}
LLM_VERDICT_MAX_COMMENTS = 10
LLM_VERDICT_CONTENT_EXCERPT_CHARS = 1500


class VerdictComment(Protocol):
    content: str
    priority: str
    impact: str
    confidence: float


def _verdict_for_comments(comments: Sequence[VerdictComment]) -> str:
    if not comments:
        return "clean"
    severe_count = sum(1 for comment in comments if comment.priority in {"critical", "high"})
    if any(comment.priority == "critical" for comment in comments):
        return "problems"
    if severe_count >= 2:
        return "problems"
    if any(
        comment.priority == "high" and comment.impact == "high" and comment.confidence >= 0.75
        for comment in comments
    ):
        return "problems"
    return "review_needed"


def _llm_verdict_prompt(comments: Sequence[VerdictComment], content: str) -> str:
    """Build the synthesis prompt for the go/no-go verdict pass.

    The model sees: the top-N comments (priority + content), a short
    excerpt of the document text, and a strict JSON-only contract. The
    call is deliberately tiny — one sentence per directive, no sources,
    no schema metadata — so it fits a fast short-context completion and
    returns promptly even on large reviews.
    """
    excerpt = content.strip()[:LLM_VERDICT_CONTENT_EXCERPT_CHARS]
    compact = [
        {
            "priority": comment.priority,
            "impact": comment.impact,
            "content": comment.content,
        }
        for comment in comments[:LLM_VERDICT_MAX_COMMENTS]
    ]
    return (
        "You are the meta-reviewer's Adjudicator. Your job is to read "
        "reviewer concerns about a document and decide a single go/no-go "
        "verdict for the author.\n\n"
        "Document excerpt (truncated if long):\n"
        "---\n"
        f"{excerpt}\n"
        "---\n\n"
        "Reviewer concerns (top ranked):\n"
        f"{json.dumps(compact, indent=2)}\n\n"
        "Return ONLY a JSON object with these exact keys — no prose, no "
        "markdown, no commentary outside the JSON:\n"
        "{\n"
        '  "verdict": one of "clean" | "review_needed" | "problems",\n'
        '  "bottom_line": one sentence (under 25 words) stating your '
        "overall judgment in plain language,\n"
        '  "top_blockers": array of up to 3 short blocker strings '
        "(each under 15 words); empty array if the verdict is "
        '"clean" or there are no blockers.\n'
        "}\n\n"
        "Rules for verdict:\n"
        '- "clean" means no action needed; the document is ready.\n'
        '- "review_needed" means quality improvements are warranted '
        "but nothing blocks shipping.\n"
        '- "problems" means the document has at least one issue that '
        "should block shipping until addressed (factual error, "
        "security/compliance risk, broken claim, critical gap, etc.)."
    )


def _parse_llm_verdict_response(raw: str) -> dict | None:
    """Parse the LLM's JSON response into the verdict contract.

    Returns None when the response is unparseable or missing required
    fields; the caller falls back to the rule-based heuristic. We
    tolerate leading/trailing whitespace and an optional ```json fence
    since smaller models occasionally wrap despite the instructions.
    """
    text = raw.strip()
    if text.startswith("```"):
        # Strip an opening fence and optional language tag, plus a closing fence.
        text = re.sub(r"^```[a-zA-Z]*\n?", "", text)
        text = re.sub(r"\n?```\s*$", "", text)
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(parsed, dict):
        return None
    verdict = parsed.get("verdict")
    if not isinstance(verdict, str) or verdict not in VALID_VERDICTS:
        return None
    bottom_line = parsed.get("bottom_line")
    if not isinstance(bottom_line, str) or not bottom_line.strip():
        return None
    raw_blockers = parsed.get("top_blockers", [])
    if not isinstance(raw_blockers, list):
        return None
    top_blockers: list[str] = []
    for item in raw_blockers[:3]:
        if isinstance(item, str) and item.strip():
            top_blockers.append(item.strip())
    return {
        "verdict": verdict,
        "bottom_line": bottom_line.strip(),
        "top_blockers": top_blockers,
    }


def _synthesize_llm_verdict(
    comments: Sequence[VerdictComment], content: str
) -> dict | None:
    """Run the LLM verdict-synthesis pass; return None on any failure.

    Callers compose this with the rule-based helper: if this returns
    None the rule-based verdict still lights up the summary so the UI
    never shows a blank panel when the provider is unreachable.
    """
    if not comments:
        return None
    if not getattr(settings, "META_VERDICT_USE_LLM", True):
        return None
    try:
        raw = generate_completion(_llm_verdict_prompt(comments, content))
    except LLMProviderError as exc:
        logger.info("meta_llm_verdict_failed reason=provider_error detail=%s", exc)
        return None
    except Exception:
        logger.exception("meta_llm_verdict_failed reason=unexpected")
        return None
    parsed = _parse_llm_verdict_response(raw or "")
    if parsed is None:
        logger.info("meta_llm_verdict_failed reason=parse_error")
        return None
    return parsed


def rule_based_verdict(comments: Sequence[VerdictComment]) -> dict:
    return {
        "verdict": _verdict_for_comments(comments),
        "bottom_line": None,
        "top_blockers": [],
        "synthesized_by_llm": False,
    }


def generate_verdict(comments: Sequence[VerdictComment], content: str) -> dict:
    result = _synthesize_llm_verdict(comments, content)
    if result is None:
        return rule_based_verdict(comments)
    return {**result, "synthesized_by_llm": True}
