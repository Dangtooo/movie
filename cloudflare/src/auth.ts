import type { Context } from 'hono';
import { ApiError, type Account, type Env } from './types';
import { Database } from './db';
import { source } from './source';
import { tokenHash, randomToken, hashPassword, verifyPassword, DUMMY_HASH } from './passwords';
import { jsonBody } from './validation';

export type AppEnv = { Bindings: Env; Variables: { db: Database; account: Account | null } };
type Ctx = Context<AppEnv>;
export function cookie(request: Request, key: string) {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const i = part.indexOf('='); if (part.slice(0, i).trim() === key) return part.slice(i + 1).trim();
  }
  return '';
}
export const userJson = (a: Account | null) => a ? { id: a.id, email: a.email, name: a.name } : null;
export function sessionCookie(token: string, lifetime = 0) {
  return `cinevo_session=${token}; Max-Age=${lifetime}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}
export async function currentAccount(c: Ctx): Promise<Account | null> {
  const cached = c.get('account'); if (cached !== undefined) return cached;
  const token = cookie(c.req.raw, 'cinevo_session');
  let account: Account | null = null;
  if (token.length >= 32 && token.length <= 128) {
    account = (await c.get('db').query<Account>(`SELECT a.id,a.email,a.name,a.profile_id
      FROM accounts a JOIN account_sessions s ON s.account_id=a.id
      JOIN viewer_profiles p ON p.id=a.profile_id
      WHERE s.token_hash=$1 AND s.expires_at>now() AND NOT p.retired`, [await tokenHash(token)]))[0] ?? null;
  }
  c.set('account', account); return account;
}
export async function requireAccount(c: Ctx, identity = false) {
  const account = await currentAccount(c);
  if (!account) throw new ApiError(401, 'Vui lòng đăng nhập để xem phim.');
  const expected = c.req.header('X-Cinevo-Identity');
  if (identity && expected && expected !== account.id) throw new ApiError(409, 'Phiên tài khoản đã thay đổi. Vui lòng tải lại.');
  return account;
}
async function throttle(c: Ctx, email: string) {
  const db = c.get('db'); const stamp = Math.floor(Date.now() / 1000);
  // Cloudflare overwrites this header. Do not trust X-Forwarded-For supplied by clients.
  const ip = c.req.header('CF-Connecting-IP') ?? 'local';
  let blocked = 0;
  await db.transaction(async () => {
    await db.query('DELETE FROM auth_rate_limits WHERE expires_at<=now()');
    for (const [label, value, seconds, limit] of [['ip',ip,60,60],['email',email,600,10]] as const) {
      const window = Math.floor(stamp / seconds);
      const rows = await db.query(`INSERT INTO auth_rate_limits (bucket,"window",hits,expires_at)
        VALUES ($1,$2,1,$3) ON CONFLICT (bucket,"window") DO UPDATE
        SET hits=auth_rate_limits.hits+1 RETURNING hits`,
        [await tokenHash(label + ':' + value),window,new Date((window + 1) * seconds * 1000)]);
      if (rows[0].hits > limit) blocked = Math.max(blocked, (window + 1) * seconds - stamp);
    }
  }); // Commit failed attempts too; throwing inside this transaction would undo the limit.
  if (blocked) throw new ApiError(429, 'Bạn thử quá nhiều lần. Vui lòng đợi rồi thử lại.', { 'Retry-After': String(blocked) });
}
async function mergeGuest(c: Ctx, target: string) {
  if(c.env.PERSONAL_ONLY==='true')return;
  const guest = cookie(c.req.raw, 'viewer'); if (guest.length !== 36) return;
  const db = c.get('db');
  const rows = await db.query(`SELECT id FROM viewer_profiles p WHERE id=$1 AND NOT retired
    AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.profile_id=p.id) FOR UPDATE`, [guest]);
  if (!rows.length) return;
  await db.query(`INSERT INTO favorites (profile_id,movie_id,created_at)
    SELECT $1,movie_id,created_at FROM favorites WHERE profile_id=$2
    ON CONFLICT (profile_id,movie_id) DO NOTHING`, [target,guest]);
  await db.query(`INSERT INTO watch_progress
    (profile_id,movie_id,server,episode_slug,episode_name,event_version,position,duration,completed,updated_at)
    SELECT $1,movie_id,server,episode_slug,episode_name,event_version,position,duration,completed,updated_at
    FROM watch_progress WHERE profile_id=$2
    ON CONFLICT (profile_id,movie_id,server,episode_slug) DO UPDATE SET
      episode_name=EXCLUDED.episode_name,event_version=EXCLUDED.event_version,position=EXCLUDED.position,
      duration=EXCLUDED.duration,completed=EXCLUDED.completed,updated_at=EXCLUDED.updated_at
    WHERE watch_progress.event_version<EXCLUDED.event_version`, [target,guest]);
  await db.query('DELETE FROM favorites WHERE profile_id=$1', [guest]);
  await db.query('DELETE FROM watch_progress WHERE profile_id=$1', [guest]);
  await db.query('UPDATE viewer_profiles SET retired=true WHERE id=$1', [guest]);
}
async function startSession(c: Ctx, account: Account) {
  const raw = randomToken(); const configured = Number(c.env.SESSION_DAYS ?? 14);
  const lifetime = Math.max(1, Math.min(30, Number.isFinite(configured) ? Math.trunc(configured) : 14)) * 86400;
  const db = c.get('db');
  await db.query('DELETE FROM account_sessions WHERE expires_at<=now()');
  await db.query(`INSERT INTO account_sessions (token_hash,account_id,expires_at,created_at)
    VALUES ($1,$2,$3,now())`, [await tokenHash(raw),account.id,new Date(Date.now()+lifetime*1000)]);
  return { raw, lifetime };
}
export async function deleteAccount(c: Ctx) {
  if(c.env.PERSONAL_ONLY!=='true')throw new ApiError(404,'Không hỗ trợ trên hệ thống này.');
  const account=await requireAccount(c,true);
  const changed=new ApiError(409,'Phiên tài khoản đã thay đổi. Vui lòng tải lại.');
  if(c.req.header('X-Cinevo-Identity')!==account.id)throw changed;
  const body=await jsonBody(c.req.raw,true);
  if(Object.keys(body).length!==1||typeof body.password!=='string'||!body.password||Array.from(body.password).length>128)
    throw new ApiError(422,'Mật khẩu không hợp lệ.');
  await throttle(c,account.email);
  const db=c.get('db');
  const [row]=await db.query('SELECT password_hash FROM accounts WHERE id=$1',[account.id]);
  if(!row)throw changed;
  if(!await verifyPassword(body.password,row.password_hash))throw new ApiError(403,'Mật khẩu không đúng.');
  // Personal schema: profile -> personal records + account -> all sessions.
  const removed=await db.query(`DELETE FROM viewer_profiles p USING accounts a, account_sessions s
    WHERE p.id=$1 AND NOT p.retired AND a.profile_id=p.id AND a.id=$2 AND a.password_hash=$3
    AND s.account_id=a.id AND s.token_hash=$4 AND s.expires_at>now() RETURNING p.id`,
    [account.profile_id,account.id,row.password_hash,await tokenHash(cookie(c.req.raw,'cinevo_session'))]);
  if(!removed.length)throw changed;
  c.header('Set-Cookie',sessionCookie(''));
  return c.json({user:null});
}
export async function authenticate(c: Ctx, register: boolean) {
  const body = await jsonBody(c.req.raw, true);
  // Use the original Python/Pydantic validators verbatim (including Unicode/email normalization).
  const values = await source(c.env, { operation:'credentials',signup:register,params:body });
  if (await currentAccount(c)) throw new ApiError(409, register
    ? 'Bạn đã đăng nhập. Hãy đăng xuất trước khi tạo tài khoản khác.' : 'Bạn đã đăng nhập.');
  await throttle(c, values.email);
  const db = c.get('db');
  let account = (await db.query<Account>('SELECT * FROM accounts WHERE email=$1', [values.email]))[0];
  let session: { raw: string; lifetime: number };
  if (register) {
    if (account) throw new ApiError(409, 'Email này đã được đăng ký.');
    const encoded = await hashPassword(body.password);
    account = { id:crypto.randomUUID(),profile_id:crypto.randomUUID(),email:values.email,name:values.name };
    try {
      session = await db.transaction(async () => {
        await db.query('INSERT INTO viewer_profiles (id,retired,created_at) VALUES ($1,false,now())', [account.profile_id]);
        await db.query(`INSERT INTO accounts (id,email,name,password_hash,profile_id,created_at)
          VALUES ($1,$2,$3,$4,$5,now())`, [account.id,account.email,account.name,encoded,account.profile_id]);
        await mergeGuest(c,account.profile_id); return startSession(c,account);
      });
    } catch (e: any) {
      if (e.code === '23505') throw new ApiError(409, 'Không thể tạo tài khoản với email này.');
      throw e;
    }
  } else {
    const valid = await verifyPassword(body.password, account?.password_hash ?? DUMMY_HASH);
    if (!account || !valid) throw new ApiError(401, 'Email hoặc mật khẩu không đúng.');
    session = await db.transaction(async () => {
      await mergeGuest(c, account.profile_id); return startSession(c,account);
    });
  }
  c.header('Set-Cookie',sessionCookie(session.raw,session.lifetime));
  return c.json({ user:userJson(account) }, register ? 201 : 200);
}
