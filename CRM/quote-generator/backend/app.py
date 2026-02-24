from __future__ import annotations

import io
import json
import os
import re
import ssl
import subprocess
import tempfile
import time
import uuid
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict

from flask import Flask, jsonify, request, send_file, send_from_directory

from doc_builder import build_quote_docx

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
STATE_PATH = DATA_DIR / "state.json"
FRONTEND_DIR = ROOT_DIR / "frontend"
DEFAULT_MAC_CA_BUNDLE = Path("/etc/ssl/cert.pem")
APP_BUILD_ID = "2026-02-17-pro-v6"

DATA_DIR.mkdir(parents=True, exist_ok=True)
WORD_IMPORT_EXTENSIONS = {".doc", ".docx"}
DEFAULT_AI_GUIDANCE = (
    "Tone: polished UK business English, concise and professional.\n"
    "Prioritise: clear scope, deliverables, assumptions, exclusions, and timeline.\n"
    "Avoid vague language and repetition.\n"
    "Make text client-ready with minimal editing needed."
)


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def _default_text_blocks() -> list[dict[str, Any]]:
    return [
        {
            "id": _new_id("txt"),
            "name": "Pressure Test Proposal",
            "heading": "PROPOSAL",
            "body": (
                "To design and manufacture a pressure test system to test your [Component]. "
                "This system will be based on our standard FLS3000 unit with dedicated tooling."
            ),
            "category": "pressure-test",
        },
        {
            "id": _new_id("txt"),
            "name": "Laser Marking Summary",
            "heading": "LASER MARKING",
            "body": (
                "System includes an integrated laser marking station with recipe-driven control "
                "and traceability logging for each [Component]."
            ),
            "category": "laser-marking",
        },
        {
            "id": _new_id("txt"),
            "name": "Project Management",
            "heading": "PROJECT MANAGEMENT",
            "body": (
                "A project milestone plan will be issued within one week of order placement and "
                "updated weekly."
            ),
            "category": "project",
        },
        {
            "id": _new_id("txt"),
            "name": "Warranty",
            "heading": "WARRANTY",
            "body": "This system is supplied with a 12-month warranty from date of delivery.",
            "category": "warranty",
        },
    ]


def _default_quote() -> dict[str, Any]:
    return {
        "id": _new_id("quote"),
        "quoteName": "New quotation",
        "includeHeaderPage": True,
        "quoteNo": "",
        "quoteDate": "",
        "reference": "",
        "component": "",
        "project": "",
        "clientId": "",
        "companyId": "",
        "manualClientName": "",
        "manualCompanyName": "",
        "manualAddress": "",
        "preparedBy": "",
        "preparedByEmail": "",
        "preparedByPhone": "",
        "vatMode": "exclusive",
        "headerPageText": "",
        "coverNote": "",
        "introText": "",
        "companyLogoData": "",
        "companyLogoWidthPercent": 28,
        "sections": [
            {
                "id": _new_id("sec"),
                "heading": "TECHNICAL DETAILS",
                "body": "",
                "imageData": "",
                "imageWidthPercent": 65,
            }
        ],
        "priceItems": [
            {
                "id": _new_id("price"),
                "quantity": 1,
                "description": "Standard FLS 3000 Leak Test System",
                "unitPrice": 0,
            }
        ],
        "optionalExtrasText": "",
        "termsText": "",
        "assumptions": [],
        "footerNote": "",
        "customPlaceholders": [],
    }


def default_state() -> dict[str, Any]:
    return {
        "settings": {
            "openaiApiKey": "",
            "openaiModel": "gpt-4.1-mini",
            "aiPrompt": DEFAULT_AI_GUIDANCE,
            "aiChatDraft": "",
            "aiChatMessages": [],
            "aiReviewResult": None,
            "aiTargetSectionId": "",
            "defaultPreparedBy": "",
            "defaultPreparedByEmail": "",
            "defaultPreparedByPhone": "",
            "defaultCompanyName": "",
        },
        "crm": {
            "companies": [],
            "clients": [],
        },
        "textBlocks": _default_text_blocks(),
        "quoteTemplates": [],
        "activeQuote": _default_quote(),
    }


