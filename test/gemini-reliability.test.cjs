const { test } = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../lib/gemini.cjs');

test('503 switches to the configured fallback and verifies the same exact source', async t => {
  process.env.GEMINI_API_KEY = 'test-only';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
  process.env.GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
  const models = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    models.push(decodeURIComponent(String(url).split('/models/')[1].split(':')[0]));
    const prompt = JSON.parse(options.body);
    const data = JSON.parse(prompt.contents[0].parts[0].text);
    assert.equal(prompt.generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL');
    if (models.length === 1) return new Response('{}', { status: 503 });
    const result = data.claims
      ? { verified: data.claims.map(c => c.id) }
      : { items: [{ title: 'Website', status: 'Confirmed', quote: 'Build a website.',
        start: 0, end: 16, question: null, rank: null }] };
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] });
  });
  const items = await ai.analyze({ id: 'original', text: 'Build a website.' });
  assert.deepEqual(models, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.1-flash-lite']);
  assert.equal(items.model, 'gemini-3.1-flash-lite');
  assert.equal(items[0].evidence.quote, 'Build a website.');
});

test('a stalled provider attempt aborts in fourteen seconds and recovers on the fallback', async t => {
  process.env.GEMINI_API_KEY = 'test-only';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
  process.env.GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
  let attempts = 0;
  t.mock.method(global, 'fetch', async (url, options) => {
    if (++attempts === 1) {
      // Keep a handle alive so the native AbortSignal timeout can fire.
      return new Promise((resolve, reject) => {
        const hold = setTimeout(() => reject(Error('Provider never aborted')), 18000);
        options.signal.addEventListener('abort', () => {
          clearTimeout(hold);
          reject(options.signal.reason);
        }, { once: true });
      });
    }
    const data = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
    const result = data.claims ? { verified: data.claims.map(c => c.id) } :
      { items: [{ title: 'Website', status: 'Confirmed', quote: 'Build a website.',
        start: 0, end: 16, question: null, rank: null }] };
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] });
  });
  const started = Date.now();
  const items = await ai.analyze({ id: 'original', text: 'Build a website.' });
  assert.ok(Date.now() - started < 18000);
  assert.equal(attempts, 3);
  assert.equal(items.model, 'gemini-3.1-flash-lite');
});
