const { sql } = require('./db.cjs');
const { id, fail } = require('./common.cjs');
const presets = require('./examples.json');

const answers = {
  localShop: [
    '', 'Launch a responsive website for mobile and desktop.',
    'Deliver a working preview on 20 December 2026.',
    'The first release supports one shop.',
    'Offer store pickup only in the first release.',
    'Send orders to the shopkeeper by WhatsApp.',
    'Customers pay cash when they collect their order.',
    'Start with 40 products. I will supply the logo, photos and prices.'
  ],
  pottery: [
    '', 'Run sessions on 9 and 10 January 2027.', '',
    'Friday is for a clickable reservation preview.',
    'Send the customer an email after their reservation is recorded.',
    'Limit each session to 12 people. Collect fees at the venue.'
  ],
  hinglish: [
    '', 'Friday is for a homepage and ordering preview.',
    'Include Home, Cake Menu, Order and Contact pages.',
    'Send orders to WhatsApp. Collect payment at the bakery.'
  ]
};
function build(key) {
  if (!Object.hasOwn(presets, key)) fail(400, 'Choose Local shop, Pottery workshop or Hinglish request.');
  const preset = presets[key];
  const source = { id: id(), kind: 'request', text: preset.message };
  const items = preset.items.map((item, index) => {
    const quote = item.quote || '';
    const start = quote ? source.text.indexOf(quote) : -1;
    const questionId = item.question ? id() : null;
    return {
      ...item, id: id(), questionId, questionState: questionId ? 'open' : null,
      rank: index + 1, checked: item.status === 'Confirmed',
      evidence: start < 0 ? null : { sourceId: source.id, start, end: start + quote.length, quote },
      published_to_client: Boolean(questionId),
      demo_answer: answers[key][index] || ''
    };
  });
  const brief = 'Example project — ' + preset.label + '\n\n' + items.map(item =>
    item.title + ' — ' + (['Missing', 'Unclear'].includes(item.status)
      ? 'To be confirmed' : item.detail)).join('\n');
  return { id: 'example-' + id(), title: 'Example · ' + preset.label, revision: 1,
    sources: [source], items, answers: [], receipts: {}, briefEdit: null, brief,
    provider: 'example', model: 'Prepared example', exampleKey: key,
    publishedBrief: brief,
    settings: { project_name: preset.label, milestone_stage: 'Scope review' },
    snapshots: [{ id: id(), version_num: 1, status: 'pending_approval', brief_markdown: brief,
      response_comment: '' }], changeRequests: [], attachments: [] };
}
async function create(key, owner, client) {
  const p = build(key);
  await sql('INSERT INTO projects VALUES(?,?,1,?)', p.id, owner, JSON.stringify(p));
  if (client) await sql('INSERT INTO members VALUES(?,?)', p.id, client);
  return p;
}
function match(src, items) {
  const lines = new Set(src.text.split('\n').map(line => line.trim()));
  return items.filter(item => item.demo_answer && lines.has(item.demo_answer)).map(item => {
    const quote = item.demo_answer;
    const start = src.text.indexOf(quote);
    return { id: item.id, status: 'Confirmed',
      evidence: { sourceId: src.id, start, end: start + quote.length, quote } };
  });
}
module.exports = { create, build, match };