def _deep_merge(base: Any, override: Any) -> Any:
    if isinstance(base, dict) and isinstance(override, dict):
        merged: dict[str, Any] = dict(base)
        for key, value in override.items():
            merged[key] = _deep_merge(base.get(key), value)
        return merged
    return override if override is not None else base


def load_state() -> dict[str, Any]:
    baseline = default_state()
    if not STATE_PATH.exists():
        return baseline

    try:
        loaded = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return baseline

    if not isinstance(loaded, dict):
        return baseline

    return _deep_merge(baseline, loaded)


def save_state(payload: dict[str, Any]) -> None:
    STATE_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _extract_text_from_word_file(file_path: Path) -> str:
    try:
        result = subprocess.run(
            ["textutil", "-convert", "txt", "-stdout", str(file_path)],
            check=True,
            capture_output=True,
            text=True,
        )
    except FileNotFoundError as exc:
        raise ValueError("textutil is not available on this system.") from exc
    except subprocess.CalledProcessError as exc:
        message = (exc.stderr or "").strip() or "Unable to parse this Word file."
        raise ValueError(message) from exc

    text = result.stdout or ""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\x0c", "\n")
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _suggest_heading_from_text(text: str, file_name: str) -> str:
    for line in text.splitlines():
        candidate = line.strip().strip(":")
        if len(candidate) < 3:
            continue
        return candidate[:80].upper()

    stem = Path(file_name).stem if file_name else "Imported section"
    stem = re.sub(r"[_-]+", " ", stem).strip()
    return (stem or "Imported section")[:80].upper()


def _extract_output_text(response_payload: dict[str, Any]) -> str:
    direct = response_payload.get("output_text")
    if isinstance(direct, str) and direct.strip():
        return direct.strip()

    collected: list[str] = []
    output_items = response_payload.get("output")
    if isinstance(output_items, list):
        for item in output_items:
            if not isinstance(item, dict):
                continue
            content = item.get("content")
            if not isinstance(content, list):
                continue
            for part in content:
                if not isinstance(part, dict):
                    continue
                part_text = part.get("text")
                if isinstance(part_text, str) and part_text.strip():
                    collected.append(part_text.strip())

    return "\n\n".join(collected).strip()


def _build_tls_context() -> ssl.SSLContext:
    # 1) Explicit CA bundle path wins.
    custom_bundle = os.environ.get("QUOTE_GENERATOR_CA_BUNDLE", "").strip()
    if custom_bundle:
        ca_path = Path(custom_bundle).expanduser()
        if not ca_path.exists():
            raise ValueError(f"QUOTE_GENERATOR_CA_BUNDLE path does not exist: {ca_path}")
        return ssl.create_default_context(cafile=str(ca_path))

    # 2) Prefer certifi if available.
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        pass

    # 3) macOS/system fallback used by many local Python installs.
    if DEFAULT_MAC_CA_BUNDLE.exists():
        return ssl.create_default_context(cafile=str(DEFAULT_MAC_CA_BUNDLE))

    # 4) Final fallback to Python defaults.
    return ssl.create_default_context()


def _to_human_ssl_error(exc: urllib.error.URLError) -> str:
    reason = exc.reason
    reason_text = str(reason)
    if "CERTIFICATE_VERIFY_FAILED" in reason_text or "certificate verify failed" in reason_text.lower():
        return (
            "Unable to verify SSL certificate for OpenAI API. "
            "Install a CA bundle (recommended: `python3 -m pip install certifi`) "
            "or set QUOTE_GENERATOR_CA_BUNDLE to a valid certificate bundle file."
        )
    return f"Unable to reach OpenAI API: {reason_text}"


