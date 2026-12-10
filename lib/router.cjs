const { init, sql } = require('./db.cjs'),
  { fail } = require('./common.cjs'),
  { session, auth, origin, limit } = require('./auth.cjs'),
  projects = require('./projects.cjs'),
  marketplace = require('./marketplace.cjs');
async function body(req, maxBytes = 100000) {
  if (!req.headers['content-type']?.startsWith('application/json')) fail(415, 'Send JSON.');
  let s = '';
  if (req.body !== undefined)
    s = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  else {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > maxBytes) fail(413, 'Request too large.');
      chunks.push(Buffer.from(c));
    }
    s = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.byteLength(s) > maxBytes) fail(413, 'Request too large.');
  try {
    const b = JSON.parse(s);
    if (!b || Array.isArray(b) || typeof b !== 'object') throw 0;
    return b;
  } catch {
    fail(400, 'Invalid JSON object.');
  }
}
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const url = new URL(req.url, 'http://localhost'),
      path = (
        url.pathname === '/api/handler' || url.pathname === '/api/handler.js'
          ? url.searchParams.get('route') || ''
          : url.pathname.slice(5)
      )
        .split('/')
        .filter(Boolean),
      post = req.method === 'POST';
    if (!post && req.method !== 'GET') fail(405, 'Method unavailable.');
    if (post && req.headers.origin && req.headers.origin !== origin())
      fail(403, 'Unexpected website origin.');
    const isProjectUpload = path[0] === 'projects' && path[2] === 'files' && !path[3];
    const b = post ? await body(req, isProjectUpload ? 2900000 : 100000) : {};
    await init();
    let data;
    if (path[0] === 'demo' && post) {
      const createsRoom = ['start', 'reset'].includes(path[1]);
      await limit((createsRoom ? 'demo-create:' : 'demo-view:') + String(req.socket?.remoteAddress),
        createsRoom ? 20 : 120);
      data = await require('./demo.cjs').action(path[1], b, req, res);
    } else if (path[0] === 'auth') {
      if (post === ['session', 'callback'].includes(path[1])) fail(405, 'Incorrect method.');
      data = await auth(path[1], b, req, res, url);
      if (res.writableEnded) return;
    } else {
      const u = await session(req);
      if (!u) fail(401, 'Sign in or continue as guest.');
      if (path[0] === 'examples' && post && !path[1]) {
        if (u.role !== 'freelancer') fail(403, 'Open the client demo to review shared examples.');
        await limit('examples:' + u.id, 15);
        data = { project: await require('./examples.cjs').create(b.key, u.id) };
      } else if (path[0] === 'marketplace' && path[1] === 'brief' && post) {
        data = await projects.openMarketplaceBrief(await marketplace.briefSource(b.id, u), u);
      } else if (path[0] === 'marketplace' && !path[1]) {
        if (post) {
          await limit('marketplace:' + u.id, 75);
          data = await marketplace.action(b, u);
        } else data = { marketplace: await marketplace.snapshot(u) };
      } else if (path[0] === 'analyze' && post) {
        await limit('ip:' + String(req.socket?.remoteAddress), 10);
        data = await projects.analyze(b, u);
      } else if (path[0] === 'join' && post) data = await projects.join(b, u);
      else if (path[0] === 'projects' && !path[1] && !post)
        data = { projects: await projects.list(u) };
      else if (path[0] === 'projects' && path[1] === 'draft' && post && !path[2])
        data = await projects.saveDraft(b,u);
      else if (path[0] === 'projects' && path[1] && path[2] === 'files') {
        if (post && isProjectUpload) {
          if (b.op !== 'attachment') fail(400, 'This endpoint accepts attachments only.');
          data = await projects.action(path[1], b, u);
        } else if (!post && path[3] && !path[4]) {
          const file = await projects.downloadAttachment(path[1], path[3],u);
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(file.name).replace(/'/g,'%27'));
          res.setHeader('X-Content-Type-Options','nosniff');
          res.end(file.body);
          return;
        } else fail(405,'Incorrect method.');
      }
      else if (path[0] === 'projects' && path[1]) {
        if (post) data = await projects.action(path[1], b, u);
        else {
          const { p, owner } = await projects.read(path[1], u);
          if (owner)
            p.invites = await sql(
              'SELECT token AS id,email,expires FROM invites WHERE project=? AND expires>?',
              p.id,
              Date.now()
            );
          data = { project: projects.view(p, owner) };
        }
      } else fail(404, 'Route unavailable.');
    }
    res.end(JSON.stringify(data));
  } catch (e) {
    const code = Number.isInteger(e.code) && e.code >= 400 && e.code <= 599 ? e.code : 500;
    res.statusCode = code;
    res.end(
      JSON.stringify({
        error:
          code === 500
            ? 'Server or database unavailable. Check the server configuration.'
            : e.message
      })
    );
  }
};
