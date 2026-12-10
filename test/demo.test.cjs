const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

test('instant examples and complete client/freelancer demo work without Gemini and stay isolated', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'briefready-demo-'));
  const origin = 'http://localhost:3195';
  const server = spawn(process.execPath, ['local.cjs'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: '3195', APP_ORIGIN: origin, BRIEFREADY_DB: path.join(dir, 'test.sqlite'),
      TURSO_DATABASE_URL: '', GEMINI_API_KEY: '', GEMINI_MODEL: '' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await stopped;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('error', reject);
  });
  function agent() {
    const jar = new Map();
    async function request(route, data, status = 200) {
      const response = await fetch(origin + '/api/' + route, {
        method: data === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', cookie: [...jar].map(([k,v]) => k + '=' + v).join('; ') },
        body: data === undefined ? undefined : JSON.stringify(data)
      });
      for (const cookie of response.headers.getSetCookie()) {
        const [key, value] = cookie.split(';')[0].split('=');
        if (value) jar.set(key, value);
        else jar.delete(key);
      }
      const body = await response.json();
      assert.equal(response.status, status, JSON.stringify(body));
      return body;
    }
    return { request, jar };
  }
  const real = agent(), unrelated = agent();
  await real.request('auth/signup', { role: 'freelancer', name: 'Real account',
    email: 'real@example.invalid', password: 'demo-test-password' });
  const original = (await real.request('auth/session')).user;
  for (const key of ['localShop', 'pottery', 'hinglish']) {
    const { project } = await real.request('examples', { key });
    assert.equal(project.provider, 'example');
    assert.ok(project.items.length);
    for (const item of project.items.filter(item => item.evidence)) {
      assert.equal(project.sources[0].text.slice(item.evidence.start, item.evidence.end), item.quote);
    }
  }
  const user = (await real.request('demo/start', { role: 'freelancer' })).user;
  assert.equal(user.demo, true);
  const view = (await real.request('marketplace')).marketplace;
  assert.equal(view.projects.length, 2);
  assert.equal(view.requests.length, 2);
  assert.equal(view.threads.length, 1);
  assert.equal(view.reviews.length, 1);
  assert.ok(view.users.length >= 3);
  assert.ok(view.projects.some(project => project.paymentStatus === 'Paid'));
  let p = (await real.request('demo/example', { key: 'localShop' })).project;
  const sharedId = p.id;
  const target = p.items.find(item => item.demo_answer);
  const unchanged = JSON.stringify(p.items.filter(item => item.id !== target.id));
  const client = (await real.request('demo/switch', { role: 'client' })).user;
  assert.equal(client.demoRoom, user.demoRoom);
  assert.equal((await real.request('auth/session')).user.id, client.id);
  const questions = (await real.request('projects/' + sharedId)).project;
  assert.ok(questions.items.every(item => item.published_to_client));
  assert.ok(questions.brief.length);
  assert.equal(questions.sources.length, 0);
  let result = await real.request('projects/' + sharedId, { op: 'answer',
    questionId: target.questionId, text: target.demo_answer, revision: p.revision, requestId: 'answer-demo' });
  assert.deepEqual(result.changed, [target.id]);
  await real.request('demo/switch', { role: 'freelancer' });
  p = (await real.request('projects/' + sharedId)).project;
  assert.equal(JSON.stringify(p.items.filter(item => item.id !== target.id)), unchanged);
  assert.equal(p.items.find(item => item.id === target.id).status, 'Confirmed');
  const source = p.sources.find(source => source.kind === 'reply' && source.text === target.demo_answer);
  assert.equal(source.text, target.demo_answer);
  result = await real.request('projects/' + sharedId, {
    op: 'merge', text: 'Thanks for the update', revision: p.revision, requestId: 'thanks-demo' });
  assert.deepEqual(result.changed, []);
  p = result.project;
  result = await real.request('projects/' + sharedId, { op: 'brief', text: p.brief + '\nDemo manual edit.',
    revision: p.revision, requestId: 'edit-demo' });
  p = result.project;
  assert.match(p.brief, /Demo manual edit/);
  result = await real.request('projects/' + sharedId, { op: 'publishBrief',
    revision: p.revision, requestId: 'publish-demo' });
  p = result.project;
  await real.request('demo/switch', { role: 'client' });
  result = await real.request('projects/' + sharedId, { op: 'reviewBrief', approve: true,
    revision: p.revision, requestId: 'approve-demo' });
  assert.equal(result.project.snapshots[0].status, 'approved');
  const attachment = p.attachments[0];
  const file = await fetch(origin + '/api/projects/' + p.id + '/files/' + attachment.id, {
    headers: { cookie: [...real.jar].map(([k,v]) => k + '=' + v).join('; ') }
  });
  assert.equal(file.status, 200);
  assert.ok((await file.text()).startsWith('%PDF-'));
  await real.request('demo/switch', { role: 'freelancer' });
  const pending = view.requests.find(request => request.status === 'Pending');
  await real.request('marketplace', { op: 'counter', id: pending.id, amount: 26000 });
  await real.request('demo/switch', { role: 'client' });
  const accepted = await real.request('marketplace', { op: 'accept', id: pending.id });
  assert.ok(accepted.projectId);
  const prepared = await real.request('marketplace/brief', { id: accepted.projectId });
  assert.equal(prepared.project.provider, 'example');
  await real.request('marketplace', { op: 'message', id: view.threads[0].id, text: 'Demo client update.' });
  await real.request('demo/switch', { role: 'freelancer' });
  const refreshed = (await real.request('marketplace')).marketplace;
  assert.ok(refreshed.threads.find(thread => thread.id === view.threads[0].id)
    .messages.some(message => message.text === 'Demo client update.'));
  const active = view.projects.find(project => project.status !== 'Completed');
  for (const milestone of active.milestones.filter(m => m.status !== 'Completed')) {
    await real.request('marketplace', { op: 'milestone', id: active.id, milestoneId: milestone.id });
  }
  await real.request('marketplace', { op: 'finish', id: active.id });
  await real.request('marketplace', { op: 'reviewReply', id: view.reviews[0].id, text: 'Example reply. Thank you!' });
  await real.request('demo/switch', { role: 'client' });
  await real.request('marketplace', { op: 'paid', id: active.id });
  const finished = await real.request('marketplace', { op: 'finish', id: active.id });
  assert.equal(finished.marketplace.projects.find(project => project.id === active.id).status, 'Completed');
  await unrelated.request('demo/start', { role: 'client' });
  await unrelated.request('projects/' + sharedId, undefined, 404);
  assert.equal((await unrelated.request('marketplace')).marketplace.projects.some(job =>
    view.projects.some(other => other.id === job.id)), false);
  const reset = (await real.request('demo/reset', { role: 'client' })).user;
  assert.notEqual(reset.demoRoom, user.demoRoom);
  assert.equal((await real.request('marketplace')).marketplace.requests.length, 2);
  await real.request('demo/exit', {});
  assert.equal((await real.request('auth/session')).user.id, original.id);
  assert.deepEqual((await real.request('marketplace')).marketplace.projects, []);
  assert.equal((await real.request('marketplace')).marketplace.users.some(user =>
    /Demo/.test(user.name)), false);
  assert.equal((await real.request('projects')).projects.length, 3);
});
