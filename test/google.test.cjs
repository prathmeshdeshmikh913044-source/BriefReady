const test = require('node:test');
const assert = require('node:assert/strict');
const { ServerResponse } = require('node:http');
const { auth } = require('../lib/auth.cjs');
test('Google signup, returning login, profile edit and password account linking (simulated provider)', async t => {
  process.env.BRIEFREADY_DB = ':memory:';
  process.env.TURSO_DATABASE_URL = '';
  process.env.GOOGLE_CLIENT_ID = 'fixture';
  process.env.GOOGLE_CLIENT_SECRET = 'fixture';
  await require('../lib/db.cjs').init();
  let email = 'first@example.invalid';
  t.mock.method(global, 'fetch', async url => Response.json(url.includes('/token')
    ? {access_token: 'fixture'} : {sub: email, email, email_verified:true, name:'First'}));
  async function request(route, body, cookie='', query='') {
    const req = {headers:{cookie}};
    const res = new ServerResponse(req);
    const data = await auth(route, body, req, res, new URL('http://localhost/' + query));
    const cookies = (res.getHeader('Set-Cookie') || []).map(c => c.split(';')[0]);
    return {data, cookies};
  }
  async function google(session='') {
    const start = await request('google',{role:'client'},session);
    const state = new URL(start.data.url).searchParams.get('state');
    const finish = await request('callback',{},[session,...start.cookies].join('; '),'?code=fixture&state='+state);
    return finish.cookies.find(c => c.startsWith('br='));
  }
  const user = async cookie => (await request('session',{},cookie)).data.user;
  const cookie = await google();
  const first = await user(cookie);
  await request('profile',{name:'Updated'},cookie);
  assert.equal((await user(await google())).name,'Updated');
  assert.equal((await user(await google())).id,first.id);
  email = 'second@example.invalid';
  const password = await request('signup',{email,password:'example-password',name:'Second',role:'client'});
  await assert.rejects(google(),/password/);
  const linked = await user(await google(password.cookies[0]));
  assert.equal(linked.id,password.data.user.id);
  assert.equal((await user(await google())).id,linked.id);
});
