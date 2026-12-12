"""Profile-only API for the live, page-at-a-time application."""
import json
from typing import Annotated
from fastapi import APIRouter,Depends,HTTPException,Path,Request
from sqlalchemy import text
from sqlalchemy.orm import Session
from .auth import resolve_viewer
from .db import get_db
from .personal_input import validate

router=APIRouter(prefix='/api')
Viewer=Annotated[str,Depends(resolve_viewer)]
DB=Annotated[Session,Depends(get_db)]
Slug=Annotated[str,Path(min_length=1,max_length=300,pattern=r'^[a-z0-9][a-z0-9_-]*$')]


@router.get('/viewer')
def viewer(profile: Viewer):return {'guest':False}


def rows(db,profile,kind,slug=None):
    sql='SELECT value FROM cinevo_personal WHERE profile_id=:p AND kind=:k'
    if slug:sql+=' AND slug=:slug'
    return list(db.scalars(text(sql+' ORDER BY updated_at DESC,slug'),{'p':profile,'k':kind,'slug':slug}))


@router.get('/favorites')
def favorites(profile: Viewer,db: DB):return {'items':rows(db,profile,'saved'),'likes':rows(db,profile,'likes')}


@router.get('/continue')
def history(profile: Viewer,db: DB):return {'items':[v for v in rows(db,profile,'history') if not v['progress']['completed']]}


@router.get('/library/{slug}')
def library(slug: Slug,profile: Viewer,db: DB):
    return {'favorite':bool(rows(db,profile,'saved',slug)),'progress':[v['progress'] for v in rows(db,profile,'history',slug)]}


@router.put('/favorites/{slug}')
@router.put('/likes/{slug}')
@router.post('/progress/{slug}')
async def save(slug: Slug,request: Request,profile: Viewer,db: DB):
    kind={'favorites':'saved','likes':'likes','progress':'history'}[request.url.path.split('/')[-2]]
    raw=bytearray()
    async for chunk in request.stream():
        if len(raw)+len(chunk)>16384:raise HTTPException(413,'Dữ liệu quá lớn.')
        raw.extend(chunk)
    try:
        item=validate(slug,json.loads(raw))
        if ('progress' in item)!=(kind=='history'):raise ValueError()
    except (ValueError,TypeError):raise HTTPException(422,'Thông tin phim không hợp lệ.') from None
    saved=db.scalar(text('SELECT cinevo_save(:p,:k,CAST(:v AS jsonb))'),{'p':profile,'k':kind,'v':json.dumps(item)})
    db.commit()
    return {'saved':saved,'event_version':item['progress']['event_version']} if kind=='history' else {'favorite':True}


@router.delete('/favorites/{slug}')
@router.delete('/likes/{slug}')
def remove(slug: Slug,request: Request,profile: Viewer,db: DB):
    kind='likes' if '/likes/' in request.url.path else 'saved'
    db.execute(text('DELETE FROM cinevo_personal WHERE profile_id=:p AND kind=:k AND slug=:slug'),{'p':profile,'k':kind,'slug':slug})
    db.commit()
    return {'favorite':False}
