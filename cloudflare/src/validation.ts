import { ApiError } from './types';
const authMessage = 'Thông tin chưa hợp lệ. Kiểm tra email, tên và độ dài mật khẩu.';
function fail(auth = false): never { throw new ApiError(422, auth ? authMessage : 'Thông tin chưa hợp lệ.'); }
export function slug(value: string) { if (value.length > 300 || !/^[a-z0-9][a-z0-9_-]*$/.test(value)) fail(); return value; }
const length = (s: string) => Array.from(s).length;
export async function jsonBody(request: Request, auth = false): Promise<Record<string, any>> {
  // Enforce actual bytes too, not only an untrusted Content-Length header.
  const maximum = auth ? 8192 : 16384;
  const reader = request.body?.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      total += value.byteLength;
      if (total > maximum) { await reader.cancel(); throw new ApiError(413, 'Nội dung gửi lên quá lớn.'); }
      chunks.push(value);
    }
  }
  try {
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(auth);
    return body;
  } catch (e) { if (e instanceof ApiError) throw e; return fail(auth); }
}
export function listingParams(url: URL) {
  const p = url.searchParams;
  const integer = (key: string, fallback: number | null, min: number, max: number) => {
    if (!p.has(key)) return fallback;
    const raw = p.get(key)!; if (!/^[+-]?\d+$/.test(raw.trim())) fail();
    const value = Number(raw); if (!Number.isSafeInteger(value) || value < min || value > max) fail();
    return value;
  };
  const choice = (key: string, values: string[], fallback: string) => {
    const value = p.get(key) ?? fallback; if (!values.includes(value)) fail(); return value;
  };
  const keyword = p.get('keyword') ?? ''; if (length(keyword) > 200) fail();
  const tag = (key: string) => { const value = p.get(key) ?? ''; if (value.length > 100 || !/^[a-z0-9-]*$/.test(value)) fail(); return value; };
  return { page: integer('page', 1, 1, 100000)!, keyword: keyword.trim(),
    type: choice('type', ['', 'phim-le', 'phim-bo', 'hoat-hinh', 'tv-shows'], ''),
    category: tag('category'), country: tag('country'), year: integer('year', null, 1880, 2100),
    sort_field: choice('sort_field', ['', 'modified.time', '_id', 'year'], ''),
    sort_type: choice('sort_type', ['asc', 'desc'], 'desc'), limit: integer('limit', 24, 1, 64)! };
}