def _to_human_http_error(status_code: int, raw_body: str) -> str:
    message = raw_body.strip()
    error_code = ""
    error_type = ""

    try:
        parsed = json.loads(raw_body)
        if isinstance(parsed, dict):
            error_obj = parsed.get("error")
            if isinstance(error_obj, dict):
                message = str(error_obj.get("message") or message).strip()
                error_code = str(error_obj.get("code") or "").strip().lower()
                error_type = str(error_obj.get("type") or "").strip().lower()
    except Exception:
        pass

    if status_code == 429 and (error_code == "insufficient_quota" or error_type == "insufficient_quota"):
        return (
            "OpenAI API quota exceeded for this API key. Add credits/billing at "
            "https://platform.openai.com/settings/organization/billing and retry. "
            "Note: ChatGPT subscription does not include API credits."
        )

    if error_code == "invalid_api_key":
        return "OpenAI API key is invalid. Create a new key at https://platform.openai.com/api-keys and retry."

    if error_code == "model_not_found":
        return "Selected model is not available to this API key/project. Choose a different model and retry."

    return f"OpenAI API request failed ({status_code}): {message}"


def call_openai(
    api_key: str,
    model: str,
    mode: str,
    prompt: str,
    section_heading: str,
    section_body: str,
    quote_context: dict[str, Any],
) -> str:
    system_prompt = (
        "You are a senior proposal writer for industrial engineering quotations. "
        "Write in polished UK business English with a confident, professional tone. "
        "Keep content client-ready, specific, technically credible, and commercially clear. "
        "Prefer concrete deliverables, assumptions, exclusions, and measurable outcomes. "
        "Avoid hype, repetition, and vague claims. "
        "If the sign-off/prepared-by person is Mark Fisher, the company should be Fisher Leak Systems."
    )

    context_text = json.dumps(quote_context, ensure_ascii=False)
    user_prompt = (
        f"Mode: {mode}\n"
        f"Section heading: {section_heading}\n"
        f"Current section body: {section_body}\n"
        f"User prompt: {prompt}\n"
        f"Quote context JSON: {context_text}\n"
        "Return only the final section text without extra commentary."
    )

    payload = {
        "model": model or "gpt-4.1-mini",
        "input": [
            {
                "role": "system",
                "content": [{"type": "input_text", "text": system_prompt}],
            },
            {
                "role": "user",
                "content": [{"type": "input_text", "text": user_prompt}],
            },
        ],
    }

    body = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )

    tls_context = _build_tls_context()

    try:
        with urllib.request.urlopen(req, timeout=60, context=tls_context) as response:
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise ValueError(_to_human_http_error(exc.code, body)) from exc
    except urllib.error.URLError as exc:
        raise ValueError(_to_human_ssl_error(exc)) from exc

    parsed = json.loads(raw)
    output_text = _extract_output_text(parsed)
    if not output_text:
        raise ValueError("OpenAI returned no text output.")
    return output_text


def call_openai_chat(
    api_key: str,
    model: str,
    messages: list[dict[str, Any]],
    prompt_guidance: str,
    quote_context: dict[str, Any],
) -> str:
    base_system_prompt = (
        "You are a professional quotation-writing assistant for engineering proposals. "
        "Write in polished UK business English suitable for client delivery. "
        "Prioritise clarity, technical credibility, and commercial precision. "
        "Use concise structure with short headings and bullet points when helpful. "
        "If the user asks to review a quote, provide an overall assessment, prioritized recommendations, "
        "and concrete rewrite-ready text for sections or terms. "
        "If the sign-off/prepared-by person is Mark Fisher, the company should be Fisher Leak Systems."
    )

    extra_parts: list[str] = []
    guidance = prompt_guidance.strip()
    if guidance:
        extra_parts.append(f"User guidance: {guidance}")
    if quote_context:
        extra_parts.append(f"Quote context JSON: {json.dumps(quote_context, ensure_ascii=False)}")

    if extra_parts:
        system_prompt = f"{base_system_prompt}\n\n" + "\n".join(extra_parts)
    else:
        system_prompt = base_system_prompt

    input_items: list[dict[str, Any]] = [
        {
            "role": "system",
            "content": [{"type": "input_text", "text": system_prompt}],
        }
    ]

    for raw_message in messages[-24:]:
        if not isinstance(raw_message, dict):
            continue
        role = str(raw_message.get("role", "")).strip().lower()
        if role not in {"user", "assistant"}:
            continue
        text = str(raw_message.get("content", "")).strip()
        if not text:
            continue
        input_items.append(
            {
                "role": role,
                "content": [{"type": "input_text", "text": text}],
            }
        )

    if len(input_items) == 1:
        raise ValueError("No user message was provided.")

    payload = {
        "model": model or "gpt-4.1-mini",
        "input": input_items,
    }

    body = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )

    tls_context = _build_tls_context()

    try:
        with urllib.request.urlopen(req, timeout=90, context=tls_context) as response:
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise ValueError(_to_human_http_error(exc.code, body)) from exc
    except urllib.error.URLError as exc:
        raise ValueError(_to_human_ssl_error(exc)) from exc

    parsed = json.loads(raw)
    output_text = _extract_output_text(parsed)
    if not output_text:
        raise ValueError("OpenAI returned no text output.")
    return output_text


