from datetime import timedelta

from sqlalchemy import select

from app.auth import COOKIE, token_hash, verify_password
from app.db import Account, AccountSession, ViewerProfile, Favorite, WatchProgress, now, store_movie
from app.kkphim import normalize_detail
import uuid
import pytest


@pytest.mark.parametrize('method,path', [('get',path) for path in ['/api/movies','/api/movies/phim-thu','/api/movies/phim-thu/images','/api/featured','/api/catalogs','/api/catalog-status','/api/discovery','/api/viewer','/api/favorites','/api/library/phim-thu','/api/continue']]+[('put','/api/favorites/phim-thu'),('delete','/api/favorites/phim-thu'),('post','/api/progress/phim-thu')])
def test_movie_endpoints_require_session_even_with_forged_viewer_cookie(clients,method,path):
    a,_,_=clients
    a.cookies.set('viewer',str(uuid.uuid4()))
    response=getattr(a,method)(path,json={}) if method=='post' else getattr(a,method)(path)
    assert response.status_code==401
    assert 'đăng nhập' in response.json()['detail']

from app.config import settings

CREDS = {'name':'Người xem thử','email':'viewer@example.com','password':'Cinevo-test-2026!'}


def register(client, **values):
    return client.post('/api/auth/register',json={**CREDS,**values})


def test_register_persists_hash_not_password_and_returns_only_public_user(clients):
    a,_,factory=clients
    response=register(a,email='  Viewer@Example.COM  ')
    assert response.status_code==201
    user=response.json()['user']
    assert user['email']=='viewer@example.com' and set(user)=={'id','name','email'}
    assert a.get('/api/auth/me').json()['user']==user
    assert 'httponly' in response.headers['set-cookie'].lower()
    assert 'samesite=lax' in response.headers['set-cookie'].lower()
    with factory() as db:
        account=db.scalar(select(Account))
        assert account.password_hash!=CREDS['password'] and verify_password(CREDS['password'],account.password_hash)
        assert db.scalar(select(AccountSession)).token_hash==token_hash(a.cookies.get(COOKIE))
        assert account.profile_id!=account.id


def test_login_logout_and_revocation(clients):
    a,b,_=clients
    register(a)
    first=a.cookies.get(COOKIE)
    assert b.post('/api/auth/login',json={'email':CREDS['email'],'password':CREDS['password']}).status_code==200
    assert a.post('/api/auth/logout').status_code==200
    assert a.get('/api/auth/me').json()['user'] is None
    a.cookies.set(COOKIE,first)
    assert a.get('/api/auth/me').json()['user'] is None
    assert b.get('/api/auth/me').json()['user']['email']==CREDS['email']


def test_wrong_password_and_unknown_user_have_identical_errors(clients):
    a,b,_=clients
    register(a)
    wrong=b.post('/api/auth/login',json={'email':CREDS['email'],'password':'wrong-password'})
    missing=b.post('/api/auth/login',json={'email':'missing@example.com','password':'wrong-password'})
    assert wrong.status_code==missing.status_code==401
    assert wrong.json()==missing.json()
    assert b.get('/api/auth/me').json()['user'] is None


def test_email_is_unique_case_insensitively(clients):
    a,b,_=clients
    register(a)
    response=register(b,email='VIEWER@example.com')
    assert response.status_code==409
    assert b.get('/api/auth/me').json()['user'] is None


def test_password_validation_does_not_reflect_secret(clients):
    a,_,_=clients
    for patch in [{'password':'short'},{'password':'x'*129},{'email':'not-email'},{'name':' '},{'profile_id':'spoofed'}]:
        response=register(a,**patch)
        assert response.status_code==422
        assert 'password' not in response.text and CREDS['password'] not in response.text


def test_legacy_guest_data_merge_does_not_allow_guest_access(clients,detail_payload):
    a,b,factory=clients
    old_guest=str(uuid.uuid4());a.cookies.set('viewer',old_guest)
    detail=normalize_detail(detail_payload)
    with factory() as db:
        db.add(ViewerProfile(id=old_guest));db.flush()
        movie=store_movie(db,detail)
        db.add(Favorite(profile_id=old_guest,movie_id=movie.id))
        db.add(WatchProgress(profile_id=old_guest,movie_id=movie.id,server=detail.episodes[0].id,episode_slug='tap-1',episode_name='Tập 1',position=42,duration=100,event_version=10))
        db.commit()
    assert a.get('/api/movies/phim-thu').status_code==401
    assert register(a).status_code==201
    assert a.get('/api/favorites').json()['items'][0]['slug']=='phim-thu'
    assert a.get('/api/library/phim-thu').json()['progress'][0]['position']==42
    b.cookies.set('viewer',old_guest)
    assert b.get('/api/favorites').status_code==401
    with factory() as db:
        assert db.get(ViewerProfile,old_guest).retired is True
        profile=db.scalar(select(Account)).profile_id
    b.cookies.set('viewer',profile)
    assert b.get('/api/favorites').status_code==401


def test_same_account_has_library_on_another_browser_and_other_account_is_isolated(clients):
    a,b,_=clients
    register(a);a.put('/api/favorites/phim-thu')
    assert b.post('/api/auth/login',json={'email':CREDS['email'],'password':CREDS['password']}).status_code==200
    assert len(b.get('/api/favorites').json()['items'])==1
    b.post('/api/auth/logout')
    register(b,email='other@example.com')
    assert b.get('/api/favorites').json()['items']==[]
    assert len(a.get('/api/favorites').json()['items'])==1


def test_logout_denies_movie_and_library_access(clients):
    a,_,_=clients
    register(a);a.put('/api/favorites/phim-thu')
    a.post('/api/auth/logout')
    assert a.get('/api/favorites').status_code==401
    assert a.get('/api/movies/phim-thu').status_code==401
    assert not a.cookies.get('viewer')
    assert a.get('/api/auth/me').json()['user'] is None


def test_expired_session_is_rejected(clients):
    a,_,factory=clients
    register(a)
    with factory() as db:
        session=db.scalar(select(AccountSession));session.expires_at=now()-timedelta(seconds=1);db.commit()
    assert a.get('/api/favorites').status_code==401
    assert a.get('/api/auth/me').json()['user'] is None
    assert a.get('/api/favorites').status_code==401


def test_mismatched_identity_header_cannot_write_to_new_account_cookie(clients):
    a,b,_=clients
    first=register(a).json()['user']['id']
    register(b,email='another@example.com')
    response=b.put('/api/favorites/phim-thu',headers={'X-Cinevo-Identity':first})
    assert response.status_code==409
    assert b.get('/api/favorites').json()['items']==[]


def test_auth_writes_reject_cross_origin(clients):
    a,_,_=clients
    for path in ['/api/auth/register','/api/auth/login','/api/auth/logout']:
        assert a.post(path,json=CREDS,headers={'Origin':'https://attacker.example'}).status_code==403
    assert a.get('/api/auth/me').json()['user'] is None


def test_login_rate_limit_is_persisted(clients):
    a,_,_=clients
    for _ in range(10):
        assert a.post('/api/auth/login',json={'email':'guess@example.com','password':'wrong'}).status_code==401
    response=a.post('/api/auth/login',json={'email':'guess@example.com','password':'wrong'})
    assert response.status_code==429 and int(response.headers['Retry-After'])>0


def test_secure_cookie_flag_when_configured(clients,monkeypatch):
    a,_,_=clients
    monkeypatch.setattr(settings,'cookie_secure',True)
    response=register(a)
    assert response.status_code==201 and '; Secure' in response.headers['set-cookie']
