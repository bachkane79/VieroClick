"""
LLM client for the agent-api service.

Chat generation goes through the xKiro OpenAI-compatible gateway
(`https://api.xkiro.com/v1`): all agents use `deepseek/deepseek-v4-pro`, except
the Q&A agent which uses `deepseek/deepseek-v4-flash`. Call sites keep the small
`generate(...)` helper — the model is chosen per caller via the `model` kwarg
(default `settings.llm_model`).

Embeddings still use the company Gemini API (native google-genai), since the
DeepSeek models do not expose an embedding surface.

LLM calls retry with exponential backoff + jitter on transient rate-limit /
overload errors (429, quota, 503, overloaded, timeout), so both the scheduled
and interactive agent paths get the same resilience.
"""
import asyncio
import hashlib
import json
import logging
import random
from functools import lru_cache
from typing import Any, Awaitable, Callable, TypeVar

from google import genai
from google.genai import types
from openai import APIConnectionError, AsyncOpenAI
from openai.types.chat import ChatCompletionMessage

from app.settings import settings

T = TypeVar("T")

logger = logging.getLogger(__name__)

# Substrings that mark a transient, retryable LLM error (xKiro/OpenAI + Gemini).
_RETRYABLE_MARKERS = (
    "429",
    "resource_exhausted",
    "quota",
    "too many requests",
    "rate limit",
    "overloaded",
    "503",
    "502",
    "unavailable",
    "timeout",
    "timed out",
    # xKiro rejects a second identical request while the first is still running.
    # Its own message says "please try again", so it is retryable by definition.
    "409",
    "duplicate request",
)

_MAX_RETRIES = 6
_BASE_DELAY = 2.0
# Hard ceiling on cumulative backoff sleep so a sustained rate-limit can't hang a
# request/worker indefinitely — give up and surface the error past this budget.
#
# Raised from 90s because a 409 "duplicate request" has to outwait the twin
# request that is holding the slot, and a planner turn runs 60–180s. With a 90s
# budget every 409 exhausted its retries while the twin was still in flight and
# surfaced as a hard failure.
_MAX_TOTAL_DELAY = 300.0
_MAX_SINGLE_DELAY = 45.0

# HTTP statuses worth retrying. Checked against the exception's `status_code`
# (openai.APIStatusError exposes it) rather than by substring-matching the
# message, which both missed real cases and could match a stray number in
# unrelated prose.
#   408 request timeout · 409 xKiro's "duplicate request … please try again"
#   429 rate limit      · 5xx gateway/upstream faults
_RETRYABLE_STATUS = frozenset({408, 409, 425, 429, 500, 502, 503, 504, 529})


class EmptyCompletionError(RuntimeError):
    """The gateway answered HTTP 200 but produced zero completion tokens.

    Observed on xKiro: `deepseek/deepseek-v4-pro` degraded mid-session and began
    returning `finish_reason="stop"` with `completion_tokens=0` and empty content
    for every request, while other models on the same key stayed healthy. Nothing
    in the response marks it as a failure, so the empty string flowed all the way
    into `extract_json_payload` and every planner/assignment run reported the
    misleading "LLM response was not valid JSON".

    Raised so it is retried like any other transient gateway fault, and so a
    persistent outage surfaces as itself instead of as a parse error.
    """


def _is_retryable(err: Exception) -> bool:
    if isinstance(err, (APIConnectionError, EmptyCompletionError)):
        return True
    status = getattr(err, "status_code", None)
    if isinstance(status, int):
        return status in _RETRYABLE_STATUS
    # No status on the exception (connection reset, read timeout, …) — fall back
    # to the substring markers.
    msg = str(err).lower()
    return any(marker in msg for marker in _RETRYABLE_MARKERS)


def _status_of(err: Exception) -> int | None:
    status = getattr(err, "status_code", None)
    return status if isinstance(status, int) else None


def _retry_after(err: Exception) -> float | None:
    """The gateway's own `retry_after`, in seconds, when it supplies one.

    Cloudflare's 504 body carries `retry_after: 120`; obeying it beats our
    exponential guess, which started at 2.6s and never came close.
    """
    body = getattr(err, "body", None)
    if not isinstance(body, dict):
        return None
    nested = body.get("error")
    for container in (body, nested if isinstance(nested, dict) else {}):
        value = container.get("retry_after")
        if isinstance(value, (int, float)) and value > 0:
            return float(value)
    return None


@lru_cache(maxsize=1)
def get_llm_client() -> AsyncOpenAI:
    """OpenAI-compatible client pointed at the xKiro gateway (chat generation)."""
    if not settings.llm_api_key:
        raise RuntimeError("LLM_API_KEY is required for AI agent calls")
    return AsyncOpenAI(
        api_key=settings.llm_api_key,
        base_url=settings.llm_base_url,
        timeout=settings.llm_request_timeout_s,
        max_retries=0,  # `_with_retry` owns retry policy; the SDK must not double it
    )


