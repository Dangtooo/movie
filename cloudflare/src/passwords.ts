// Same format, salt size, digest and iteration policy as backend/app/auth.py.
// Pure JS fallback avoids Web Crypto runtimes that cap PBKDF2 at 100,000 iterations.
import { pbkdf2 } from 'node:crypto';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
const utf8 = new TextEncoder();
export const ITERATIONS = 600000;
async function derive(password: string, salt: Uint8Array, count: number) {
  try {
    return await new Promise<Uint8Array>((resolve,reject) =>
      pbkdf2(password,salt,count,32,'sha256',(error,digest) => error ? reject(error) : resolve(digest)));
  } catch {
    return pbkdf2Async(sha256,utf8.encode(password),salt,{ c:count,dkLen:32 });
  }
}
export function base64(bytes: Uint8Array) { return Buffer.from(bytes).toString('base64'); }
export function randomToken() { return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'); }
export async function tokenHash(token: string) { return Buffer.from(await crypto.subtle.digest('SHA-256', utf8.encode(token))).toString('hex'); }
export async function hashPassword(password: string, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const digest = await derive(password,salt,ITERATIONS);
  return `pbkdf2_sha256$${ITERATIONS}$${base64(salt)}$${base64(digest)}`;
}
export async function verifyPassword(password: string, encoded: string) {
  try {
    const parts = encoded.split('$');
    const count = Number(parts[1]);
    if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256' || !Number.isInteger(count) || count < 100000 || count > 2000000) return false;
    const expected = Buffer.from(parts[3], 'base64');
    const actual = await derive(password,Buffer.from(parts[2], 'base64'),count);
    let diff = actual.length ^ expected.length;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ (expected[i] ?? 0);
    return diff === 0;
  } catch { return false; }
}
// A real 600,000-iteration hash; unknown email and wrong password do the same KDF work.
export const DUMMY_HASH = 'pbkdf2_sha256$600000$HKM8NGMXcerR5sJPyYYTqQ==$FPvCqga/9CrllVtyodBwe8Y/jcoQUgsDb2LE7cdM6Vw=';
