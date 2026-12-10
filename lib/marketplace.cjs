const { sql } = require('./db.cjs');
const { fail, id, str } = require('./common.cjs');

const blank = { profiles: {}, requests: [], projects: [], threads: [], reviews: [], notifications: [], blocks: [], reports: [] };
const allowedAvailability = ['Available now', 'Available within 1 week', 'Busy', 'Not accepting requests'];
const date = () => new Date().toISOString().slice(0, 10);
const time = () => new Date().toISOString();
const optional = (s, max) => s == null || s === '' ? '' : str(s, max).trim();
function integer(x, min, max, label) {
  if (!Number.isSafeInteger(x) || x < min || x > max) fail(400, label + ' is out of range.');
  return x;
}
function link(x) {
  let u;
  try { u = new URL(str(x, 2048, 'Link')); } catch { fail(400, 'Enter a valid web link.'); }
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) fail(400, 'Use an HTTP or HTTPS link.');
  return u.href;
}
const participant = (record, uid) => record.clientId === uid || record.freelancerId === uid;
const blocked = (d, a, b) => d.blocks.some(x => (x.by === a && x.target === b) || (x.by === b && x.target === a));
const related = (d, a, b) => d.projects.some(p => p.clientId === a && p.freelancerId === b);
function getMine(rows, key, uid) {
  const rec = rows.find(x => x.id === key && participant(x, uid));
  if (!rec) fail(404, 'This marketplace record is unavailable.');
  return rec;
}
function notify(d, userId, text, page) {
  d.notifications.unshift({ id: id(), userId, text, page, time: time(), read: false });
  const own = d.notifications.filter(n => n.userId === userId);
  if (own.length > 50) d.notifications = d.notifications.filter(n => n.userId !== userId || own.indexOf(n) < 50);
}
function mask(text) {
  return text.replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, '[email hidden until accepted]')
    .replace(/\+?\d[\d\s()-]{7,15}\d/g, '[phone hidden until accepted]');
}
async function load(u) {
  const marketId = u.demoMarketId || 1;
  let [r] = await sql('SELECT revision, body FROM marketplace WHERE id=?', marketId);
  if (!r) {
    await sql('INSERT INTO marketplace VALUES(?,0,?) ON CONFLICT(id) DO NOTHING', marketId, JSON.stringify(blank));
    [r] = await sql('SELECT revision, body FROM marketplace WHERE id=?', marketId);
  }
  return { revision: r.revision, data: JSON.parse(r.body) };
}
function profile(d, a) {
  const defaults = {headline: 'Freelancer', bio: '', skills: [], categories: [], experience: 0, rate: 300,
    languages: [], timezone: '', availability: 'Not accepting requests', maxActiveProjects: 3,
    responseMinutes: null, responseTime: '—', portfolio: []};
  const settings = d.profiles[a.id] || {};
  const active = d.projects.filter(p => p.freelancerId === a.id && p.status !== 'Completed').length;
  const p = {...defaults, ...settings, id: a.id, role: a.role, name: a.name,
    verified: Boolean(a.verified), email: '', phone: ''};
  if (active >= p.maxActiveProjects && p.availability !== 'Not accepting requests') p.availability = 'Busy';
  const reviews = d.reviews.filter(r => r.freelancerId === a.id);
  const accepted = d.projects.filter(r => r.freelancerId === a.id);
  const settledOffers = d.requests.flatMap(r => {
    if (r.freelancerId !== a.id) return [];
    const sent = r.offers[0]?.at;
    const reply = r.offers.find(o => o.by === a.id)?.at || r.respondedAt;
    return sent && reply ? [Math.max(0, Math.round((Date.parse(reply)-Date.parse(sent))/60000))] : [];
  });
  if (settledOffers.length) {
    p.responseMinutes = Math.round(settledOffers.reduce((a,b)=>a+b,0)/settledOffers.length);
    p.responseTime = p.responseMinutes < 60 ? p.responseMinutes + ' min' : (p.responseMinutes / 60).toFixed(1) + ' hr';
  }
  p.stats = {activeCount: active, completedCount: accepted.length-active,
    avgRating: reviews.length ? Number((reviews.reduce((s,r)=>s+r.rating,0)/reviews.length).toFixed(1)) : 0};
  return p;
}
async function accounts(u) {
  const prefix = u.demoRoom ? 'demo:' + u.demoRoom + ':%' : '';
  const rows = await sql("SELECT id,name,role,CASE WHEN identity LIKE 'google:%' OR EXISTS(SELECT 1 FROM google_links WHERE user_id=users.id) THEN 1 ELSE 0 END AS verified FROM users WHERE identity IS NOT NULL AND ((?='' AND identity NOT LIKE 'demo:%') OR (?<>'' AND identity LIKE ?))", prefix, prefix, prefix);
  return new Map(rows.map(a => [a.id, a]));
}
function projectView(d, u, people) {
  const ownProjects = d.projects.filter(p => participant(p, u.id));
  const ownRequests = d.requests.filter(r => participant(r,u.id)).map(r => related(d,r.clientId,r.freelancerId) ? r : {
    ...r, description:r.clientId===u.id?r.description:mask(r.description),
    offers:r.offers.map(o=>o.by===u.id?o:{...o,note:mask(o.note)})
  });
  const threads = d.threads.filter(t => participant(t, u.id) && !blocked(d,t.clientId,t.freelancerId));
  const buddies = new Set([...ownProjects,...ownRequests,...threads].flatMap(r => [r.clientId,r.freelancerId]));
  const directory = [...people.values()].filter(a => a.id === u.id || buddies.has(a.id) ||
    (a.role === 'freelancer' && d.profiles[a.id] && !blocked(d,a.id,u.id)));
  if (!people.has(u.id)) directory.push(u);
  const visible = new Set(directory.map(a => a.id));
  return {
    users: directory.map(a => profile(d,a)),
    projects: ownProjects,
    requests: ownRequests,
    threads: threads.map(t => ({...t, messages: t.messages.map(m =>
      related(d,t.clientId,t.freelancerId) || m.senderId === u.id ? m :
        {...m,text:mask(m.text),attachments:[]})})),
    reviews: d.reviews.filter(r => r.clientId === u.id || visible.has(r.freelancerId))
      .map(r => ({...r, clientId: visible.has(r.clientId) ? r.clientId : null})),
    notifications: d.notifications.filter(n => n.userId === u.id),
    blockedIds: d.blocks.filter(b => b.by === u.id).map(b => b.target)
  };
}
async function snapshot(u) {
  const [{data,revision},people] = await Promise.all([load(u), accounts(u)]);
  return {...projectView(data,u,people),revision};
}
function getThread(d, cid, fid, projectId, title) {
  let thread = d.threads.find(t => t.clientId === cid && t.freelancerId === fid && t.projectId === projectId);
  if (!thread) {
    thread = { id:id(), clientId:cid, freelancerId:fid, projectId, title, messages:[] };
    d.threads.unshift(thread);
  }
  return thread;
}
function change(d,b,u,people) {
  const isClient = u.role === 'client';
  const target = () => {
    const other = people.get(b.target);
    if (!other || other.id === u.id || other.role === u.role || (other.role === 'freelancer' && !d.profiles[other.id]))
      fail(404,'Account unavailable.');
    return other;
  };
  switch (b.op) {
    case 'profile': {
      if (isClient) fail(403,'Freelancer account required.');
      if (!allowedAvailability.includes(b.availability)) fail(400,'Choose an availability.');
      const list = (s,max) => [...new Set(optional(s,max).split(',').map(x=>x.trim()).filter(Boolean))].slice(0,12);
      d.profiles[u.id] = {
        availability:b.availability,maxActiveProjects:integer(b.maxActiveProjects,1,10,'Project limit'),
        rate:integer(b.rate,300,1000000,'Rate'), experience:integer(b.experience,0,60,'Experience'),
        headline:str(b.headline || 'Freelancer',120,'Headline').trim(), bio:optional(b.bio,1200),
        skills:list(b.skills,500), categories:list(b.categories,300), languages:list(b.languages,200),
        timezone:optional(b.timezone,100),portfolio:b.portfolio ? [{label:'Portfolio',url:link(b.portfolio)}]:[]
      };
      return {};
    }
    case 'request': {
      if (!isClient) fail(403,'Client account required.');
      const other=target();
      const offer=integer(b.offer,500,100000000,'Offer');
      const min=integer(b.budgetMin,500,100000000,'Minimum budget');
      const max=integer(b.budgetMax,min,100000000,'Maximum budget');
      if (offer < min || offer > max) fail(400,'Initial offer must be within your budget.');
      if (blocked(d,u.id,other.id) || profile(d,other).availability === 'Not accepting requests') fail(409,'This freelancer is not accepting your requests.');
      const deadline=optional(b.deadline,10);
      if (deadline && (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || !Number.isFinite(Date.parse(deadline)) ||
        new Date(deadline).toISOString().slice(0,10) !== deadline || deadline < date()))
        fail(400,'Choose a valid future deadline.');
      const r={id:id(),clientId:u.id,freelancerId:other.id,title:str(b.title,120,'Project title').trim(),
        description:str(b.description,8000,'Project request'),budgetMin:min,budgetMax:max,deadline,
        splitMilestones:b.splitMilestones===true,status:'Pending',offers:[{by:u.id,role:u.role,amount:offer,note:'Initial offer',at:time()}]};
      d.requests.unshift(r);
      notify(d,other.id,'New project request: '+r.title,'requests');
      return {requestId:r.id};
    }
    case 'counter':
    case 'accept':
    case 'decline': {
      const r=getMine(d.requests,b.id,u.id);
      if (blocked(d,r.clientId,r.freelancerId)) fail(403,'This conversation is blocked.');
      if (!['Pending','Countered'].includes(r.status)) fail(409,'This request is already closed.');
      const last=r.offers.at(-1);
      if (b.op==='accept' && b.expectedAt && last.at!==b.expectedAt) fail(409,'The offer changed. Refresh and review the new offer.');
      const other=isClient?r.freelancerId:r.clientId;
      if (last.by===u.id && b.op!=='decline') fail(409,'Wait for the other person to respond to your offer.');
      if (!isClient) r.respondedAt ||= time();
      if (b.op==='counter') {
        if (r.offers.length>=40) fail(409,'This request has reached its offer limit.');
        r.offers.push({by:u.id,role:u.role,amount:integer(b.amount,500,100000000,'Counter offer'),note:optional(b.note,1000),at:time()});
        r.status='Countered';
      } else if (b.op==='decline') r.status='Declined';
      else {
        const fl=people.get(r.freelancerId);
        const f=profile(d,fl);
        if (f.availability==='Not accepting requests' || f.stats.activeCount>=f.maxActiveProjects)
          fail(409,'Freelancer project limit reached or requests are paused.');
        const pid=id(), price=last.amount;
        const first=r.splitMilestones?Math.round(price/2):price;
        const milestones=[{id:id(),title:r.splitMilestones?'Scope Verification & Kickoff':'Full Delivery',amount:first,status:'In Progress'}];
        if(r.splitMilestones) milestones.push({id:id(),title:'Final Delivery & Handover',amount:price-first,status:'Pending'});
        d.projects.unshift({id:pid,clientId:r.clientId,freelancerId:r.freelancerId,title:r.title,
          rawMessage:r.description,status:'Pending',agreedPrice:price,paymentStatus:'Pending',progress:0,
          clientMarkedComplete:false,freelancerMarkedComplete:false,milestones,createdAt:date(),deadline:r.deadline});
        r.status='Accepted';r.projectId=pid;
        getThread(d,r.clientId,r.freelancerId,pid,r.title);
      }
      notify(d,other,r.status+' — '+r.title,r.projectId?'projects':'requests');
      return {projectId:r.projectId};
    }
    case 'thread': {
      const p=b.id ? getMine(d.projects,b.id,u.id) : null;
      const other=p ? people.get(isClient?p.freelancerId:p.clientId) : target();
      if(blocked(d,u.id,other.id)) fail(403,'Messaging is blocked.');
      const t=getThread(d,isClient?u.id:other.id,isClient?other.id:u.id,p?.id||null,p?.title||'Pre-hire discussion');
      return {threadId:t.id};
    }
    case 'message':
    case 'readThread': {
      const t=getMine(d.threads,b.id,u.id);
      if(blocked(d,t.clientId,t.freelancerId)) fail(403,'Messaging is blocked.');
      if (b.op==='readThread') {
        for (const m of t.messages) if(!m.readBy.includes(u.id)) m.readBy.push(u.id);
        return {};
      }
      const text=optional(b.text,3000), url=b.url?link(b.url):null;
      if (!text&&!url) fail(400,'Enter a message or link.');
      if (url&&!related(d,t.clientId,t.freelancerId)) fail(403,'Attachment links unlock after a request is accepted.');
      if(t.messages.length>=500) fail(409,'This thread has reached its message limit.');
      t.messages.push({id:id(),senderId:u.id,text:text||'Shared link',attachments:url?[{name:optional(b.label,100)||'Link',url}]:[],timestamp:time(),readBy:[u.id]});
      notify(d,isClient?t.freelancerId:t.clientId,'New message in '+t.title,'messages');
      return {};
    }
    case 'milestone':
    case 'paid':
    case 'finish': {
      const p=getMine(d.projects,b.id,u.id);
      const other=isClient?p.freelancerId:p.clientId;
      if(b.op==='paid'){
        if(!isClient) fail(403,'Only the client can record payment.');
        p.paymentStatus='Paid';p.paidAt ||= date();
      } else if(b.op==='milestone'){
        if(p.status==='Completed') fail(409,'The project is complete.');
        const m=p.milestones.find(x=>x.id===b.milestoneId);
        if(!m) fail(404,'Unknown milestone.');
        m.status=m.status==='Completed'?'In Progress':'Completed';
        p.progress=Math.round(p.milestones.filter(x=>x.status==='Completed').length/p.milestones.length*100);
        p.clientMarkedComplete=false;p.freelancerMarkedComplete=false;
      } else {
        if(p.milestones.some(m=>m.status!=='Completed')) fail(409,'Complete all milestones first.');
        p[isClient?'clientMarkedComplete':'freelancerMarkedComplete']=true;
        if(p.clientMarkedComplete&&p.freelancerMarkedComplete) {
          p.status='Completed';p.progress=100;p.completedAt ||= date();
        }
      }
      notify(d,other,p.title+' was updated','projects');
      return {};
    }
    case 'review': {
      const p=getMine(d.projects,b.id,u.id);
      if(!isClient || p.status!=='Completed') fail(403,'Only the client can review a completed project.');
      if(d.reviews.some(r=>r.projectId===p.id)) fail(409,'A review already exists for this project.');
      d.reviews.unshift({id:id(),projectId:p.id,freelancerId:p.freelancerId,clientId:p.clientId,
        rating:integer(b.rating,1,5,'Rating'),text:str(b.text,2000,'Review').trim(),freelancerReply:'',createdAt:date()});
      notify(d,p.freelancerId,'New review for '+p.title,'rate-limit');
      return {};
    }
    case 'reviewReply': {
      const r=d.reviews.find(x=>x.id===b.id&&x.freelancerId===u.id);
      if(!r) fail(404,'Review unavailable.');
      if(r.freelancerReply) fail(409,'You already replied to this review.');
      r.freelancerReply=str(b.text,2000,'Reply').trim();return {};
    }
    case 'block':
    case 'report': {
      const other=target();
      if(b.op==='block'){
        if(!d.blocks.some(x=>x.by===u.id && x.target===other.id)) d.blocks.push({by:u.id,target:other.id});
      } else d.reports.push({id:id(),by:u.id,target:other.id,reason:str(b.reason,160,'Reason'),time:time()});
      return {};
    }
    case 'unblock':
      d.blocks=d.blocks.filter(x=>x.by!==u.id||x.target!==b.id);
      return {};
    case 'readNotifications':
      for(const n of d.notifications) if(n.userId===u.id&&(!b.id||n.id===b.id)) n.read=true;
      return {};
    default: fail(400,'Unknown marketplace action.');
  }
}
async function action(b,u) {
  const people=await accounts(u);
  if(!people.has(u.id)) fail(403,'Create or sign in to an account to use marketplace actions.');
  for(let attempt=0;attempt<4;attempt++){
    const {revision,data}=await load(u);
    const result=change(data,b,u,people);
    const saved=await sql('UPDATE marketplace SET body=?,revision=revision+1 WHERE id=? AND revision=? RETURNING revision',
      JSON.stringify(data),u.demoMarketId || 1,revision);
    if(saved.length) return {...result,marketplace:{...projectView(data,u,people),revision:saved[0].revision}};
  }
  fail(409,'Another update arrived at the same time. Please retry.');
}
async function briefSource(pid,u) {
  const {data}=await load(u);
  return getMine(data.projects,pid,u.id);
}
module.exports={snapshot,action,briefSource};