@lru_cache(maxsize=1)
def _get_alibaba_client() -> AsyncOpenAI:
    return AsyncOpenAI(
        api_key=settings.alibaba_api_key,
        base_url=settings.alibaba_base_url,
        timeout=settings.llm_request_timeout_s,
        max_retries=0,
    )


def _should_use_alibaba(error: Exception) -> bool:
    status = _status_of(error)
    return bool(settings.alibaba_api_key) and (
        _is_retryable(error)
        or status in {401, 402, 403, 404}
        or (status is not None and status >= 500)
    )


def _alibaba_kwargs(kwargs: dict) -> dict:
    # DashScope uses a different thinking flag. Disable it for JSON and tool
    # turns because their transcripts may include messages from xKiro.
    return {
        **kwargs,
        "model": settings.alibaba_model,
        "extra_body": {"enable_thinking": bool(kwargs.get("extra_body") and kwargs.get("stream"))},
    }


@lru_cache(maxsize=1)
def get_gemini_client() -> genai.Client:
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is required for embeddings")

    if settings.gemini_base_url:
        return genai.Client(
            api_key=settings.gemini_api_key,
            http_options=types.HttpOptions(base_url=settings.gemini_base_url),
        )
    return genai.Client(api_key=settings.gemini_api_key)


# --- single-flight de-duplication -------------------------------------------
#
# The gateway rejects a *second identical request* with 409 while the first is
# still being processed — and it rejects BOTH of them, not just the late one
# (measured: two identical planner calls issued together failed at 82s and 182s).
# The app produces identical payloads easily: two dispatches of the planner for
# the same project, a re-toggled AI Leader, or the same Q&A question asked twice
# all serialize to byte-identical `messages`.
#
# So collapse them here: concurrent callers with the same (model, payload) share
# one in-flight gateway call instead of racing into a mutual 409. This is
# per-process (the Celery worker and uvicorn have their own maps), which is why
# 409 also stays in the retry set above as the cross-process backstop.
_inflight: dict[str, asyncio.Task] = {}


def _payload_key(kwargs: dict) -> str:
    digest = hashlib.sha256(
        json.dumps(kwargs, sort_keys=True, default=str).encode("utf-8")
    ).hexdigest()
    return f"{kwargs.get('model', '?')}:{digest}"


async def _single_flight(key: str, make_call: Callable[[], Awaitable[T]], *, label: str) -> T:
    """Run `make_call`, or await the identical call already running under `key`."""
    existing = _inflight.get(key)
    if existing is not None and not existing.done():
        logger.info("LLM call %s joined an identical in-flight request", label)
        # shield: a joiner being cancelled must not cancel the shared task, which
        # other joiners (and the originator) are still awaiting.
        return await asyncio.shield(existing)

    task = asyncio.ensure_future(make_call())
    _inflight[key] = task
    try:
        return await task
    finally:
        # Only clear our own entry — a later call may already have replaced it.
        if _inflight.get(key) is task:
            del _inflight[key]


async def _with_retry(
    make_call: Callable[[int], Awaitable[T]],
    *,
    label: str,
) -> T:
    """Run an async LLM call with exponential backoff on transient errors.

    Shared by `generate` and `chat_with_tools` so both the single-turn and the
    tool-calling paths get the same rate-limit/overload resilience.

    `make_call` receives the attempt number so it can perturb the payload after a
    409 — see `_dedupe_breaker`.
    """
    total_slept = 0.0
    dup_retries = 0
    for attempt in range(_MAX_RETRIES):
        try:
            logger.info("LLM call %s (attempt %d/%d)", label, attempt + 1, _MAX_RETRIES)
            return await make_call(attempt if dup_retries else 0)
        except Exception as e:
            status = _status_of(e)
            if status == 409:
                dup_retries += 1

            # Prefer the gateway's own instruction (Cloudflare 504 sends
            # retry_after: 120) over our exponential guess.
            delay = _retry_after(e) or min(
                _BASE_DELAY * (2**attempt) + random.uniform(0.5, 1.5), _MAX_SINGLE_DELAY
            )
            delay = min(delay, _MAX_SINGLE_DELAY)
            budget_left = _MAX_TOTAL_DELAY - total_slept
            if _is_retryable(e) and attempt < _MAX_RETRIES - 1 and delay <= budget_left:
                logger.warning(
                    "LLM call transient failure (status=%s): %s. Retrying in %.2fs (attempt %d/%d)",
                    status, e, delay, attempt + 1, _MAX_RETRIES,
                )
                await asyncio.sleep(delay)
                total_slept += delay
            else:
                raise

    raise RuntimeError("LLM call failed after all retries")