def _extract_json_object_from_text(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("OpenAI returned empty review output.")

    # Remove markdown fences if present.
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
        text = text.strip()

    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass

    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("AI review did not return valid JSON.")

    candidate = text[start : end + 1]
    try:
        parsed = json.loads(candidate)
    except Exception as exc:
        raise ValueError("AI review JSON could not be parsed.") from exc
    if not isinstance(parsed, dict):
        raise ValueError("AI review JSON root must be an object.")
    return parsed


def _as_text_list(value: Any, max_items: int = 20) -> list[str]:
    if not isinstance(value, list):
        return []
    normalized: list[str] = []
    for item in value[:max_items]:
        line = str(item).strip()
        if line:
            normalized.append(line)
    return normalized


def _normalize_review_payload(raw: dict[str, Any], section_ids: set[str]) -> dict[str, Any]:
    summary = str(raw.get("summary", "")).strip()
    recommendations = _as_text_list(raw.get("recommendations"), max_items=20)
    pricing_feedback = _as_text_list(raw.get("pricing_feedback"), max_items=20)
    assumptions_additions = _as_text_list(raw.get("assumptions_additions"), max_items=20)
    terms_update = str(raw.get("terms_update", "")).strip()

    section_updates: list[dict[str, str]] = []
    raw_updates = raw.get("section_updates")
    if isinstance(raw_updates, list):
        for item in raw_updates[:40]:
            if not isinstance(item, dict):
                continue
            section_id = str(item.get("section_id", "")).strip()
            heading = str(item.get("heading", "")).strip()
            body = str(item.get("body", "")).strip()
            reason = str(item.get("reason", "")).strip()
            if not body:
                continue
            if section_id and section_id not in section_ids:
                # Keep mismatched ids empty so frontend can fallback by heading/new section.
                section_id = ""
            section_updates.append(
                {
                    "section_id": section_id,
                    "heading": heading,
                    "body": body,
                    "reason": reason,
                }
            )

    return {
        "summary": summary,
        "recommendations": recommendations,
        "section_updates": section_updates,
        "terms_update": terms_update,
        "assumptions_additions": assumptions_additions,
        "pricing_feedback": pricing_feedback,
    }


def _fallback_review_payload_from_text(output_text: str) -> dict[str, Any]:
    text = str(output_text or "").strip()
    if not text:
        return {
            "summary": "AI returned an empty response.",
            "recommendations": [],
            "section_updates": [],
            "terms_update": "",
            "assumptions_additions": [],
            "pricing_feedback": [],
        }

    lines = [line.strip() for line in text.splitlines() if line.strip()]
    recommendations: list[str] = []
    for line in lines:
        normalized = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", line).strip()
        if not normalized:
            continue
        lower = normalized.lower()
        if lower.startswith(("summary:", "recommendation:", "recommendations:", "pricing:", "assumption:", "assumptions:")):
            normalized = normalized.split(":", 1)[1].strip()
        if normalized:
            recommendations.append(normalized)
        if len(recommendations) >= 12:
            break

    if not recommendations:
        sentences = [part.strip() for part in re.split(r"(?<=[.!?])\s+", text) if part.strip()]
        recommendations = sentences[:8]

    summary = _trim_text(text, 1500)

    return {
        "summary": summary,
        "recommendations": recommendations,
        "section_updates": [],
        "terms_update": "",
        "assumptions_additions": [],
        "pricing_feedback": [],
    }


def _trim_text(value: Any, max_chars: int) -> str:
    text = str(value or "").strip()
    if len(text) <= max_chars:
        return text
    return text[:max_chars].rstrip() + "..."


def _to_number(value: Any) -> float:
    try:
        if isinstance(value, bool):
            return 0.0
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _sanitize_review_context(raw_context: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(raw_context, dict):
        return {}

    quote = raw_context.get("quote")
    quote_obj = quote if isinstance(quote, dict) else {}

    narrative = raw_context.get("narrative")
    narrative_obj = narrative if isinstance(narrative, dict) else {}

    commercial = raw_context.get("commercial")
    commercial_obj = commercial if isinstance(commercial, dict) else {}

    pricing = raw_context.get("pricing")
    pricing_obj = pricing if isinstance(pricing, dict) else {}

    sections_out: list[dict[str, Any]] = []
    sections = raw_context.get("sections")
    if isinstance(sections, list):
        for row in sections[:12]:
            if not isinstance(row, dict):
                continue
            sections_out.append(
                {
                    "id": str(row.get("id", "")).strip(),
                    "index": int(_to_number(row.get("index"))),
                    "heading": _trim_text(row.get("heading"), 160),
                    "body": _trim_text(row.get("body"), 1800),
                    "hasImage": bool(row.get("hasImage", False)),
                }
            )

    pricing_items_out: list[dict[str, Any]] = []
    pricing_items = pricing_obj.get("items")
    if isinstance(pricing_items, list):
        for row in pricing_items[:20]:
            if not isinstance(row, dict):
                continue
            pricing_items_out.append(
                {
                    "index": int(_to_number(row.get("index"))),
                    "description": _trim_text(row.get("description"), 240),
                    "quantity": _to_number(row.get("quantity")),
                    "unitPrice": _to_number(row.get("unitPrice")),
                    "lineTotal": _to_number(row.get("lineTotal")),
                }
            )

    assumptions_out: list[str] = []
    assumptions = commercial_obj.get("assumptions")
    if isinstance(assumptions, list):
        for line in assumptions[:30]:
            text = _trim_text(line, 180)
            if text:
                assumptions_out.append(text)

    placeholders_out: dict[str, str] = {}
    placeholders = raw_context.get("placeholders")
    if isinstance(placeholders, dict):
        for key in list(placeholders.keys())[:30]:
            key_text = _trim_text(key, 80)
            if not key_text:
                continue
            placeholders_out[key_text] = _trim_text(placeholders.get(key), 180)

    return {
        "appContext": raw_context.get("appContext", {}),
        "quote": {
            "quoteNo": _trim_text(quote_obj.get("quoteNo"), 80),
            "quoteDate": _trim_text(quote_obj.get("quoteDate"), 40),
            "component": _trim_text(quote_obj.get("component"), 160),
            "project": _trim_text(quote_obj.get("project"), 160),
            "reference": _trim_text(quote_obj.get("reference"), 160),
            "vatMode": _trim_text(quote_obj.get("vatMode"), 40),
            "vatLabel": _trim_text(quote_obj.get("vatLabel"), 80),
        },
        "narrative": {
            "headerPageText": _trim_text(narrative_obj.get("headerPageText"), 1200),
            "introText": _trim_text(narrative_obj.get("introText"), 800),
            "coverNote": _trim_text(narrative_obj.get("coverNote"), 600),
            "footerNote": _trim_text(narrative_obj.get("footerNote"), 600),
        },
        "sections": sections_out,
        "pricing": {
            "items": pricing_items_out,
            "subtotal": _to_number(pricing_obj.get("subtotal")),
            "optionalExtrasText": _trim_text(pricing_obj.get("optionalExtrasText"), 500),
        },
        "commercial": {
            "termsText": _trim_text(commercial_obj.get("termsText"), 1200),
            "assumptions": assumptions_out,
        },
        "placeholders": placeholders_out,
    }


def _is_timeout_text(text: str) -> bool:
    normalized = str(text or "").lower()
    return "timed out" in normalized or "timeout" in normalized


def _build_review_model_candidates(model: str) -> list[str]:
    primary = model.strip() or "gpt-4.1-mini"
    candidates = [primary]

    fallback = ""
    if primary == "gpt-5":
        fallback = "gpt-5-mini"
    elif primary == "gpt-5-mini":
        fallback = "gpt-4.1-mini"
    elif primary != "gpt-4.1-mini":
        fallback = "gpt-4.1-mini"

    if fallback and fallback not in candidates:
        candidates.append(fallback)

    return candidates


def call_openai_review(
    api_key: str,
    model: str,
    prompt_guidance: str,
    quote_context: dict[str, Any],
) -> tuple[dict[str, Any], str]:
    sanitized_context = _sanitize_review_context(quote_context)

    sections = sanitized_context.get("sections")
    section_ids: set[str] = set()
    if isinstance(sections, list):
        for section in sections:
            if isinstance(section, dict):
                section_id = str(section.get("id", "")).strip()
                if section_id:
                    section_ids.add(section_id)

    system_prompt = (
        "You are a senior engineering quotation reviewer and editor.\n"
        "Your job: identify quality gaps and propose concrete rewrites to reduce user effort.\n"
        "Output should be executive-grade, client-facing, and commercially precise.\n"
        "Return only valid JSON with this exact schema:\n"
        "{\n"
        "  \"summary\": string,\n"
        "  \"recommendations\": string[],\n"
        "  \"section_updates\": [\n"
        "    {\"section_id\": string, \"heading\": string, \"body\": string, \"reason\": string}\n"
        "  ],\n"
        "  \"terms_update\": string,\n"
        "  \"assumptions_additions\": string[],\n"
        "  \"pricing_feedback\": string[]\n"
        "}\n"
        "Rules:\n"
        "- Use section_id values from provided quote context when possible.\n"
        "- Keep recommendations practical and prioritized.\n"
        "- section_updates.body should be ready-to-use replacement text.\n"
        "- Keep wording professional and concise; avoid generic filler.\n"
        "- If prepared by/sign-off is Mark Fisher, use Fisher Leak Systems as company name.\n"
        "- If no changes for a field, return empty string or empty array."
    )

    guidance = prompt_guidance.strip()
    user_prompt_parts = [
        "Review this quote and suggest concrete improvements and rewrite-ready updates.",
        f"Quote context JSON: {json.dumps(sanitized_context, ensure_ascii=False)}",
    ]
    if guidance:
        user_prompt_parts.append(f"User guidance: {guidance}")
    user_prompt = "\n\n".join(user_prompt_parts)

    model_candidates = _build_review_model_candidates(model)
    tls_context = _build_tls_context()
    last_error = "AI review failed."

    for index, candidate_model in enumerate(model_candidates):
        payload = {
            "model": candidate_model,
            "max_output_tokens": 1400,
            "input": [
                {
                    "role": "system",
                    "content": [{"type": "input_text", "text": system_prompt}],
                },
                {
                    "role": "user",
                    "content": [{"type": "input_text", "text": user_prompt}],
                },
            ],
        }

        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            "https://api.openai.com/v1/responses",
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
        )

        try:
            with urllib.request.urlopen(req, timeout=30, context=tls_context) as response:
                raw = response.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            response_body = exc.read().decode("utf-8", errors="replace")
            human_error = _to_human_http_error(exc.code, response_body)
            last_error = human_error
            lower_error = human_error.lower()
            retryable = (
                "selected model is not available" in lower_error
                or exc.code >= 500
                or (exc.code == 429 and "quota exceeded" not in lower_error)
                or _is_timeout_text(lower_error)
            )
            if retryable and index < len(model_candidates) - 1:
                continue
            raise ValueError(human_error) from exc
        except urllib.error.URLError as exc:
            human_error = _to_human_ssl_error(exc)
            last_error = human_error
            if _is_timeout_text(human_error) and index < len(model_candidates) - 1:
                continue
            raise ValueError(human_error) from exc

        parsed = json.loads(raw)
        output_text = _extract_output_text(parsed)
        if not output_text:
            last_error = "OpenAI returned no review output."
            if index < len(model_candidates) - 1:
                continue
            raise ValueError(last_error)

        try:
            review_json = _extract_json_object_from_text(output_text)
            return _normalize_review_payload(review_json, section_ids), candidate_model
        except ValueError as exc:
            last_error = str(exc)
            if index < len(model_candidates) - 1:
                continue
            # Final fallback: convert plain-text review into a usable structure.
            return _fallback_review_payload_from_text(output_text), candidate_model

    raise ValueError(last_error)


app = Flask(__name__)


@app.after_request
def add_cache_headers(response: Any) -> Any:
    path = request.path or ""
    if path == "/" or path.endswith((".html", ".js", ".css")):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response


@app.get("/api/health")
def health() -> Any:
    return jsonify({"ok": True, "build": APP_BUILD_ID})


@app.get("/api/state")
def get_state() -> Any:
    state = load_state()
    return jsonify(state)


@app.post("/api/state")
def post_state() -> Any:
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "State payload must be a JSON object."}), 400

    save_state(payload)
    return jsonify({"ok": True, "path": str(STATE_PATH)})


