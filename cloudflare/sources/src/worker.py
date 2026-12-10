"""Private Cloudflare Python entrypoint.

The locked Pyodide httpx wheel uses JavaScript fetch (including abortable timeouts
and decompression). Keep the original clients/retries/normalizers unmodified.
No Uvicorn, SQLAlchemy or binary psycopg is bundled here.
"""
from workers import asgi
from app.edge_sources import create_source_app

app = create_source_app()
Default = asgi.entrypoint(app)
