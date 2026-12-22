// A small WebDAV server for the sync checks (W74): what RFC 4918 asks of MKCOL, PUT, GET, DELETE and PROPFIND, and
// as strict about it as Apache: 409 where the folder above is missing, 405 for a folder that is there, 412 for
// `If-None-Match: *` over a file. Files live in memory. `fail(n)` cuts the connection after n more requests, for
// interrupted runs; `log` has each request's method and path, never its headers.
import { createHash } from 'node:crypto';
import http from 'node:http';

export async function startWebdav({ port = 0, user = 'ada', password = 'pass wörd' } = {}) {
  const folders = new Set(['/dav/']);
  const files = new Map();
  const log = [];
  let left = Infinity;
  const auth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  const parent = (path) => path.replace(/[^/]+\/?$/, '');
  const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const reply = (status, text = '', headers = {}) => { res.writeHead(status, { 'Content-Length': Buffer.byteLength(text), ...headers }); res.end(text); };
    log.push(`${req.method} ${path}`);
    // The request is done, or not even begun, and its answer never comes.
    if (--left < 0) return void req.socket.destroy();
    if (req.headers.authorization !== auth) return reply(401, '', { 'WWW-Authenticate': 'Basic realm="dav"' });
    const folder = path.endsWith('/') ? path : `${path}/`;
    switch (req.method) {
      case 'MKCOL':
        if (folders.has(folder) || files.has(path)) return reply(405);
        if (!folders.has(parent(folder))) return reply(409);
        folders.add(folder);
        return reply(201);
      case 'PUT':
        if (path.endsWith('/') || folders.has(folder)) return reply(405);
        if (!folders.has(parent(path))) return reply(409);
        if (Number(req.headers['content-length'] ?? body.length) !== body.length) return reply(400);
        if (req.headers['if-none-match'] === '*' && files.has(path)) return reply(412);
        files.set(path, body);
        return reply(201);
      case 'GET':
        if (!files.has(path)) return reply(404);
        res.writeHead(200, { 'Content-Length': files.get(path).length, 'Content-Type': 'application/octet-stream', ETag: `"${createHash('md5').update(files.get(path)).digest('hex')}"` });
        return res.end(files.get(path));
      case 'DELETE':
        if (files.delete(path)) return reply(204);
        return reply(404);
      case 'PROPFIND': {
        if (!folders.has(folder)) return reply(404);
        if (req.headers.depth !== '1') return reply(403);
        const entry = (at, size) => `<D:response><D:href>${escape(encodeURI(at))}</D:href><D:propstat><D:prop>${size === undefined ? '<D:resourcetype><D:collection/></D:resourcetype>' : `<D:getcontentlength>${size}</D:getcontentlength><D:resourcetype/>`}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
        const inside = [...[...folders].filter((f) => f !== folder && parent(f) === folder).map((f) => entry(f)), ...[...files].filter(([f]) => parent(f) === folder).map(([f, b]) => entry(f, b.length))];
        return reply(207, `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${entry(folder)}${inside.join('')}</D:multistatus>`, { 'Content-Type': 'application/xml; charset=utf-8' });
      }
      default:
        return reply(405);
    }
  });
  await new Promise((done, failed) => { server.once('error', failed); server.listen(port, '127.0.0.1', done); });
  return {
    url: `http://127.0.0.1:${server.address().port}/dav`,
    user, password, files, log,
    fail: (n) => { left = n; },
    heal: () => { left = Infinity; },
    stop: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
  };
}
