const test=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const once=require('node:events').once;

test('marketplace offers, chat, project brief, files, payment and reviews persist across accounts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'br-market-'));
  const app=spawn(process.execPath,['--require','./test/provider-fixture.cjs','local.cjs'],{
    cwd:join(__dirname,'..'),env:{...process.env,PORT:'31388',APP_ORIGIN:'http://localhost:31388',
      BRIEFREADY_DB:join(dir,'test.sqlite'),TURSO_DATABASE_URL:'',GEMINI_API_KEY:'fixture',GEMINI_MODEL:'fixture'},
    stdio:['ignore','pipe','inherit']
  });
  t.after(async()=>{if(app.exitCode===null){const exited=once(app,'exit');app.kill();await exited;}await rm(dir,{force:true,recursive:true});});
  await once(app.stdout,'data');
  function session() {
    let cookie='';
    return async (route,input,expected=200)=>{
      const response=await fetch('http://localhost:31388/api/'+route,{method:input?'POST':'GET',
        headers:{cookie,'Content-Type':'application/json'},body:input&&JSON.stringify(input)});
      const set=response.headers.get('set-cookie');
      if(set)cookie=set.split(';')[0];
      const data=response.headers.get('content-type')?.includes('application/json')?await response.json():await response.text();
      assert.equal(response.status,expected,route+' '+JSON.stringify(data));
      return data;
    };
  }
  const owner=session(),client=session(),outsider=session();
  async function signup(api,role,name){return (await api('auth/signup',{role,name,email:name.toLowerCase().replaceAll(' ','-')+'@example.invalid',password:'marketplace-test'})).user;}
  const f=await signup(owner,'freelancer','Test Freelancer'), c=await signup(client,'client','Test Client');
  await signup(outsider,'client','Test Outsider');
  const state=async api=>(await api('marketplace')).marketplace;
  const action=(api,op,data,expected)=>api('marketplace',{op,...data},expected);
  assert.equal((await state(client)).users.some(u=>u.id===f.id),false);
  await action(owner,'profile',{availability:'Available now',maxActiveProjects:2,rate:800,experience:3,headline:'Web developer',languages:'English,Hindi',skills:'React,Node.js',portfolio:'https://example.com'});
  const profile=(await state(client)).users.find(u=>u.id===f.id);
  assert.equal(profile.rate,800);
  assert.equal(profile.email,'');
  const text='Build a college website. We do not want a mobile app. We may add payments later. Budget and launch date are still undecided.';
  const savedDraft=(await owner('projects/draft',{message:text,requestId:'standalone'})).project;
  assert.ok((await owner('projects')).projects.some(p=>p.id===savedDraft.id));
  await client('projects/'+savedDraft.id,undefined,404);
  const analyzed=(await owner('analyze',{message:text,projectId:savedDraft.id,requestId:'standalone-analysis'})).project;
  assert.equal(analyzed.id,savedDraft.id);
  const {requestId}=await action(client,'request',{target:f.id,title:'College website',description:text,budgetMin:10000,budgetMax:30000,offer:24000,splitMilestones:true});
  assert.equal((await state(outsider)).requests.length,0);
  await action(client,'accept',{id:requestId},409);
  await action(outsider,'counter',{id:requestId,amount:25000},404);
  await action(owner,'counter',{id:requestId,amount:26000,note:'Includes handover'});
  const {threadId}=await action(client,'thread',{target:f.id});
  await action(client,'message',{id:threadId,text:'Use hidden@example.invalid'});
  assert.match((await state(owner)).threads[0].messages[0].text,/email hidden/);
  await action(client,'message',{id:threadId,url:'https://example.com'},403);
  await action(owner,'readThread',{id:threadId});
  assert.equal((await state(client)).threads[0].messages[0].readBy.length,2);
  const {projectId}=await action(client,'accept',{id:requestId});
  await action(client,'accept',{id:requestId},409);
  assert.equal((await state(owner)).projects.length,1);
  await outsider('marketplace/brief',{id:projectId},404);
  let {project}=await owner('marketplace/brief',{id:projectId});
  const pid=project.id;
  assert.equal(project.marketplaceDraft,true);
  assert.equal((await client('marketplace/brief',{id:projectId})).project.id,pid);
  project=(await owner('analyze',{projectId:pid,requestId:'first',message:text})).project;
  assert.equal(project.id,pid);
  assert.equal(project.marketplaceDraft,false);
  const route='projects/'+pid;
  const payment=project.items.find(x=>x.title==='Payments');
  async function change(op,data){project=(await owner(route,{op,revision:project.revision,requestId:crypto.randomUUID(),...data})).project;}
  await change('patch',{itemId:payment.id,published_to_client:true});
  const pdf='%PDF-1.4\nbriefready test';
  project=(await owner(route+'/files',{op:'attachment',revision:project.revision,requestId:'file',itemId:payment.id,name:'demo.pdf',content:Buffer.from(pdf).toString('base64')})).project;
  const fileUrl=route+'/files/'+project.attachments[0].id;
  assert.equal(await client(fileUrl),pdf);
  await outsider(fileUrl,undefined,404);
  await change('deleteAttachment',{id:project.attachments[0].id});
  await client(fileUrl,undefined,404);
  await change('publishBrief',{});
  assert.match((await client(route)).project.brief,/Out of scope/);
  const job=(await state(owner)).projects[0];
  await action(client,'review',{id:job.id,text:'Good coordination',rating:5},403);
  for(const m of job.milestones) await action(owner,'milestone',{id:job.id,milestoneId:m.id});
  await action(owner,'finish',{id:job.id});await action(client,'finish',{id:job.id});
  await action(owner,'paid',{id:job.id},403);
  await action(client,'paid',{id:job.id});
  assert.equal((await state(owner)).projects[0].paymentStatus,'Paid');
  await action(client,'review',{id:job.id,text:'Good coordination',rating:5});
  const [review]=(await state(owner)).reviews;
  await action(owner,'reviewReply',{id:review.id,text:'Thanks!'});
  await action(owner,'reviewReply',{id:review.id,text:'Duplicate'},409);
  await action(client,'report',{target:f.id,reason:'Other'});
  await action(client,'block',{target:f.id});
  await action(owner,'message',{id:threadId,text:'Blocked now'},403);
  await action(client,'unblock',{id:f.id});
  await action(owner,'message',{id:threadId,text:'Project complete'});
  assert.ok((await state(client)).notifications.length);
  await action(client,'readNotifications',{});
  assert.ok((await state(client)).notifications.every(n=>n.read));
  assert.equal((await state(outsider)).projects.length,0);
  assert.equal((await state(owner)).reviews[0].clientId,c.id);
});