@app.post("/api/export/docx")
def export_docx() -> Any:
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "Payload must be a JSON object."}), 400

    quote = payload.get("quote", payload)
    if not isinstance(quote, dict):
        return jsonify({"ok": False, "error": "Quote payload must be a JSON object."}), 400

    try:
        docx_bytes, filename = build_quote_docx(quote)
    except Exception as exc:
        return jsonify({"ok": False, "error": f"Failed to generate DOCX: {exc}"}), 500

    return send_file(
        io.BytesIO(docx_bytes),
        mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        as_attachment=True,
        download_name=filename,
    )


@app.post("/api/export/doc")
def export_doc() -> Any:
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "Payload must be a JSON object."}), 400

    quote = payload.get("quote", payload)
    if not isinstance(quote, dict):
        return jsonify({"ok": False, "error": "Quote payload must be a JSON object."}), 400

    try:
        docx_bytes, filename = build_quote_docx(quote)
    except Exception as exc:
        return jsonify({"ok": False, "error": f"Failed to generate DOCX: {exc}"}), 500

    doc_filename = filename.rsplit(".", 1)[0] + ".doc"

    with tempfile.TemporaryDirectory() as temp_dir:
        source_docx = Path(temp_dir) / filename
        target_doc = Path(temp_dir) / doc_filename
        source_docx.write_bytes(docx_bytes)

        try:
            subprocess.run(
                ["textutil", "-convert", "doc", str(source_docx), "-output", str(target_doc)],
                check=True,
                capture_output=True,
                text=True,
            )
        except FileNotFoundError:
            return jsonify({"ok": False, "error": "textutil is not available on this system."}), 500
        except subprocess.CalledProcessError as exc:
            stderr = (exc.stderr or "").strip()
            return jsonify({"ok": False, "error": f"Failed to convert DOCX to DOC: {stderr}"}), 500

        if not target_doc.exists():
            return jsonify({"ok": False, "error": "DOC conversion did not produce an output file."}), 500

        return send_file(
            io.BytesIO(target_doc.read_bytes()),
            mimetype="application/msword",
            as_attachment=True,
            download_name=doc_filename,
        )


