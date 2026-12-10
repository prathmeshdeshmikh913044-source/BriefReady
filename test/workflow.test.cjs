const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  { spawn } = require('node:child_process');
const example =
  'Build a college website. We do not want a mobile app. We may add payments later. Budget and launch date are still undecided.';
test('real HTTP entry, isolated sessions, simulated Gemini, durable decisions and exports', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'briefready-')),
    root = path.join(__dirname, '..');
  const app = spawn(
    process.execPath,
    ['--require', path.join(__dirname, 'provider-fixture.cjs'), 'local.cjs'],
    {
      cwd: root,
      env: {
        ...process.env,
        PORT: '31387',
        APP_ORIGIN: 'http://localhost:31387',
        BRIEFREADY_DB: path.join(dir, 'test.sqlite'),
        TURSO_DATABASE_URL: '',
        GEMINI_MODEL: 'fixture',
        GEMINI_API_KEY: 'test-only'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );
  t.after(async () => {
    const stop = new Promise((done) => app.once('exit', done));
    app.kill();
    await stop;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((yes, no) => {
    app.stdout.once('data', yes);
    app.once('error', no);
    app.once('exit', () => no(Error('Server exited')));
  });
  function agent() {
    let cookie = '';
    return async function (route, input, status = 200) {
      const res = await fetch('http://localhost:31387/api/' + route, {
        method: input ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', cookie },
        body: input ? JSON.stringify(input) : undefined
      });
      if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      const data = await res.json();
      assert.equal(res.status, status, JSON.stringify(data));
      return data;
    };
  }
  const f = agent(),
    c = agent(),
    guest = agent(),
    buf = agent();
  const passwd = 'test-only-password';
  await f('auth/signup', {
    role: 'freelancer',
    email: 'f@example.invalid',
    name: 'Owner',
    password: passwd
  });
  await f('auth/logout', {});
  await f('auth/login', { role: 'freelancer', email: 'f@example.invalid', password: passwd });
  await c('auth/signup', {
    role: 'client',
    email: 'c@example.invalid',
    name: 'Client',
    password: passwd
  });
  assert.deepEqual((await c('projects')).projects, []);
  const busy = await f('analyze', { message: 'PROVIDER-ERROR', requestId: 'error' }, 502);
  assert.match(busy.error, /temporarily unavailable \(503\)/);
  await f('analyze', { message: 'RETRY-AFTER-LIMIT', requestId: 'later' }, 502);
  await f('analyze', { message: 'BROKEN-JSON', requestId: 'bad' }, 502);
  const recovered = await f('analyze', { message: example + ' RECOVER-TIMEOUT', requestId: 'recovered' });
  assert.ok(recovered.project.id);
  const timeout = await f('analyze', { message: 'PROVIDER-TIMEOUT', requestId: 'timeout' }, 504);
  assert.match(timeout.error, /timed out during requirement extraction/);
  let { project: p } = await f('analyze', { message: example, requestId: 'first' });
  const replay = await f('analyze', { message: example, requestId: 'first' });
  assert.deepEqual(replay.project, p);
  await f('analyze', { message: 'Different input', requestId: 'first' }, 409);
  const route = 'projects/' + p.id;
  assert.equal(p.items.filter((i) => i.status === 'Confirmed').length, 1);
  assert.equal(p.items.filter((i) => i.questionId).length, 5);
  for (const i of p.items.filter((i) => i.evidence))
    assert.equal(example.slice(i.evidence.start, i.evidence.end), i.quote);
  const pay = p.items.find((i) => i.title === 'Payments'),
    mobile = p.items.find((i) => i.title === 'Mobile app');
  async function op(agent, op, args) {
    const r = await agent(route, {
      op,
      revision: p.revision,
      requestId: crypto.randomUUID(),
      ...args
    });
    if (r.project) p = (await f(route)).project;
    return r;
  }
  await op(f, 'patch', { itemId: pay.id, published_to_client: true, checked: true });
  assert.equal(p.items.find((i) => i.id === pay.id).status, 'Unclear');
  await c(route, undefined, 404);
  await c('join', { invite: p.id }, 404);
  const { url } = await op(f, 'invite', {});
  await c('join', { invite: url });
  const publicProject = (await c(route)).project;
  assert.equal(publicProject.items.length, 1);
  assert.deepEqual(publicProject.sources, []);
  assert.ok(!('receipts' in publicProject));
  await guest('auth/guest', { role: 'client' });
  await guest(route, undefined, 404);
  await guest('join', { invite: url });
  await guest(route, { op: 'brief', text: 'wrong', revision: p.revision, requestId: 'x' }, 403);
  const unchanged = JSON.stringify(p.items.filter((i) => i.id !== pay.id));
  const answer = {
    op: 'answer',
    questionId: pay.questionId,
    text: 'Please include Stripe payments in the first release.',
    requestId: 'payment',
    revision: p.revision
  };
  const a = await c(route, answer);
  assert.deepEqual(a.changed, [pay.id]);
  await c(route, answer);
  p = (await f(route)).project;
  assert.equal(p.answers.length, 1);
  assert.equal(JSON.stringify(p.items.filter((i) => i.id !== pay.id)), unchanged);
  const settled = p.items.find((i) => i.id === pay.id);
  assert.equal(settled.status, 'Confirmed');
  assert.equal(p.sources.find((s) => s.id === settled.evidence.sourceId).kind, 'reply');
  assert.deepEqual((await op(f, 'merge', { text: 'Thanks for the update' })).changed, []);
  await op(f, 'brief', { text: p.brief + '\nManual edit by owner.' });
  p = (await f(route)).project;
  assert.match(p.brief, /Manual edit by owner/);
  assert.match(p.brief, /Out of scope: We do not want a mobile app/);
  assert.equal(p.items.find((i) => i.id === mobile.id).status, 'Out of scope');
  const copy = await buf('auth/guest', { role: 'freelancer' });
  await buf(route, undefined, 404);
  let other = (await f('analyze', { message: example, requestId: 'second' })).project;
  async function merge(text) {
    const r = await f('projects/' + other.id, {
      op: 'merge',
      revision: other.revision,
      requestId: crypto.randomUUID(),
      text
    });
    other = r.project;
    return r.changed;
  }
  assert.deepEqual(await merge('Maybe Stripe later'), []);
  assert.equal((await merge('Do not include Stripe payments.')).length, 1);
  assert.equal(other.items.find((i) => i.title === 'Payments').status, 'Out of scope');
  await f('auth/google', { role: 'freelancer' }, 503);
});
