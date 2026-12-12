"""Validate a user's own bookmark/resume snapshot. Never publish client data globally."""
import hashlib
import re
from urllib.parse import urlsplit
from pydantic import BaseModel,ConfigDict,Field
from .schemas import ProgressInput


class Card(BaseModel):
    model_config=ConfigDict(extra='forbid')
    name: str=Field(min_length=1,max_length=500)
    poster_url: str=Field(default='',max_length=2000)
    year: int|None=Field(default=None,ge=1800,le=2200)
    provider: str=Field(pattern='^(kk|nc)$')
    sourceSlug: str=Field(min_length=1,max_length=300,pattern=r'^[a-z0-9][a-z0-9_-]*$')


def validate(slug,body):
    if not isinstance(body,dict):raise ValueError('Expected an object')
    data=dict(body)
    card=Card.model_validate(data.pop('movie',None))
    expected=card.sourceSlug if card.provider=='kk' else 'film-'+hashlib.sha256(('nc:'+card.sourceSlug).encode()).hexdigest()[:24]
    if expected!=slug:raise ValueError('Incorrect public slug')
    url=urlsplit(card.poster_url)
    if url.path.lower().endswith(('.m3u8','.mp4','.m4s','.ts')) or url.scheme!='https' or not url.hostname or url.username or url.password or url.query or url.fragment:
        card.poster_url=''
    result={**card.model_dump(),'slug':slug}
    if data:
        name=data.pop('episode_name',None)
        if not isinstance(name,str) or not 1<=len(name)<=300:raise ValueError('Invalid episode')
        progress=ProgressInput.model_validate(data)
        if not re.fullmatch('[a-f0-9]{16}',progress.server) or not progress.event_version:
            raise ValueError('Invalid progress')
        duration=progress.duration or 0
        position=progress.position
        if position is not None and duration:position=min(position,duration)
        result['progress']={**progress.model_dump(),'episode_name':name,'position':position,
                            'completed':bool(duration and position is not None and position>=duration*.95)}
    return result