@app.post("/api/import/word")
def import_word_text() -> Any:
    uploaded = request.files.get("file")
    if uploaded is None:
        return jsonify({"ok": False, "error": "No file uploaded. Use form-data field name 'file'."}), 400

    file_name = uploaded.filename or "imported.docx"
    suffix = Path(file_name).suffix.lower()
    if suffix not in WORD_IMPORT_EXTENSIONS:
        allowed = ", ".join(sorted(WORD_IMPORT_EXTENSIONS))
        return jsonify({"ok": False, "error": f"Unsupported file type '{suffix or 'unknown'}'. Allowed: {allowed}."}), 400

    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temp_file:
        temp_path = Path(temp_file.name)
    try:
        uploaded.save(str(temp_path))
        extracted_text = _extract_text_from_word_file(temp_path)
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    except Exception as exc:
        return jsonify({"ok": False, "error": f"Failed to import Word file: {exc}"}), 500
    finally:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass

    if not extracted_text:
        return jsonify({"ok": False, "error": "No readable text was found in that document."}), 400

    heading = _suggest_heading_from_text(extracted_text, file_name)
    return jsonify(
        {
            "ok": True,
            "text": extracted_text,
            "heading": heading,
            "sourceFile": file_name,
        }
    )


@app.post("/api/ai/chat")
def ai_chat() -> Any:
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "Payload must be a JSON object."}), 400

    api_key = str(payload.get("apiKey", "")).strip()
    if not api_key:
        return jsonify({"ok": False, "error": "OpenAI API key is required."}), 400

    raw_messages = payload.get("messages")
    messages = raw_messages if isinstance(raw_messages, list) else []

    quote_context = payload.get("context")
    if not isinstance(quote_context, dict):
        quote_context = {}

    try:
        response_text = call_openai_chat(
            api_key=api_key,
            model=str(payload.get("model", "")).strip() or "gpt-4.1-mini",
            messages=messages,
            prompt_guidance=str(payload.get("promptGuidance", "")).strip(),
            quote_context=quote_context,
        )
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    except Exception as exc:
        return jsonify({"ok": False, "error": f"AI chat failed: {exc}"}), 500

    return jsonify({"ok": True, "text": response_text})


