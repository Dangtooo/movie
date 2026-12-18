"""Password accounts and revocable server sessions. No bearer tokens in browser storage."""
import base64
import hashlib
import hmac
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from .auth_inputs import LoginInput, RegisterInput
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import settings
from .db import Account, AccountSession, AuthRate, Favorite, WatchProgress, ViewerProfile, get_db, insert_for, now

router = APIRouter(prefix="/api/auth", tags=["Account"])
DB = Annotated[Session, Depends(get_db)]
COOKIE = "cinevo_session"
ITERATIONS = 600000


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${base64.b64encode(salt).decode()}${base64.b64encode(digest).decode()}"


def verify_password(password, encoded):
    try:
        algorithm, count, salt, expected = encoded.split("$")
        if algorithm != "pbkdf2_sha256" or not 100000 <= int(count) <= 2000000:
            return False
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), base64.b64decode(salt), int(count))
        return hmac.compare_digest(actual, base64.b64decode(expected))
    except (ValueError, UnicodeError):
        return False


DUMMY_HASH = hash_password("not-an-account-password")


def user_json(account):
    return {"id": account.id, "email": account.email, "name": account.name}


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def current_account(request, db):
    if hasattr(request.state, "auth_account"):
        return request.state.auth_account
    token = request.cookies.get(COOKIE, "")
    account = None
    if 32 <= len(token) <= 128:
        account = db.scalar(select(Account).join(AccountSession).join(ViewerProfile, ViewerProfile.id == Account.profile_id)
                            .where(AccountSession.token_hash == token_hash(token), AccountSession.expires_at > now(),
                                   ViewerProfile.retired.is_(False)))
    request.state.auth_account = account
    return account


def set_guest_cookie(response, profile):
    response.set_cookie("viewer", profile.id, httponly=True, samesite="lax", secure=settings.cookie_secure,
                        max_age=365 * 86400, path="/")


def valid_guest(request, db):
    token = request.cookies.get("viewer", "")
    profile = db.get(ViewerProfile, token) if len(token) == 36 else None
    if not profile or profile.retired:
        return None
    # Knowing an old anonymous UUID must never grant access to an account profile.
    if db.scalar(select(Account.id).where(Account.profile_id == profile.id)):
        return None
    return profile


def require_account(request: Request, db: DB):
    account = current_account(request, db)
    if not account:
        raise HTTPException(401, "Vui lòng đăng nhập để xem phim.")
    return account


def resolve_viewer(request: Request, response: Response, db: DB):
    account = require_account(request, db)
    expected = request.headers.get("x-cinevo-identity")
    if expected and expected != (account.id if account else "guest"):
        raise HTTPException(409, "Phiên tài khoản đã thay đổi. Vui lòng tải lại.")
    return account.profile_id


def merge_guest(request, db, target):
    if settings.personal_only:return
    guest = valid_guest(request, db)
    if not guest:
        return
    favorites = db.scalars(select(Favorite).where(Favorite.profile_id == guest.id)).all()
    for row in favorites:
        stmt = insert_for(db, Favorite).values(profile_id=target, movie_id=row.movie_id, created_at=row.created_at)
        db.execute(stmt.on_conflict_do_nothing(index_elements=["profile_id", "movie_id"]))
    progress = db.scalars(select(WatchProgress).where(WatchProgress.profile_id == guest.id)).all()
    for row in progress:
        values = {key: getattr(row, key) for key in ("movie_id", "server", "episode_slug", "episode_name",
                  "event_version", "position", "duration", "completed", "updated_at")}
        values["profile_id"] = target
        stmt = insert_for(db, WatchProgress).values(**values)
        db.execute(stmt.on_conflict_do_update(index_elements=["profile_id", "movie_id", "server", "episode_slug"],
                   set_={key: value for key, value in values.items() if key not in ("profile_id", "movie_id", "server", "episode_slug")},
                   where=WatchProgress.event_version < row.event_version))
    db.execute(delete(Favorite).where(Favorite.profile_id == guest.id))
    db.execute(delete(WatchProgress).where(WatchProgress.profile_id == guest.id))
    guest.retired = True


def throttle(request, db, email):
    stamp = int(time.time())
    ip = request.client.host if request.client else "local"
    db.execute(delete(AuthRate).where(AuthRate.expires_at <= now()))
    blocked = 0
    for label, value, seconds, limit in (("ip", ip, 60, 60), ("email", email, 600, 10)):
        window = stamp // seconds
        bucket = hashlib.sha256((label + ":" + value).encode()).hexdigest()
        expires = datetime.fromtimestamp((window + 1) * seconds, timezone.utc)
        stmt = insert_for(db, AuthRate).values(bucket=bucket, window=window, hits=1, expires_at=expires)
        hits = db.execute(stmt.on_conflict_do_update(index_elements=["bucket", "window"],
                          set_={"hits": AuthRate.hits + 1}).returning(AuthRate.hits)).scalar_one()
        if hits > limit:
            blocked = max(blocked, (window + 1) * seconds - stamp)
    db.commit()
    if blocked:
        raise HTTPException(429, "Bạn thử quá nhiều lần. Vui lòng đợi rồi thử lại.", headers={"Retry-After": str(blocked)})


