from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import field_validator


class Settings(BaseSettings):
    database_url: str = "postgresql+psycopg://movie:movie_local_change_me@127.0.0.1:55432/movie"
    kkphim_base_url: str = "https://phimapi.com"
    nguonc_base_url: str = "https://phim.nguonc.com"
    personal_only: bool = False
    catalog_autosync: bool = True
    movie_info_max_mib: int = 440
    catalog_refresh_seconds: int = 21600
    catalog_ingest_in_web: bool = True
    kkphim_rate_seconds: float = 0.5
    nguonc_rate_seconds: float = 2.0
    source_cooldown_seconds: int = 21600
    source_error_threshold: int = 5
    full_rescan_days: int = 30
    delta_max_pages: int = 100
    cookie_secure: bool = False
    session_days: int = 14
    tmdb_key: str = ""
    tmdb_resolve_limit: int = 500
    tmdb_rate_seconds: float = 0.3
    tmdb_cache_days: int = 30
    tmdb_retry_days: int = 7
    @field_validator("database_url", mode="before")
    @classmethod
    def postgres_driver(cls, value):
        # Supabase Connect returns a plain PostgreSQL URL, not a SQLAlchemy driver URL.
        if isinstance(value, str):
            for prefix in ("postgres://", "postgresql://"):
                if value.startswith(prefix):
                    return "postgresql+psycopg://" + value[len(prefix):]
        return value

    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")


settings = Settings()
