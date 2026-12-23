// Local Wrangler entry only. Production continues to use src/index.ts.
import worker from '../src/index.ts';
import page from '../test.html';

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname !== '127.0.0.1' || request.method !== 'GET') {
      return new Response('Forbidden', { status: 403 });
    }
    if (url.pathname === '/') {
      return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    // Only requests from this local page may simulate the production frontend.
    if (request.headers.get('Referer') !== `${url.origin}/`) {
      return new Response('Forbidden', { status: 403 });
    }
    const local = new Request(request);
    local.headers.set('Origin', 'https://ff14.tw');
    return worker.fetch(local, env, ctx);
  },
};
