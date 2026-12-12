"""Private Workers adapter. Reuse the existing provider normalizers, retries and IDs."""
from typing import Literal
from copy import copy
from fastapi import FastAPI, Request
from pydantic import BaseModel, Field, ValidationError
from .auth_inputs import LoginInput, RegisterInput
from .schemas import ProgressInput
from .personal_input import validate as validate_personal
from .kkphim import KKPhimClient, UpstreamError
from .nguonc import NguonCClient
from .identity import fold


class SourceRequest(BaseModel):
    operation: Literal["listing", "detail", "artwork", "catalog", "discovery", "fold", "credentials", "progress_input", "personal_input"]
    refresh: bool = False
    signup: bool = False
    slug: str = Field(default="", max_length=300)
    provider: Literal["", "kk", "nc"] = ""
    kind: Literal["the-loai", "quoc-gia"] = "the-loai"
    params: dict = {}
    categories: list[dict] = []
    countries: list[dict] = []


def create_source_app(transport=None):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    primary = KKPhimClient("https://phimapi.com", transport=transport)
    secondary = NguonCClient("https://phim.nguonc.com", transport=transport)
    # Edge breaker is persisted by the Hono/DB layer; no hidden request retries.
    primary.max_attempts=secondary.max_attempts=1
    app.state.primary, app.state.secondary = primary, secondary

    @app.exception_handler(UpstreamError)
    async def upstream_error(request, error):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=error.status_code,content={'detail':error.detail},
            headers={**(error.headers or {}),'X-Cinevo-Upstream-Status':str(error.upstream_status),
                     'X-Cinevo-Upstream-Reason':error.reason})

    @app.post("/internal")
    async def dispatch(body: SourceRequest, request: Request):
        if body.operation == "personal_input":
            try:return validate_personal(body.slug,body.params)
            except (ValueError,TypeError):
                from fastapi import HTTPException
                raise HTTPException(422,"Thông tin phim không hợp lệ.") from None
        if body.operation == "progress_input":
            try:
                return ProgressInput.model_validate(body.params).model_dump()
            except ValidationError:
                from fastapi import HTTPException
                raise HTTPException(422, "Thông tin chưa hợp lệ.") from None
        if body.operation == "credentials":
            try:
                value = (RegisterInput if body.signup else LoginInput).model_validate(body.params)
            except (ValidationError, UnicodeError):
                from fastapi import HTTPException
                raise HTTPException(422, "Thông tin chưa hợp lệ. Kiểm tra email, tên và độ dài mật khẩu.") from None
            return {"email": value.email, "name": getattr(value, "name", "")}
        if body.operation == "fold":
            return {"value": fold(body.params.get("keyword", ""))}
        if body.operation == "listing":
            return await primary.listing(**body.params)
        if body.operation == "catalog":
            return await primary.catalog(body.kind)
        if body.operation == "artwork":
            return await primary.artwork(body.slug)
        if body.operation == "discovery":
            return {"configured":False,"trending":[],"popular":[],"top_rated":[]}
        # Canonical filters are supplied from the same active Postgres snapshot.
        local_secondary = copy(secondary)
        local_secondary.canonical = {
            "category": {fold(t["name"]): t for t in body.categories},
            "country": {fold(t["name"]): t for t in body.countries},
        }
        if body.provider:
            return await (primary if body.provider == "kk" else local_secondary).detail(body.slug,refresh=body.refresh)
        from fastapi import HTTPException
        try:
            return await primary.detail(body.slug,refresh=body.refresh)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            return await local_secondary.detail(body.slug,refresh=body.refresh)

    return app
