"""Default staged cycle. Provider backfill/delta -> offline dedup -> TMDB -> publish."""
from .catalog_command import main

if __name__ == "__main__":
    main("sync_catalog")