def _dedupe_breaker(kwargs: dict, attempt: int) -> dict:
    """Copy of `kwargs` that the gateway will not classify as a duplicate.

    A 409 means an identical request is *still running server-side*. Retrying the
    same bytes therefore 409s again for as long as the original is stuck — which
    is exactly how a planner run that hung the origin for 530s (Cloudflare 504 to
    us, origin still working) burned all six retries and failed after ~15 minutes.

    So from the second 409 onward, tag the system message with an inert retry
    marker. The payload is no longer byte-identical, the gateway accepts it as a
    fresh request, and the model ignores the marker.
    """
    if attempt <= 0:
        return kwargs
    out = dict(kwargs)
    messages = [dict(m) for m in out.get("messages", [])]
    marker = f"\n\n[retry:{attempt}]"
    for m in messages:
        if m.get("role") == "system":
            m["content"] = f"{m.get('content') or ''}{marker}"
            break
    else:
        messages.insert(0, {"role": "system", "content": marker.strip()})
    out["messages"] = messages
    return out


def _thinking_extra_body() -> dict:
    # Pass both spellings the DeepSeek-family gateways accept; unknown keys in
    # extra_body are ignored by the gateway, so this is safe across providers.
    return {
        "reasoning_effort": settings.llm_reasoning_effort,
        "thinking": {"type": "enabled"},
    }


async def _chat_with_backup(
    kwargs: dict,
    parse: Callable[[Any, str], T],
    *,
    label: str,
    use_legacy_fallback: bool = False,
) -> T:
    async def call(client: AsyncOpenAI, payload: dict, attempt: int) -> T:
        response = await client.chat.completions.create(**_dedupe_breaker(payload, attempt))
        if not response.choices:
            raise EmptyCompletionError(f"{payload['model']} returned no choices")
        return parse(response, payload["model"])

    async def primary(attempt: int) -> T:
        return await call(get_llm_client(), kwargs, attempt)

    try:
        if settings.alibaba_api_key:
            # Give duplicate xKiro requests their existing retry treatment.
            try:
                return await primary(0)
            except Exception as error:
                if _status_of(error) != 409:
                    raise
        return await _with_retry(primary, label=label)
    except Exception as error:
        if _should_use_alibaba(error):
            logger.warning("xKiro %s failed (%s); using Alibaba %s",
                           label, type(error).__name__, settings.alibaba_model)
            payload = _alibaba_kwargs(kwargs)
            return await _with_retry(
                lambda attempt: call(_get_alibaba_client(), payload, attempt),
                label=f"model={settings.alibaba_model} (Alibaba backup)",
            )
        fallback = settings.llm_fallback_model
        if (settings.alibaba_api_key or not use_legacy_fallback or not fallback
                or fallback == kwargs["model"] or not _is_retryable(error)):
            raise
        return await _with_retry(
            lambda attempt: call(get_llm_client(), {**kwargs, "model": fallback}, attempt),
            label=f"model={fallback} (fallback)",
        )


async def generate(
    system_prompt: str,
    user_prompt: str,
    *,
    model: str | None = None,
    as_json: bool = False,
    thinking: bool = False,
) -> str:
    """Single-turn generation with retry on transient errors. Returns response text.

    When `thinking=True` (and settings.llm_thinking_enabled), the request asks the
    xKiro gateway to run the model in extended-reasoning ("thinking") mode via
    extra_body. The final answer stays in message.content (reasoning is surfaced
    separately as reasoning_content), so `as_json` + extract_json_payload still
    work unchanged. The extra_body key is provider-specific — see settings.
    """
    model_id = model or settings.llm_model
    kwargs: dict = {
        "model": model_id,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
    }
    if as_json:
        kwargs["response_format"] = {"type": "json_object"}
    if thinking and settings.llm_thinking_enabled:
        kwargs["extra_body"] = _thinking_extra_body()

    def parse(response: Any, model_id: str) -> str:
        choice = response.choices[0]
        # A truncated response is still syntactically "returned", so it would flow
        # on and fail in extract_json_payload as the generic "not valid JSON".
        # Name the real cause here instead. We send no max_tokens, so reaching
        # this means the model hit its own output ceiling — the fix is a smaller
        # unit of work (fewer items per call), not a config change.
        if choice.finish_reason == "length":
            logger.error(
                "LLM stopped at its own output ceiling (model=%s) — response truncated; "
                "split the request into smaller batches",
                model_id,
            )
        content = choice.message.content or ""
        if not content.strip():
            completion_tokens = getattr(response.usage, "completion_tokens", None)
            raise EmptyCompletionError(
                f"{model_id} returned an empty completion "
                f"(finish_reason={choice.finish_reason}, completion_tokens={completion_tokens})"
            )
        return content

    label = f"model={model_id}"

    return await _single_flight(
        _payload_key(kwargs),
        lambda: _chat_with_backup(kwargs, parse, label=label, use_legacy_fallback=True),
        label=label,
    )


