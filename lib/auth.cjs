const { sql } = require('./db.cjs'),
  { fail, str, id, hash, token } = require('./common.cjs');
const { scrypt, timingSafeEqual } = require('node:crypto'),
  derive = require('node:util').promisify(scrypt);
function origin() {
  return process.env.APP_ORIGIN || 'http://localhost:3000';
}
function cookie(res, name, val, seconds) {
  const v =
    name +
    '=' +
    val +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    seconds +
    (origin().startsWith('https://') ? '; Secure' : '');
  res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []), v]);
}
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(/; */).map((v) => v.split('=')));
}
async function session(req) {
  const demo = await require('./demo.cjs').current(req);
  if (demo) return demo;
  return (
    await sql(
      'SELECT u.id,u.email,u.name,u.role FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?',
      hash(cookies(req).br || ''),
      Date.now()
    )
  )[0];
}
async function login(res, u) {
  const t = token();
  await sql('INSERT INTO sessions VALUES(?,?,?)', hash(t), u.id, Date.now() + 7 * 86400000);
  cookie(res, 'br', t, 604800);
  cookie(res, 'br_demo', '', 0);
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}
async function limit(key, max) {
  const window = Math.floor(Date.now() / 60000);
  const [r] = await sql(
    'INSERT INTO limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET n=n+1 RETURNING n',
    key + window,
    (window + 1) * 60000
  );
  if (r.n > max) fail(429, 'Too many requests. Try again in a minute.');
  if (r.n === 1) await sql('DELETE FROM limits WHERE expires<?', Date.now() - 60000);
}
function role(v) {
  if (!['client', 'freelancer'].includes(v)) fail(400, 'Choose a role.');
  return v;
}
async function auth(path, b, req, res, url) {
  if (path === 'session') return { user: (await session(req)) || null };
  if (path === 'logout') {
    cookie(res, 'br_demo', '', 0);
    await sql('DELETE FROM sessions WHERE token=?', hash(cookies(req).br || ''));
    cookie(res, 'br', '', 0);
    return { ok: true };
  }
  await limit('auth:' + hash(req.socket?.remoteAddress || 'remote'), 40);
  if (path === 'profile') {
    const u = await session(req);
    if (!u) fail(401, 'Sign in first.');
    const name = str(b.name, 100, 'Name').trim();
    await sql('UPDATE users SET name=? WHERE id=?', name, u.id);
    return {user: {...u, name}};
  }
  if (path === 'google') {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET)
      fail(503, 'Google sign-in needs a configured OAuth web client.');
    const state = token(),
      r = role(b.role);
    cookie(res, 'br_oauth', state + '.' + r, 300);
    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      redirect_uri: origin() + '/api/auth/callback',
      scope: 'openid email profile',
      prompt: 'select_account',
      response_type: 'code',
      state
    });
    return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params };
  }
  if (path === 'callback') {
    const [state, r] = (cookies(req).br_oauth || '').split('.');
    cookie(res, 'br_oauth', '', 0);
    if (!state || state !== url.searchParams.get('state') || !url.searchParams.get('code'))
      fail(400, 'Google sign-in cancelled or expired. Return to the homepage.');
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        code: url.searchParams.get('code'),
        grant_type: 'authorization_code',
        redirect_uri: origin() + '/api/auth/callback'
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) fail(401, 'Google authorization expired. Try again.');
    const access = (await response.json()).access_token;
    const info = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + access },
      signal: AbortSignal.timeout(10000)
    });
    if (!info.ok) fail(401, 'Google could not verify this account.');
    const g = await info.json();
    if (!g.sub || g.email_verified !== true) fail(403, 'Verified Google email required.');
    const identity = 'google:' + g.sub;
    const [linked] = await sql('SELECT u.* FROM users u JOIN google_links g ON u.id=g.user_id WHERE g.subject=?', g.sub);
    const [existing] = await sql('SELECT * FROM users WHERE identity=?', identity);
    let u = linked || existing;
    if (!u) {
      const [passwordUser] = await sql('SELECT * FROM users WHERE identity=?', 'email:' + g.email.toLowerCase());
      if (passwordUser) {
        const current = await session(req);
        if (current?.id !== passwordUser.id || current.role !== r)
          fail(409, 'Sign in with your password, open Settings and choose Connect Google to use the same projects.');
        await sql('INSERT INTO google_links VALUES(?,?) ON CONFLICT(subject) DO NOTHING', g.sub, current.id);
        [u] = await sql('SELECT u.* FROM users u JOIN google_links g ON u.id=g.user_id WHERE g.subject=?', g.sub);
      }
    }
    if (!u) await sql(
      'INSERT INTO users VALUES(?,?,?,?,?,NULL) ON CONFLICT(identity) DO NOTHING',
      id(),
      identity,
      g.email.toLowerCase(),
      g.name || g.email,
      role(r)
    );
    if (!u) [u] = await sql('SELECT * FROM users WHERE identity=?', identity);
    if (u.role !== r) fail(403, 'Choose your original account role and try again.');
    await login(res, u);
    res.writeHead(303, { Location: '/?signin=complete' });
    res.end();
    return;
  }
  const r = role(b.role);
  if (path === 'guest') {
    const u = { id: id(), name: 'Guest', email: '', role: r };
    await sql('INSERT INTO users VALUES(?,NULL,?,?,?,NULL)', u.id, '', u.name, r);
    return { user: await login(res, u) };
  }
  if (!['login', 'signup'].includes(path)) fail(404, 'Unknown authentication route.');
  const email = str(b.email, 254, 'Email').trim().toLowerCase(),
    pw = str(b.password, 256, 'Password');
  if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Enter a valid email.');
  const identity = 'email:' + email;
  let [u] = await sql('SELECT * FROM users WHERE identity=?', identity);
  if (path === 'signup') {
    if ((await sql("SELECT id FROM users WHERE email=? AND identity LIKE 'google:%'", email)).length)
      fail(409, 'Use Continue with Google for this account.');
    if (pw.length < 8) fail(400, 'Use at least 8 password characters.');
    const name = str(b.name, 100, 'Name').trim(),
      salt = token(),
      key = await derive(pw, salt, 64);
    const rows = await sql(
      'INSERT INTO users VALUES(?,?,?,?,?,?) ON CONFLICT(identity) DO NOTHING RETURNING id',
      id(),
      identity,
      email,
      name,
      r,
      salt + ':' + key.toString('hex')
    );
    if (!rows.length) fail(409, 'This email already has an account. Sign in.');
    u = { id: rows[0].id, email, name, role: r };
  } else {
    const [salt, stored] = (u?.password || 'unused:' + '00'.repeat(64)).split(':');
    if (
      !timingSafeEqual(await derive(pw, salt, 64), Buffer.from(stored, 'hex')) ||
      !u ||
      u.role !== r
    )
      fail(401, 'Check your email, password and selected role.');
  }
  return { user: await login(res, u) };
}
module.exports = { auth, session, limit, origin };
