"""Check the configured TMDB v3 key without printing it or touching the database."""
import asyncio
from app.config import settings
from app.tmdb_catalog import TmdbClient


async def main():
    if not settings.tmdb_key:
        print("TMDB_KEY is missing; set it server-side, never in frontend/chat.")
        raise SystemExit(2)
    client=TmdbClient(settings.tmdb_key)
    client.max_attempts=1
    try:
        result=await client.get('/configuration')
        print("TMDB authentication OK." if result.get('images') else "Unexpected TMDB response.")
    except Exception as error:
        print("TMDB authentication/request failed; HTTP",getattr(error,'upstream_status','unknown'))
        raise SystemExit(2) from None
    finally:
        await client.close()


if __name__=='__main__':
    asyncio.run(main())