async def chat_with_tools(
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
    *,
    model: str | None = None,
    tool_choice: str = "auto",
    thinking: bool = False,
    as_json: bool = False,
) -> ChatCompletionMessage:
    """One assistant turn in a tool-calling loop.

    Takes the running OpenAI-format `messages` transcript plus the `tools` schema
    and returns the assistant message — which may carry `tool_calls` (the caller
    executes them, appends the results, and calls again) or a final `content`.
    Retries transient errors like `generate`.

    `as_json` requests `response_format=json_object`. Only pass it on a turn that
    cannot call tools (`tool_choice="none"`) — constraining the output to a JSON
    object while the model is still choosing tools fights the tool-call channel.
    """
    model_id = model or settings.llm_model
    kwargs: dict = {
        "model": model_id,
        "messages": messages,
        "tools": tools,
        "tool_choice": tool_choice,
        "temperature": 0.2,
    }
    if as_json:
        kwargs["response_format"] = {"type": "json_object"}
    if thinking and settings.llm_thinking_enabled:
        kwargs["extra_body"] = _thinking_extra_body()

    def parse(response: Any, model_id: str) -> ChatCompletionMessage:
        message = response.choices[0].message
        # Empty content is legitimate here *only* when the turn is a tool call —
        # that is how the model asks us to run something. Empty with no tool calls
        # is the same gateway fault `generate` guards against.
        if not (message.content or "").strip() and not getattr(message, "tool_calls", None):
            completion_tokens = getattr(response.usage, "completion_tokens", None)
            raise EmptyCompletionError(
                f"{model_id} returned neither content nor tool calls "
                f"(finish_reason={response.choices[0].finish_reason}, "
                f"completion_tokens={completion_tokens})"
            )
        return message

    label = f"model={model_id} tools={len(tools)}"
    return await _single_flight(
        _payload_key(kwargs), lambda: _chat_with_backup(kwargs, parse, label=label), label=label
    )


async def generate_stream(
    system_prompt: str,
    user_prompt: str,
    *,
    model: str | None = None,
    thinking: bool = False,
):
    """Streaming single-turn generation.

    Yields (kind, delta) tuples where kind is "thinking" (extended-reasoning
    tokens, DeepSeek `reasoning_content`) or "output" (the answer tokens). Used by
    the intake-review live panel so the UI can render the agent's inference as it
    happens. No retry wrapper — a stream that drops mid-flight surfaces as an
    error event to the client (which can just re-run the review).
    """
    model_id = model or settings.llm_model
    kwargs: dict = {
        "model": model_id,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
        "stream": True,
    }
    if thinking and settings.llm_thinking_enabled:
        kwargs["extra_body"] = {
            "reasoning_effort": settings.llm_reasoning_effort,
            "thinking": {"type": "enabled"},
        }

    emitted = False
    try:
        async for delta in _stream_deltas(get_llm_client(), kwargs):
            emitted = True
            yield delta
        if not emitted:
            raise EmptyCompletionError(f"{model_id} streamed no content")
    except Exception as error:
        if emitted or not _should_use_alibaba(error):
            raise
        logger.warning("xKiro stream %s failed (%s); using Alibaba %s",
                       model_id, type(error).__name__, settings.alibaba_model)
        async for delta in _stream_deltas(_get_alibaba_client(), _alibaba_kwargs(kwargs)):
            emitted = True
            yield delta
        if not emitted:
            raise EmptyCompletionError(f"{settings.alibaba_model} streamed no content")


async def _stream_deltas(client: AsyncOpenAI, kwargs: dict):
    stream = await client.chat.completions.create(**kwargs)
    async with stream:
        async for chunk in stream:
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta
            reasoning = getattr(delta, "reasoning_content", None) or getattr(delta, "reasoning", None)
            if reasoning:
                yield ("thinking", reasoning)
            if delta.content:
                yield ("output", delta.content)


async def embed(text: str) -> list[float]:
    """Embed a single piece of text (Gemini — DeepSeek has no embedding surface)."""
    client = get_gemini_client()
    response = await client.aio.models.embed_content(
        model=settings.gemini_embedding_model,
        contents=text,
    )
    return list(response.embeddings[0].values)