@app.post("/api/ai/review")
def ai_review() -> Any:
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "Payload must be a JSON object."}), 400

    api_key = str(payload.get("apiKey", "")).strip()
    if not api_key:
        return jsonify({"ok": False, "error": "OpenAI API key is required."}), 400

    model_name = str(payload.get("model", "")).strip() or "gpt-4.1-mini"
    quote_context = payload.get("context")
    if not isinstance(quote_context, dict):
        quote_context = {}

    sections_count = 0
    sections = quote_context.get("sections")
    if isinstance(sections, list):
        sections_count = len(sections)

    started = time.monotonic()
    app.logger.info("AI review started model=%s sections=%s", model_name, sections_count)

    try:
        review, model_used = call_openai_review(
            api_key=api_key,
            model=model_name,
            prompt_guidance=str(payload.get("promptGuidance", "")).strip(),
            quote_context=quote_context,
        )
    except ValueError as exc:
        app.logger.warning("AI review failed (%.2fs): %s", time.monotonic() - started, exc)
        return jsonify({"ok": False, "error": str(exc)}), 400
    except Exception as exc:
        app.logger.exception("AI review failed unexpectedly after %.2fs", time.monotonic() - started)
        return jsonify({"ok": False, "error": f"AI review failed: {exc}"}), 500

    app.logger.info("AI review completed in %.2fs using model=%s", time.monotonic() - started, model_used)
    return jsonify(
        {
            "ok": True,
            "review": review,
            "modelUsed": model_used,
            "fallbackUsed": model_used != model_name,
        }
    )


