import { describe,it,expect } from 'vitest';
import { pbkdf2Sync } from 'node:crypto';
import { hashPassword,verifyPassword,tokenHash,DUMMY_HASH } from '../src/passwords';
describe('existing PBKDF2/session compatibility',() => {
  it('matches CPython PBKDF2-SHA256, including Unicode passwords and 600,000 rounds',async () => {
    const salt = Uint8Array.from({ length:16 },(_,i) => i);
    const password = 'Mật-khẩu-🌧️-2026';
    const expected = 'pbkdf2_sha256$600000$'+Buffer.from(salt).toString('base64')+'$'+
      pbkdf2Sync(password,salt,600000,32,'sha256').toString('base64');
    expect(await hashPassword(password,salt)).toBe(expected);
    expect(await verifyPassword(password,expected)).toBe(true);
    expect(await verifyPassword('wrong',expected)).toBe(false);
  },15000);
  it('rejects malformed hashes and unsafe iteration counts',async () => {
    for (const hash of ['','bcrypt$123','pbkdf2_sha256$99999$AA==$AA==','pbkdf2_sha256$2000001$AA==$AA=='])
      expect(await verifyPassword('anything',hash)).toBe(false);
    expect(DUMMY_HASH.startsWith('pbkdf2_sha256$600000$')).toBe(true);
  });
  it('uses the same SHA-256 session hashes as Python',async () => {
    expect(await tokenHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
