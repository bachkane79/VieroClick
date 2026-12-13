import json
from typing import Any

import httpx
from fastapi import HTTPException

from app.settings import settings


async def respond(payload: dict[str, Any], input_limit: int, output_limit: int) -> dict[str, Any]:
    if not settings.openai_api_key:
        raise HTTPException(503, "OPENAI_API_KEY is required for project setup")
    payload = {"model": "gpt-6-luna", **payload}
    try:
        async with httpx.AsyncClient(
            base_url="https://api.openai.com/v1/",
            timeout=httpx.Timeout(85, connect=10),
            headers={"Authorization": f"Bearer {settings.openai_api_key}"},
        ) as client:
            count = await client.post("responses/input_tokens", json=payload)
            check_response(count)
            if count.json()["input_tokens"] > input_limit:
                raise HTTPException(422, "Nội dung vượt ngân sách token của lượt này.")
            response = await client.post(
                "responses",
                json={
                    **payload,
                    "max_output_tokens": output_limit,
                    "store": False,
                    "include": ["reasoning.encrypted_content"],
                },
            )
            check_response(response)
    except httpx.RequestError as exc:
        raise HTTPException(502, "OpenAI API is unreachable or timed out") from exc
    return response.json()


def check_response(response: httpx.Response) -> None:
    if response.status_code in (401, 403, 404):
        raise HTTPException(503, "OpenAI key/project cannot access gpt-6-luna or token counting")
    if response.status_code == 429:
        detail = response.json().get("error", {}).get("code")
        message = (
            "OpenAI project has insufficient quota"
            if detail == "insufficient_quota"
            else "OpenAI API rate limit exceeded"
        )
        raise HTTPException(429, message)
    if not response.is_success:
        raise HTTPException(502, f"OpenAI API request failed ({response.status_code})")


def input_items(history: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for message in history:
        role = message["role"]
        content = message["content"]
        if isinstance(content, str):
            result.append({"role": role, "content": content})
            continue
        for block in content:
            if block["type"] == "text" and block["text"]:
                result.append({"role": role, "content": block["text"]})
            elif block["type"] == "tool_use":
                result.append(
                    {
                        "type": "function_call",
                        "call_id": block["id"],
                        "name": block["name"],
                        "arguments": json.dumps(block["input"]),
                    }
                )
            elif block["type"] == "tool_result":
                result.append(
                    {
                        "type": "function_call_output",
                        "call_id": block["tool_use_id"],
                        "output": block["content"],
                    }
                )
            elif block["type"] == "openai_reasoning":
                result.append(block["item"])
    return result


def output_blocks(response: dict[str, Any]) -> list[dict[str, Any]]:
    content: list[dict[str, Any]] = []
    for item in response.get("output", []):
        if item["type"] == "message":
            content.extend(
                {"type": "text", "text": block["text"]}
                for block in item["content"]
                if block["type"] == "output_text"
            )
        elif item["type"] == "function_call" and item.get("status") == "completed":
            content.append(
                {
                    "type": "tool_use",
                    "id": item["call_id"],
                    "name": item["name"],
                    "input": json.loads(item["arguments"]),
                }
            )
        elif item["type"] == "reasoning" and item.get("encrypted_content"):
            content.append({"type": "openai_reasoning", "item": item})
    return content