@app.post("/api/ai")
def ai_assist() -> Any:
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "Payload must be a JSON object."}), 400

    api_key = str(payload.get("apiKey", "")).strip()
    if not api_key:
        return jsonify({"ok": False, "error": "OpenAI API key is required."}), 400

    try:
        result = call_openai(
            api_key=api_key,
            model=str(payload.get("model", "")).strip() or "gpt-4.1-mini",
            mode=str(payload.get("mode", "draft")).strip() or "draft",
            prompt=str(payload.get("prompt", "")).strip(),
            section_heading=str(payload.get("sectionHeading", "")).strip(),
            section_body=str(payload.get("sectionBody", "")).strip(),
            quote_context=payload.get("context", {}) if isinstance(payload.get("context"), dict) else {},
        )
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    except Exception as exc:
        return jsonify({"ok": False, "error": f"AI generation failed: {exc}"}), 500

    return jsonify({"ok": True, "text": result})


@app.route("/")
def serve_index() -> Any:
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.route("/<path:resource>")
def serve_frontend(resource: str) -> Any:
    candidate = FRONTEND_DIR / resource
    if candidate.exists() and candidate.is_file():
        return send_from_directory(FRONTEND_DIR, resource)

    return send_from_directory(FRONTEND_DIR, "index.html")


if __name__ == "__main__":
    host = os.environ.get("QUOTE_GENERATOR_HOST", "127.0.0.1")
    port = int(os.environ.get("QUOTE_GENERATOR_PORT", "5127"))
    app.run(host=host, port=port, debug=False)