def start_session(account, response, db):
    raw = secrets.token_urlsafe(32)
    lifetime = max(1, min(30, settings.session_days)) * 86400
    db.execute(delete(AccountSession).where(AccountSession.expires_at <= now()))
    db.add(AccountSession(token_hash=token_hash(raw), account_id=account.id, expires_at=now() + timedelta(seconds=lifetime)))
    return raw, lifetime


def write_session(response, raw, lifetime):
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(COOKIE, raw, max_age=lifetime, path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")


@router.get("/me")
def me(request: Request, response: Response, db: DB):
    account = current_account(request, db)
    response.headers["Cache-Control"] = "no-store"
    if not account and request.cookies.get(COOKIE):
        response.delete_cookie(COOKIE, path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")
    return {"user": user_json(account) if account else None}


@router.post("/register", status_code=201)
def register(body: RegisterInput, request: Request, response: Response, db: DB):
    if current_account(request, db):
        raise HTTPException(409, "Bạn đã đăng nhập. Hãy đăng xuất trước khi tạo tài khoản khác.")
    throttle(request, db, body.email)
    if db.scalar(select(Account.id).where(Account.email == body.email)):
        raise HTTPException(409, "Email này đã được đăng ký.")
    account = Account(id=str(uuid.uuid4()), email=body.email, name=body.name,
                      password_hash=hash_password(body.password.get_secret_value()), profile_id=str(uuid.uuid4()))
    try:
        db.add(ViewerProfile(id=account.profile_id))
        db.flush()
        db.add(account)
        db.flush()
        merge_guest(request, db, account.profile_id)
        raw, lifetime = start_session(account, response, db)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Không thể tạo tài khoản với email này.") from None
    write_session(response, raw, lifetime)
    return {"user": user_json(account)}


@router.post("/login")
def login(body: LoginInput, request: Request, response: Response, db: DB):
    if current_account(request, db):
        raise HTTPException(409, "Bạn đã đăng nhập.")
    throttle(request, db, body.email)
    account = db.scalar(select(Account).where(Account.email == body.email))
    valid = verify_password(body.password.get_secret_value(), account.password_hash if account else DUMMY_HASH)
    if not account or not valid:
        raise HTTPException(401, "Email hoặc mật khẩu không đúng.")
    merge_guest(request, db, account.profile_id)
    raw, lifetime = start_session(account, response, db)
    db.commit()
    write_session(response, raw, lifetime)
    return {"user": user_json(account)}


class DeleteAccountInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: SecretStr = Field(min_length=1, max_length=128)


@router.delete("/account")
def delete_account(body: DeleteAccountInput, request: Request, response: Response, db: DB):
    if not settings.personal_only:
        raise HTTPException(404, "Không hỗ trợ trên hệ thống này.")
    account = current_account(request, db)
    if not account:
        raise HTTPException(401, "Vui lòng đăng nhập lại.")
    changed = HTTPException(409, "Phiên tài khoản đã thay đổi. Vui lòng tải lại.")
    if request.headers.get("X-Cinevo-Identity") != account.id:
        raise changed
    uid, profile, encoded = account.id, account.profile_id, account.password_hash
    throttle(request, db, account.email)
    if not verify_password(body.password.get_secret_value(), encoded):
        raise HTTPException(403, "Mật khẩu không đúng.")
    # Recheck the exact session and credentials at deletion time. The personal
    # schema cascades this single profile deletion to data, account and sessions.
    owner = select(Account.profile_id).join(AccountSession).where(
        Account.id == uid, Account.password_hash == encoded,
        AccountSession.token_hash == token_hash(request.cookies[COOKIE]),
        AccountSession.expires_at > now())
    removed = db.scalar(delete(ViewerProfile).where(
        ViewerProfile.id == profile, ViewerProfile.id.in_(owner), ViewerProfile.retired.is_(False)
    ).returning(ViewerProfile.id).execution_options(synchronize_session=False))
    if not removed:
        raise changed
    db.commit()
    response.delete_cookie(COOKIE, path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")
    return {"user": None}


@router.post("/logout")
def logout(request: Request, response: Response, db: DB):
    token = request.cookies.get(COOKIE, "")
    if token:
        db.execute(delete(AccountSession).where(AccountSession.token_hash == token_hash(token)))
    db.commit()
    response.delete_cookie(COOKIE, path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")
    response.delete_cookie("viewer", path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")
    response.headers["Cache-Control"] = "no-store"
    return {"user": None}
