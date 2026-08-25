"""
message_parser.py
Utilities for extracting structured JSON from LLM responses.

Agents ask Gemini for JSON but responses may arrive as a bare object or wrapped
in a ```json ... ``` fence — this normalizes both.
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any, Optional

logger = logging.getLogger(__name__)

# Matches a fenced code block, with or without a language tag (```json, ```JSON,
# or a bare ```). The old pattern required a literal lowercase "json", so a bare
# fence — which the models emit routinely — fell straight through to None.
_FENCE_RE = re.compile(r"```[ \t]*[a-zA-Z0-9_+-]*[ \t]*\r?\n(.*?)```", re.DOTALL)

# `{...}` / `[...]` with prose on either side. Non-greedy would stop at the first
# inner brace, so this is greedy and relies on the balanced scan below to trim.
_BRACE_RE = re.compile(r"[{\[].*[}\]]", re.DOTALL)

# A trailing comma before a closing brace/bracket — invalid JSON, but a very
# common LLM slip, and cheap to repair without touching commas inside strings.
_TRAILING_COMMA_RE = re.compile(r",(\s*[}\]])")


def _loads(text: str) -> Any | None:
    """json.loads, retried once with trailing commas stripped."""
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    repaired = _TRAILING_COMMA_RE.sub(r"\1", text)
    if repaired != text:
        try:
            return json.loads(repaired)
        except json.JSONDecodeError:
            pass
    return None


def _balanced_slice(text: str) -> str | None:
    """The first complete balanced {...} / [...] run in `text`.

    Brace counting is string-aware (skips braces inside JSON strings and honours
    backslash escapes) so a `"note": "use {braces}"` value cannot end the scan
    early.
    """
    start = None
    for i, ch in enumerate(text):
        if ch in "{[":
            start = i
            break
    if start is None:
        return None

    opens = {"{": "}", "[": "]"}
    stack: list[str] = []
    in_string = False
    escaped = False
    for i in range(start, len(text)):
        ch = text[i]
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch in opens:
            stack.append(opens[ch])
        elif ch in "}]":
            if not stack or ch != stack.pop():
                return None
            if not stack:
                return text[start : i + 1]
    return None


def extract_json_payload(message_text: str) -> Optional[dict[str, Any]]:
    """Extract the first JSON object/array from an LLM response, or None.

    Tolerates every shape the models actually emit: a bare object, a fenced block
    (```json, ```JSON or a bare ```), JSON with prose before and/or after it, and
    trailing commas. Previously only a bare object or a lowercase ```json fence
    parsed — six of ten real-world shapes returned None, which the roles report
    to the user as "LLM response was not valid JSON".
    """
    if not message_text:
        return None

    cleaned = message_text.strip()

    # 1. The happy path — response_format=json_object gives us exactly this.
    if cleaned[:1] in "{[":
        parsed = _loads(cleaned)
        if parsed is not None:
            return parsed

    # 2. Fenced block, any language tag.
    for match in _FENCE_RE.finditer(message_text):
        body = match.group(1).strip()
        parsed = _loads(body)
        if parsed is not None:
            return parsed
        inner = _balanced_slice(body)
        if inner and (parsed := _loads(inner)) is not None:
            return parsed

    # 3. Unfenced JSON with prose around it.
    match = _BRACE_RE.search(message_text)
    if match:
        candidate = _balanced_slice(match.group(0))
        if candidate and (parsed := _loads(candidate)) is not None:
            return parsed

    logger.warning(
        "Failed to extract JSON payload from a %d-char response (head: %r)",
        len(message_text),
        message_text[:200],
    )
    return None
