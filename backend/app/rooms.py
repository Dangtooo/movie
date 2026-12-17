"""Single-process Docker relay. Production uses one Cloudflare Durable Object per room."""
import asyncio
import json
import math
import re
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

from .auth import current_account, token_hash
from .db import SessionLocal

router = APIRouter()
rooms = {}


def account_id(ws):
    with SessionLocal() as db:
        user = current_account(ws, db)
        return user.id if user else None


def sync_packet(raw):
    try:
        data = json.loads(raw)
        position, rate, playing = data['position'], data['rate'], data['playing']
        if type(playing) is not bool or any(type(x) not in (int, float) or not math.isfinite(x) for x in (position, rate)):
            return None
        if 0 <= position <= 604800 and .25 <= rate <= 4:
            return dict(type='sync', position=position, playing=playing, rate=rate)
    except (KeyError, TypeError, ValueError, OverflowError):
        return None


async def broadcast(peers, packet):
    for socket in list(peers):
        try:
            await asyncio.wait_for(socket.send_json(packet), 2)
        except (RuntimeError, OSError, WebSocketDisconnect, asyncio.TimeoutError):
            peers.pop(socket, None)


async def presence(peers):
    await broadcast(peers, dict(type='presence', count=len(peers), online=any(peers.values())))


@router.websocket('/api/rooms')
async def room(ws: WebSocket):
    origin = urlsplit(ws.headers.get('origin', ''))
    protocol = ws.headers.get('sec-websocket-protocol', '')
    match = re.fullmatch(r'cinevo\.(host|join)\.([a-f0-9]{64})\.([a-f0-9]{64})', protocol)
    if not match or origin.scheme not in ('http', 'https') or origin.netloc != ws.headers.get('host'):
        return await ws.close(1008)
    account = await run_in_threadpool(account_id, ws)
    if not account:
        return await ws.close(1008)
    role, key, film = match.groups()
    host = role == 'host'
    rid = token_hash(f'{account}:{key}:{film}') if host else key
    await ws.accept(subprotocol=protocol)
    if host:
        rooms.setdefault(rid, (film, {}))
    expected, peers = rooms.get(rid, (None, {}))
    if not host and (film != expected or not any(peers.values()) or len(peers) >= 12):
        return await ws.close(4003 if len(peers) >= 12 else 4004)
    leader = next((s for s in peers if peers[s]), None)
    peers[ws] = host
    try:
        if host and leader:
            peers.pop(leader, None)
            await leader.close(4005)
        await ws.send_json(dict(type='welcome', id=rid, host=host))
        await presence(peers)
        last, until = 0, time.monotonic() + 120
        while ws in peers:
            raw = await asyncio.wait_for(ws.receive_text(), max(0, until-time.monotonic()))
            if len(raw) > 256:
                return await ws.close(1008)
            if ws not in peers:
                continue
            now = time.monotonic()
            if not host:
                if raw == 'resync' and now-last >= 1.5:
                    last = now
                    owner = next((s for s in peers if peers[s]), None)
                    if owner:
                        await owner.send_json(dict(type='resync'))
                continue
            if raw == 'end':
                await asyncio.gather(*(s.close(4000) for s in list(peers)), return_exceptions=True)
                return
            if last > now + .07:
                continue
            last = max(now, last) + .07
            packet = sync_packet(raw)
            if packet:
                await broadcast(peers, packet)
    except asyncio.TimeoutError:
        await ws.close(4001)
    except (WebSocketDisconnect, RuntimeError, KeyError, OSError):
        pass
    finally:
        peers.pop(ws, None)
        if not peers and rooms.get(rid, (None, None))[1] is peers:
            rooms.pop(rid, None)
        else:
            await presence(peers)
