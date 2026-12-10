const { sql } = require('./db.cjs');
const { id, token, hash, fail } = require('./common.cjs');
const examples = require('./examples.cjs');

const readToken = req => (req.headers.cookie || '').split(/; */)
  .find(value => value.startsWith('br_demo='))?.slice(8) || '';
function cookie(res, value) {
  const secure = (process.env.APP_ORIGIN || '').startsWith('https://') ? '; Secure' : '';
  res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []),
    'br_demo=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (value ? 86400 : 0) + secure]);
}
async function room(req) {
  const secret = readToken(req);
  if (!secret) return null;
  return (await sql('SELECT * FROM demo_rooms WHERE token=? AND expires>?', hash(secret), Date.now()))[0] || null;
}
async function current(req) {
  const r = await room(req);
  if (!r) return null;
  const [u] = await sql('SELECT id,email,name,role FROM users WHERE id=?', r[r.role]);
  return u ? { ...u, demo: true, demoRoom: r.room, demoMarketId: r.market_id } : null;
}
async function seed() {
  const roomId = id(), freelancer = id(), client = id(), second = id();
  const marketId = -parseInt(hash(roomId).slice(0, 12), 16);
  await Promise.all([
    [freelancer, 'Maya · Demo freelancer', 'freelancer'],
    [client, 'Aarav · Demo client', 'client'],
    [second, 'Isha · Demo designer', 'freelancer']
  ].map(([uid, name, role]) =>
    sql('INSERT INTO users VALUES(?,?,?,?,?,NULL)', uid, 'demo:' + roomId + ':' + uid, '', name, role)));
  const projects = await Promise.all(['localShop', 'pottery', 'hinglish']
    .map(key => examples.create(key, freelancer, client)));
  const excludedSource = { id: id(), kind: 'reply',
    text: 'We do not want a native mobile app in the first release.' };
  projects[0].sources.push(excludedSource);
  projects[0].items.push({ id: id(), title: 'Native mobile app', status: 'Out of scope',
    detail: excludedSource.text, quote: excludedSource.text, question: '', checked: false,
    published_to_client: false, rank: 99, rationale: 'Explicit exclusion in the example client reply.',
    evidence: { sourceId: excludedSource.id, start: 0, end: excludedSource.text.length, quote: excludedSource.text } });
  projects[0].brief += '\nNative mobile app — Out of scope: ' + excludedSource.text;
  projects[0].publishedBrief = projects[0].brief;
  projects[0].snapshots[0].brief_markdown = projects[0].brief;
  const fileId = id();
  const stream = 'BT /F1 18 Tf 50 760 Td (BriefReady - Example attachment) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += (index + 1) + ' 0 obj\n' + body + '\nendobj\n';
  });
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1)
    .map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  await sql('INSERT INTO project_files VALUES(?,?)', fileId, Buffer.from(pdf).toString('base64'));
  projects[0].attachments.push({ id: fileId, item_id: projects[0].items.find(item => item.questionId).id,
    creator: freelancer, kind: 'file', label: 'Example-brand-guide.pdf', fileAvailable: true });
  projects[0].changeRequests.push({ id: id(), requested_change: 'Example: add an About page',
    reason: 'Explain the shop story.', status: 'submitted' });
  const now = new Date().toISOString(), day = now.slice(0, 10);
  const future = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const request = { id: id(), clientId: client, freelancerId: freelancer, title: 'Example · Bakery website',
    description: projects[2].sources[0].text, budgetMin: 15000, budgetMax: 35000, deadline: future,
    splitMilestones: true, status: 'Pending',
    offers: [{ by: client, role: 'client', amount: 25000, note: 'Example initial offer', at: now }] };
  const countered = { ...request, id: id(), title: 'Example · Workshop reservations', status: 'Countered',
    offers: [...request.offers, { by: freelancer, role: 'freelancer', amount: 28000,
      note: 'Example counter offer including email confirmations', at: now }] };
  const job = { id: projects[0].id.slice(8), clientId: client, freelancerId: freelancer,
    title: projects[0].title, rawMessage: projects[0].sources[0].text, status: 'Pending',
    agreedPrice: 24000, paymentStatus: 'Pending', progress: 50, clientMarkedComplete: false,
    freelancerMarkedComplete: false, createdAt: day, deadline: future,
    milestones: [{ id: id(), title: 'Scope and preview', amount: 12000, status: 'Completed' },
      { id: id(), title: 'Delivery and handover', amount: 12000, status: 'In Progress' }] };
  // The marketplace brief route uses market-<job id>; share this same example across both views.
  const oldId = projects[0].id;
  projects[0].id = 'market-' + job.id;
  await sql('UPDATE projects SET id=?,body=? WHERE id=?', projects[0].id, JSON.stringify(projects[0]), oldId);
  await sql('UPDATE members SET project=? WHERE project=?', projects[0].id, oldId);
  const completed = { ...job, id: id(), title: 'Example · Completed portfolio', status: 'Completed',
    paymentStatus: 'Paid', paidAt: day, completedAt: day, progress: 100,
    clientMarkedComplete: true, freelancerMarkedComplete: true,
    milestones: job.milestones.map(m => ({ ...m, id: id(), status: 'Completed' })) };
  const profile = { headline: 'Web design and development', bio: 'Sample profile for the interactive demo.',
    skills: ['HTML', 'CSS', 'JavaScript'], categories: ['Web Development'], experience: 3,
    rate: 900, languages: ['English', 'Hindi'], timezone: 'Asia/Kolkata', availability: 'Available now',
    maxActiveProjects: 5, portfolio: [] };
  const threadId = id();
  const data = {
    profiles: { [freelancer]: profile, [second]: { ...profile, headline: 'Brand and UI designer', skills: ['UI Design', 'Branding'] } },
    requests: [request, countered], projects: [job, completed],
    threads: [{ id: threadId, clientId: client, freelancerId: freelancer, projectId: job.id, title: job.title,
      messages: [
        { id: id(), senderId: client, text: 'Example: can we start with store pickup?', attachments: [], timestamp: now, readBy: [client] },
        { id: id(), senderId: freelancer, text: 'Example: yes, please answer the published scope questions.', attachments: [],
          timestamp: now, readBy: [freelancer] }
      ] }],
    reviews: [{ id: id(), projectId: completed.id, freelancerId: freelancer, clientId: client,
      rating: 5, text: 'Example review: clear scope and a smooth handover.', freelancerReply: '', createdAt: day }],
    notifications: [
      { id: id(), userId: freelancer, text: 'Example: new bakery website request', page: 'requests', time: now, read: false },
      { id: id(), userId: client, text: 'Example: a brief is ready for review', page: 'projects', time: now, read: false }
    ], blocks: [], reports: []
  };
  await sql('INSERT INTO marketplace VALUES(?,0,?)', marketId, JSON.stringify(data));
  return { room: roomId, freelancer, client, market_id: marketId };
}
async function action(path, b, req, res) {
  if (path === 'exit') {
    cookie(res, '');
    return { ok: true };
  }
  if (path === 'example') {
    const u = await current(req);
    const r = await room(req);
    if (!u || !r) fail(401, 'Open the demo first.');
    const [row] = await sql("SELECT body FROM projects WHERE owner=? AND json_extract(body,'$.exampleKey')=? ORDER BY rowid LIMIT 1",
      r.freelancer, b.key);
    if (!row) fail(404, 'Example unavailable.');
    return { project: require('./projects.cjs').view(JSON.parse(row.body), u.role === 'freelancer') };
  }
  if (!['client', 'freelancer'].includes(b.role)) fail(400, 'Choose a demo role.');
  let r = path === 'reset' ? null : await room(req);
  if (!r && ['start', 'reset'].includes(path)) {
    r = await seed();
    const secret = token();
    await sql('INSERT INTO demo_rooms VALUES(?,?,?,?,?,?,?)', hash(secret), r.room, r.freelancer, r.client,
      r.market_id, b.role, Date.now() + 86400000);
    cookie(res, secret);
  } else if (r && ['start', 'switch'].includes(path)) {
    await sql('UPDATE demo_rooms SET role=? WHERE token=?', b.role, r.token);
  } else fail(404, 'Open the demo first.');
  const [[u], rows] = await Promise.all([
    sql('SELECT id,email,name,role FROM users WHERE id=?', r[b.role]),
    sql('SELECT body,revision FROM projects WHERE owner=? ORDER BY rowid DESC', r.freelancer)
  ]);
  const saved = rows.map(row => ({ ...JSON.parse(row.body), revision: row.revision }));
  const selected = saved.find(project => project.exampleKey === 'localShop') || saved[0];
  return {
    user: { ...u, demo: true, demoRoom: r.room, demoMarketId: r.market_id },
    projects: saved.map(project => ({ id: project.id, title: project.title })),
    project: selected ? require('./projects.cjs').view(selected, b.role === 'freelancer') : null
  };
}
module.exports = { current, action };
