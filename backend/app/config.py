from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "postgresql+psycopg://movie:movie_local_change_me@127.0.0.1:55432/movie"
    kkphim_base_url: str = "https://phimapi.com"
    nguonc_base_url: str = "https://phim.nguonc.com"
    catalog_autosync: bool = True
    catalog_refresh_seconds: int = 21600
    cookie_secure: bool = False
    session_days: int = 14
    tmdb_key: str = ""
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")


settings = Settings()
