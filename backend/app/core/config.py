"""Application settings loaded from environment variables (see .env.example)."""
from __future__ import annotations

from functools import lru_cache

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

KNOWN_ENVS = {"development", "test", "demo", "staging", "production"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=None, extra="ignore", case_sensitive=False)

    app_env: str = "development"
    app_base_url: str = "http://localhost:8080"
    database_url: str = "sqlite:///./dev.db"
    redis_url: str = ""
    session_secret: str = Field(default="", repr=False)
    encryption_key: str = Field(default="", repr=False)
    tz: str = "Asia/Ho_Chi_Minh"

    access_token_minutes: int = 15
    refresh_token_days: int = 7
    cookie_secure: bool = True
    cors_origins: str = ""  # comma separated allowlist

    # Admin-configured allowlist of website domains this hub may manage (spec M01).
    allowed_website_domains: str = "2ly.vn,voucher-highlands.com.vn,voucherhighlands.com.vn"

    voucher_stale_ttl_hours: int = 24
    login_rate_limit: int = 10
    login_rate_window_seconds: int = 900

    source_fetch_timeout_seconds: float = 10.0
    source_fetch_max_pages: int = 50
    source_fetch_max_bytes: int = 5_000_000

    media_dir: str = "./media"
    media_max_bytes: int = 5_000_000
    banner_font_path: str = ""
    public_base_url: str = ""  # base for /r/{slug} redirect links; defaults to app_base_url
    allow_self_approval: bool = False
    # off: no automatic publishing (Page/Telegram posts go to the manual queue) | mock: fake provider (never in
    # production) | live: official APIs, only for destinations with valid credentials. Default OFF (fail closed).
    publish_mode: str = "off"
    publish_max_attempts: int = 3
    meta_graph_version: str = "v21.0"  # verify against current Graph API before enabling live mode
    manual_grace_minutes: int = 180

    affiliate_webhook_secret: str = Field(default="", repr=False)
    affiliate_webhook_tolerance_seconds: int = 300
    accesstrade_orders_secret_ref: str = "ACCESSTRADE_API_KEY"
    click_retention_days: int = 180
    analytics_min_clicks: int = 300   # minimum sample before suggesting allocation changes (spec §11, M15)
    analytics_min_orders: int = 10
    analytics_cache_seconds: int = 60  # 0 disables; dashboards accept up to this staleness
    accesstrade_api_base: str = "https://api.accesstrade.vn/v1"

    @field_validator("app_env")
    @classmethod
    def _env(cls, v: str) -> str:
        v = v.strip().lower()
        if v not in KNOWN_ENVS:
            raise ValueError(f"APP_ENV must be one of {sorted(KNOWN_ENVS)}")
        return v

    @model_validator(mode="after")
    def _prod_guards(self) -> Settings:
        if self.app_env in {"staging", "production"}:
            if len(self.session_secret) < 32:
                raise ValueError("SESSION_SECRET must be set (>=32 chars) in staging/production")
            if self.database_url.startswith("sqlite"):
                raise ValueError("SQLite is not allowed in staging/production; use MariaDB")
            if not self.cookie_secure:
                raise ValueError("COOKIE_SECURE must be true in staging/production")
            if self.app_env == "production" and self.publish_mode == "mock":
                raise ValueError("PUBLISH_MODE=mock is not allowed in production")
        elif not self.session_secret:
            # Non-production convenience only; never used in staging/production (guard above).
            self.session_secret = "insecure-dev-secret-change-me-0123456789"
        return self

    @field_validator("publish_mode")
    @classmethod
    def _pm(cls, v: str) -> str:
        v = v.strip().lower()
        if v not in ("off", "mock", "live"):
            raise ValueError("PUBLISH_MODE must be off|mock|live")
        return v

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def demo_allowed(self) -> bool:
        return self.app_env in {"development", "test", "demo"}

    @property
    def allowed_domains(self) -> set[str]:
        return {d.strip().lower() for d in self.allowed_website_domains.split(",") if d.strip()}

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
