export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, env.BACKEND_URL);
  const headers = new Headers(request.headers);
  if (headers.has('Origin')) headers.set('Origin', target.origin);
  return fetch(new Request(target, {
    method: request.method, headers, body: request.body, redirect: 'manual',
  }));
}