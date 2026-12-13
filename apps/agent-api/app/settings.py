from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # Database
    database_url: str

    # Auth
    agent_api_secret: str = "change-me"

    # Project setup and upload metadata use the native Claude Messages API.
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    setup_ai_provider: Literal["openai", "anthropic"] = "openai"

    # LLM provider: xKiro OpenAI-compatible gateway (chat generation)
    llm_api_key: str = ""
    llm_base_url: str = "https://api.xkiro.com/v1"
    # All agents use the "pro" model; the Q&A agent uses the "flash" model.
    llm_model: str = "deepseek/deepseek-v4-pro"
    llm_planner_model: str = "deepseek/deepseek-v4-pro"
    llm_qa_model: str = "deepseek/deepseek-v4-flash"
    # Plan-intake review agent — same "pro" model, run with thinking mode on.
    llm_intake_model: str = "deepseek/deepseek-v4-pro"
    # Thinking / extended-reasoning mode for the long-context planning + intake
    # agents. Enabled via extra_body on the xKiro OpenAI-compatible gateway.
    # NOTE: the exact key is provider-specific — verify against xKiro. Kept in
    # settings so switching key/effort is a config change, not a code change.
    llm_thinking_enabled: bool = True
    llm_reasoning_effort: str = "high"
    # NOTE: no `max_tokens` is sent. A ceiling was tried (16k) and it turned a
    # capacity problem into a correctness one: output scales with plan size
    # (~290 tok/task), so past ~55 tasks the planner's JSON was cut mid-object,
    # came back with finish_reason="length", and failed in extract_json_payload
    # as the generic "LLM response was not valid JSON" — the input was paid for
    # and the run produced nothing. Runaway generation is bounded by
    # llm_request_timeout_s below, which is the guard that actually works;
    # output length is a prompt/context concern, not a config one.
    #
    # Fail before Cloudflare does. api.xkiro.com sits behind Cloudflare, which
    # returns 504 at ~530s; a request that reaches that point has already burned
    # nine minutes and still has to fall back, so cut it off early enough that
    # primary + fallback together stay under the cap.
    llm_request_timeout_s: float = 200.0
    # Used when the primary model exhausts its retries with an empty completion or
    # a gateway timeout. Measured: deepseek-v4-pro could not finish a planning run
    # at all (504 at high AND medium reasoning effort, empty completion with
    # thinking off), while v4-flash produced a complete, schema-valid plan. Keeping
    # a different-model fallback means one degraded model no longer stops the
    # agents — which is what happened here.
    llm_fallback_model: str = "deepseek/deepseek-v3.2"

    # Cross-provider backup for xKiro chat requests.
    alibaba_api_key: str = ""
    alibaba_base_url: str = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"
    alibaba_model: str = "qwen3.8-flash"

    # Embeddings still use the company Gemini API (native google-genai)
    gemini_api_key: str = ""
    gemini_base_url: str = ""
    gemini_embedding_model: str = "text-embedding-004"

    # Redis
    redis_url: str = "redis://localhost:6379"

    # Telegram
    telegram_bot_token: str = ""
    telegram_webhook_secret: str = ""
    # Optional chat id for best-effort broadcasts (e.g. morning briefing overview).
    telegram_broadcast_chat_id: str = ""
    # Public HTTPS base URL that Telegram can reach (ngrok in dev, real domain in prod).
    # When set, all active bots get their webhook auto-registered on app startup.
    public_base_url: str = ""
    telegram_webhook_path: str = "/api/telegram/webhook"

    # VieroClick web API (used by agent roles + report_runner).
    # The key is the SAME shared secret the web app checks in `isAgentRequest`
    # (it compares the bearer against AGENT_API_SECRET), so leaving
    # VIEROC_API_KEY unset falls back to agent_api_secret below rather than
    # sending an empty bearer and getting 401 on every project-data read.
    vieroc_api_url: str = "http://localhost:3000"
    vieroc_api_key: str = ""

    # Celery
    celery_broker_url: str = "redis://localhost:6379/0"
    celery_result_backend: str = "redis://localhost:6379/1"

    # App
    debug: bool = Field(default=False, validation_alias="AGENT_API_DEBUG")
    cors_origins: list[str] = ["http://localhost:3000"]

    @model_validator(mode="after")
    def _default_vieroc_key_to_agent_secret(self) -> "Settings":
        """Web-callback auth reuses AGENT_API_SECRET; don't require it twice.

        Every agent role reads live state through `VieroClickClient`, which
        bearer-authenticates with `vieroc_api_key`. The web side validates that
        bearer against AGENT_API_SECRET, so the two values are the same secret.
        Deployments that only set AGENT_API_SECRET used to silently send an
        empty bearer and fail every read with 401.
        """
        if not self.vieroc_api_key and self.agent_api_secret:
            self.vieroc_api_key = self.agent_api_secret
        return self


settings = Settings()


def check_required_settings() -> list[str]:
    """Names of critical secrets that are missing or still at a placeholder value."""
    missing: list[str] = []
    if not settings.llm_api_key:
        missing.append("LLM_API_KEY")
    if not settings.vieroc_api_key:
        missing.append("VIEROC_API_KEY")
    if not settings.agent_api_secret or settings.agent_api_secret == "change-me":
        missing.append("AGENT_API_SECRET")
    return missing
