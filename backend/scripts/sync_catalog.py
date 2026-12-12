"""Provider backfill/delta in parallel, offline dedup, then provider read model."""
from .catalog_command import main

if __name__ == "__main__":
    main("sync_catalog")
