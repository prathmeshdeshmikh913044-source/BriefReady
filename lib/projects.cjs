const { sql } = require('./db.cjs'),
  { fail, str, id, token, hash } = require('./common.cjs'),
  { limit, origin } = require('./auth.cjs'),
  ai = require('./gemini.cjs');
function ownerOnly(user) {
  if (user.role !== 'freelancer') fail(403, 'Freelancer access required.');
}
function view(p, owner) {
  if (owner) return p;
  const items = p.items
    .filter((i) => i.published_to_client)
    .map(
      ({ id, questionId, title, question, status, client_answer, rank, published_to_client, demo_answer }) => ({
        id,
        questionId,
        title,
        question,
        status,
        client_answer,
        rank,
        published_to_client,
        ...(p.provider === 'example' ? { demo_answer } : {})
      })
    );
  return {
    id: p.id,
    title: p.title,
    provider: p.provider,
    exampleKey: p.exampleKey,
    items,
    sources: [],
    brief: p.publishedBrief || '',
    revision: p.revision,
    settings: p.settings,
    snapshots: p.snapshots || [],
    changeRequests: p.changeRequests || [],
    attachments: (p.attachments || []).filter((a) => items.some((i) => i.id === a.item_id))
  };
}
async function read(pid, u) {
  const [r] = await sql(
    'SELECT * FROM projects WHERE id=? AND (owner=? OR EXISTS(SELECT 1 FROM members WHERE project=projects.id AND user_id=?))',
    pid,
    u.id,
    u.id
  );
  if (!r) fail(404, 'Project unavailable to this account.');
  return { p: { ...JSON.parse(r.body), revision: r.revision }, owner: r.owner === u.id };
}
function brief(p) {
  return (
    p.title +
    '\n\n' +
    [...p.items]
      .map(
        (i) =>
          i.title +
          ' — ' +
          (ai.unresolved(i.status)
            ? 'To be confirmed'
            : i.status === 'Out of scope'
              ? 'Out of scope: ' + i.detail
              : i.detail)
      )
      .join('\n')
  );
}
async function list(u) {
  return sql(
    "SELECT id,json_extract(body,'$.title') AS title FROM projects WHERE owner=? OR EXISTS(SELECT 1 FROM members WHERE project=projects.id AND user_id=?) ORDER BY rowid DESC",
    u.id,
    u.id
  );
}
async function openMarketplaceBrief(job, u) {
  const pid = 'market-' + job.id;
  let p = {
    id: pid, title: job.title, revision: 1, sources: [{id:id(),kind:'request',text:job.rawMessage}],
    items:[], answers:[], receipts:{}, briefEdit:null, brief:'', provider:null, marketplaceDraft:true
  };
  if (u.demo) {
    const presets = require('./examples.json');
    const key = Object.keys(presets).find(key => presets[key].message === job.rawMessage);
    if (key) p = { ...require('./examples.cjs').build(key), id: pid };
  }
  await sql('INSERT INTO projects VALUES(?,?,1,?) ON CONFLICT(id) DO NOTHING',pid,job.freelancerId,JSON.stringify(p));
  await sql('INSERT INTO members VALUES(?,?) ON CONFLICT(project,user_id) DO NOTHING',pid,job.clientId);
  const result = await read(pid,u);
  return {project:view(result.p,result.owner)};
}
async function saveDraft(b,u) {
  ownerOnly(u);
  const text=str(b.message,8000,'Client message');
  if (b.projectId) {
    const pid=str(b.projectId,128,'Project');
    const {p,owner}=await read(pid,u);
    if (!owner || !p.marketplaceDraft) fail(403,'Open an editable draft first.');
    const source=p.sources.find(s=>s.kind==='request');
    if(source.text===text) return { project:p };
    source.text=text;
    const prev=p.revision++;
    const changed=await sql('UPDATE projects SET body=?,revision=? WHERE id=? AND revision=? RETURNING id',
      JSON.stringify(p),p.revision,pid,prev);
    if(!changed.length) fail(409,'This draft changed. Reopen it before saving.');
    return {project:p};
  }
  const key=str(b.requestId,100,'Request ID');
  const pid='draft-'+hash(u.id+'|'+key);
  const p={id:pid,title:text.trim().split(/[.!?\n]/)[0].slice(0,90),revision:1,
    sources:[{id:id(),kind:'request',text}],items:[],answers:[],receipts:{},briefEdit:null,
    brief:'',provider:null,marketplaceDraft:true};
  const inserted=await sql('INSERT INTO projects VALUES(?,?,1,?) ON CONFLICT(id) DO NOTHING RETURNING id',
    pid,u.id,JSON.stringify(p));
  if(inserted.length) return {project:p};
  const existing=(await read(pid,u)).p;
  if(existing.sources[0].text!==text) fail(409,'This draft request was already used.');
  return {project:existing};
}
async function analyzeDraft(b,u,text) {
  const pid=str(b.projectId,128,'Project');
  const {p,owner}=await read(pid,u);
  if(!owner || !(/^(market|draft)-/.test(pid))) fail(403,'This brief cannot be analyzed here.');
  if(!p.marketplaceDraft) {
    if(p.analysisRequestId===b.requestId && p.sources[0].text===text) return {provider:'gemini',project:p};
    fail(409,'This brief has already been analyzed. Open the saved brief.');
  }
  const src={id:id(),kind:'request',text};
  const items=await ai.analyze(src);
  p.sources=[src,...p.sources];
  p.items=items;
  p.provider='gemini';
  p.model=items.model || process.env.GEMINI_MODEL;
  p.marketplaceDraft=false;
  p.analysisRequestId=b.requestId;
  p.brief=p.briefEdit ?? brief(p);
  const prev=p.revision++;
  const saved=await sql('UPDATE projects SET body=?,revision=? WHERE id=? AND revision=? RETURNING id',JSON.stringify(p),p.revision,pid,prev);
  if(!saved.length) fail(409,'The project changed during analysis. Reopen it before continuing.');
  return {provider:'gemini',project:p};
}
async function analyze(b, u) {
  ownerOnly(u);
  const text = str(b.message, 8000, 'Client message');
  await limit('analyze:' + u.id, 10);
  if (b.projectId) return analyzeDraft(b, u, text);
  const requestKey = b.requestId === undefined ? id() : str(b.requestId, 100, 'Request ID'),
    pid = hash(u.id + '|' + requestKey);
  const [existing] = await sql('SELECT body,revision FROM projects WHERE id=? AND owner=?', pid, u.id);
  if (existing) {
    const p = { ...JSON.parse(existing.body), revision: existing.revision };
    if (p.sources[0].text !== text) fail(409, 'Request already used for another message.');
    return { provider: 'gemini', project: p };
  }
  const src = { id: id(), kind: 'request', text };
  const items = await ai.analyze(src);
  const p = {
    id: pid,
    title: text
      .trim()
      .split(/[.!?\n]/)[0]
      .slice(0, 90),
    sources: [src],
    items,
    answers: [],
    receipts: {},
    briefEdit: null,
    model: items.model || process.env.GEMINI_MODEL,
    provider: 'gemini',
    revision: 1
  };
  p.brief = brief(p);
  const inserted = await sql(
    'INSERT INTO projects VALUES(?,?,1,?) ON CONFLICT(id) DO NOTHING RETURNING id',
    pid,
    u.id,
    JSON.stringify(p)
  );
  if (inserted.length) return { provider: 'gemini', project: p };
  const project = (await read(pid, u)).p;
  if (project.sources[0].text !== text) fail(409, 'Request already used for another message.');
  return { provider: 'gemini', project };
}
async function join(b, u) {
  if (u.role !== 'client') fail(403, 'Use a client account to join.');
  let t = str(b.invite, 2048, 'Invite').trim();
  try {
    t = new URL(t).searchParams.get('invite') || '';
  } catch {}
  const rows = await sql(
    "INSERT INTO members SELECT project,? FROM invites WHERE token=? AND expires>? AND (email='' OR email=?) ON CONFLICT DO NOTHING RETURNING project",
    u.id,
    hash(t),
    Date.now(),
    u.email || ''
  );
  const [v] = rows.length
    ? rows
    : await sql(
        "SELECT i.project FROM invites i JOIN members m ON m.project=i.project WHERE i.token=? AND i.expires>? AND m.user_id=? AND (i.email='' OR i.email=?)",
        hash(t),
        Date.now(),
        u.id,
        u.email || ''
      );
  if (!v) fail(404, 'Invitation invalid, expired, revoked or issued to another email.');
  return { project: view((await read(v.project, u)).p, false) };
}
async function downloadAttachment(pid, aid, u) {
  const {p,owner}=await read(pid,u);
  const a=p.attachments?.find(x=>x.id===aid && x.kind==='file' && x.fileAvailable);
  if(!a || (!owner&&!p.items.some(i=>i.id===a.item_id&&i.published_to_client))) fail(404,'File unavailable.');
  const [row]=await sql('SELECT body FROM project_files WHERE id=?',a.id);
  if(!row) fail(404,'File unavailable.');
  return {name:a.label,body:Buffer.from(row.body,'base64')};
}
function checkedFile(name, raw) {
  const filename=str(name,160,'Filename').replace(/[\\/\x00-\x1f\x7f]/g,'_');
  const encoded=str(raw,2800000,'File');
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)||encoded.length%4!==0) fail(400,'Invalid file encoding.');
  const buffer=Buffer.from(encoded,'base64');
  const extension=filename.split('.').at(-1).toLowerCase();
  const valid = extension==='pdf' ? buffer.subarray(0,5).toString()==='%PDF-' :
    extension==='png' ? buffer.subarray(0,8).toString('hex')==='89504e470d0a1a0a' :
    ['jpg','jpeg'].includes(extension) ? buffer.subarray(0,3).toString('hex')==='ffd8ff' :
    extension==='webp' && buffer.subarray(0,4).toString()==='RIFF' && buffer.subarray(8,12).toString()==='WEBP';
  if(!valid || buffer.length>2*1024*1024) fail(400,'Choose a PDF, PNG, JPEG, or WebP up to 2 MB.');
  return {filename,encoded};
}
async function action(pid, b, u) {
  const { p, owner } = await read(pid, u),
    op = b.op;
  if (
    !owner &&
    !['answer', 'reviewBrief', 'requestScope', 'attachment', 'deleteAttachment'].includes(op)
  )
    fail(403, 'Only the project owner can do this.');
  if (op === 'invite') {
    const t = token(),
      email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    if (email && !/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Enter a valid invite email.');
    await sql(
      'INSERT INTO invites VALUES(?,?,?,?)',
      hash(t),
      pid,
      email,
      Date.now() + 7 * 86400000
    );
    return { url: origin() + '/?invite=' + t, code: t, id: hash(t) };
  }
  if (op === 'revoke') {
    await sql('DELETE FROM invites WHERE project=? AND token=?', pid, str(b.id, 128));
    return { ok: true };
  }
  const key = str(b.requestId, 100, 'Request ID');
  const receipt = hash(u.id + '|' + key);
  if (p.receipts[receipt])
    return { project: view(p, owner), changed: p.receipts[receipt].changed, replayed: true };
  if (b.revision !== p.revision)
    fail(409, 'Project changed. Refresh before saving; your input has been kept.');
  const previousLines = new Map(
    p.items.map((i) => [i.id, brief({ ...p, title: '', items: [i] }).trim()])
  );
  let changed = [], addedFile, removedFile;
  const item = p.items.find((i) => i.id === b.itemId);
  if (op === 'answer' || op === 'merge') {
    const direct = op === 'answer',
      eligible = p.items.filter(
        (i) =>
          (owner || i.published_to_client) &&
          (!direct ? ai.unresolved(i.status) : i.questionId && i.questionId === b.questionId)
      );
    if (direct && !eligible.length) fail(404, 'Question unavailable.');
    const text = str(b.text, 8000, 'Reply');
    const old = p.answers.findLast((a) => a.questionId === (b.questionId || null));
    if (old?.text === text && old.actor === u.id)
      return { project: view(p, owner), changed: [], replayed: true };
    await limit('reply:' + u.id, 25);
    const src = { id: id(), kind: 'reply', text },
      updates = p.provider === 'example'
        ? require('./examples.cjs').match(src, eligible)
        : await ai.match(src, eligible, direct ? b.questionId : null);
    for (const x of updates) {
      const i = eligible.find((i) => i.id === x.id);
      Object.assign(i, {
        status: x.status,
        evidence: x.evidence,
        quote: x.evidence.quote,
        detail: x.evidence.quote,
        answer: x.evidence.quote,
        client_answer: x.evidence.quote,
        answer_applied: true,
        answer_needs_review: false,
        questionState: 'settled'
      });
    }
    if (direct && !updates.length)
      Object.assign(eligible[0], { client_answer: text, answer_needs_review: true });
    changed = updates.map((x) => x.id);
    p.sources.push(src);
    p.answers.push({
      id: id(),
      actor: u.id,
      questionId: b.questionId || null,
      sourceId: src.id,
      text,
      changed
    });
  } else if (op === 'brief') p.briefEdit = str(b.text, 32000, 'Brief');
  else if (op === 'publishBrief') {
    p.publishedBrief = p.brief;
    p.snapshots ||= [];
    p.snapshots.unshift({
      id: id(),
      version_num: p.snapshots.length + 1,
      status: 'pending_approval',
      brief_markdown: p.brief,
      response_comment: ''
    });
  } else if (op === 'reviewBrief') {
    if (owner || !p.snapshots?.length) fail(400, 'Open a published brief first.');
    const snap = p.snapshots[0];
    snap.status = b.approve === true ? 'approved' : 'changes_requested';
    snap.response_comment =
      b.approve === true ? String(b.comment || '').slice(0, 1200) : str(b.comment, 1200);
    if (b.approve === true) (p.settings ||= {}).approved_version = snap.version_num;
  } else if (op === 'stage') {
    (p.settings ||= {}).milestone_stage = str(b.stage, 100);
  } else if (op === 'requestScope') {
    if (owner) fail(403, 'Client action required.');
    (p.changeRequests ||= []).unshift({
      id: id(),
      requested_change: str(b.text, 1000),
      reason: String(b.reason || '').slice(0, 1000),
      status: 'submitted'
    });
  } else if (op === 'reviewScope') {
    const cr = p.changeRequests?.find((c) => c.id === b.id && c.status === 'submitted');
    if (!cr) fail(409, 'Request already reviewed or missing.');
    cr.status = b.accept === true ? 'accepted' : 'declined';
    if (b.accept === true) {
      const src = { id: id(), kind: 'reply', text: cr.requested_change };
      p.sources.push(src);
      p.items.push({
        id: id(),
        title: src.text,
        detail: src.text,
        status: 'Confirmed',
        question: '',
        quote: src.text,
        evidence: { sourceId: src.id, start: 0, end: src.text.length, quote: src.text },
        checked: false,
        published_to_client: false
      });
    }
  } else if (op === 'attachment') {
    if (!item || (!owner && !item.published_to_client)) fail(404, 'Finding unavailable.');
    const a = {
      id: id(),
      item_id: item.id,
      creator: u.id,
      kind: b.url ? 'link' : 'file',
      label: str(b.url || b.name, 2048)
    };
    if (b.url) {
      if (!/^https?:\/\//i.test(b.url)) fail(400, 'Use an http or https link.');
      a.external_url = b.url;
    } else {
      const file=checkedFile(b.name,b.content);
      a.label=file.filename;
      a.fileAvailable=true;
      addedFile={id:a.id,body:file.encoded};
    }
    (p.attachments ||= []).push(a);
  } else if (op === 'deleteAttachment') {
    const a = p.attachments?.find((a) => a.id === b.id);
    if (!a || (!owner && a.creator !== u.id)) fail(403, 'Attachment unavailable.');
    p.attachments = p.attachments.filter((x) => x !== a);
    if(a.fileAvailable) removedFile = a.id;
  } else if (op === 'patch') {
    if (!item) fail(404, 'Finding unavailable.');
    for (const field of ['checked', 'is_blocker', 'published_to_client'])
      if (typeof b[field] === 'boolean') item[field] = b[field];
    if (b.question !== undefined) {
      item.question = str(b.question, 500, 'Question');
      item.questionId ||= id();
    }
    if (item.published_to_client && !item.questionId) fail(400, 'Enter a question first.');
  } else if (op === 'remove') {
    if (!item) fail(404, 'Finding unavailable.');
    p.items = p.items.filter((i) => i !== item);
  } else if (op === 'add') {
    const title = str(b.title, 140, 'Topic'),
      question = str(b.question, 500, 'Question');
    p.items.push({
      id: id(),
      questionId: id(),
      title,
      question,
      rank: 99,
      status: 'Missing',
      detail: 'To be confirmed',
      checked: false,
      published_to_client: false,
      quote: '',
      evidence: null
    });
  } else fail(400, 'Unknown project action.');
  if (p.briefEdit !== null && op !== 'brief') {
    for (const itemId of changed) {
      const next = brief({ ...p, title: '', items: [p.items.find((i) => i.id === itemId)] }).trim(),
        old = previousLines.get(itemId);
      if (old !== next) {
        const lines = p.briefEdit.split('\n'),
          at = lines.indexOf(old);
        if (at >= 0) lines[at] = next;
        else if (!lines.includes(next)) lines.push(next);
        p.briefEdit = lines.join('\n');
      }
    }
  }
  p.brief = p.briefEdit ?? brief(p);
  p.receipts[receipt] = { changed };
  const prev = p.revision++;
  if(addedFile) await sql('INSERT INTO project_files VALUES(?,?)',addedFile.id,addedFile.body);
  const updated = await sql(
    'UPDATE projects SET body=?,revision=? WHERE id=? AND revision=? RETURNING id',
    JSON.stringify(p), p.revision, pid, prev
  );
  if (!updated.length) {
    if(addedFile) await sql('DELETE FROM project_files WHERE id=?',addedFile.id);
    const latest = (await read(pid, u)).p;
    if (latest.receipts[receipt])
      return {
        project: view(latest, owner),
        changed: latest.receipts[receipt].changed,
        replayed: true
      };
    fail(409, 'Project changed. Refresh before retrying.');
  }
  if(removedFile) await sql('DELETE FROM project_files WHERE id=?',removedFile).catch(()=>{});
  return { project: view(p, owner), changed };
}
module.exports = { view, read, list, analyze, action, join, openMarketplaceBrief, saveDraft, downloadAttachment };
