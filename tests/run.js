const assert = require('assert');
const { analyze, detectScopeCreep, snapshotFromBrief, applyPricesAndGate } = require('../server/engine/index');
const { findEvidence } = require('../server/engine/evidence');
const { buildProfileQuestions, mergeProfileQuestions, buildChecklist, buildGiveUs, buildBenefits } = require('../server/engine/profile');
const http = require('http');
const { spawn } = require('child_process');
const fs = require('fs');

function test(name, fn){ try { fn(); console.log('PASS', name); return 1; } catch(e){ console.error('FAIL', name); console.error('  ', e.message); return 0; } }

let pass=0, total=0;
const sample = `Hi, I need a website for my restaurant. Maybe 5 pages. I want online ordering and a menu. No online payments for now. Can you make it look modern and simple? Launch next month. Budget is flexible. Thanks, Priya`;

function fetch(url, options={}){
  return new Promise((resolve, reject)=>{
    const u=new URL(url);
    const opts={hostname:u.hostname,port:u.port||3000,path:u.pathname+u.search,method:options.method||'GET',headers:options.headers||{}};
    Object.assign(opts.headers, options.headers||{}); if(options.body){opts.headers['content-type']='application/json';opts.headers['content-length']=Buffer.byteLength(options.body);}
    const req=http.request(opts,res=>{let d='';res.on('data',c=>d+=c);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:d}));});
    req.on('error',reject);
    if(options.body)req.write(options.body);
    req.end();
  });
}

let r;
total++; pass += test('A2/A3 analyzes Ravi/Priya sample', () => {
  r = analyze(sample);
  assert(r.ok);
  assert(Array.isArray(r.items) && r.items.length >= 5);
});

total++; pass += test('A3 ordering/menu Confirmed, launch Unclear, budget Missing', () => {
  const by = (label) => r.items.find(i=>i.label.toLowerCase().includes(label));
  const ordering = r.items.find(i=>/ordering/.test(i.label.toLowerCase()));
  const menu = r.items.find(i=>/menu/.test(i.label.toLowerCase()));
  const date = r.items.find(i=>i.category==='date');
  const budget = r.items.find(i=>i.category==='budget');
  assert(ordering && ordering.status==='Confirmed', 'ordering confirmed');
  assert(menu && menu.status==='Confirmed', 'menu confirmed');
  assert(date && date.status==='Unclear', 'launch date unclear');
  assert(budget && budget.status==='Missing', 'budget missing');
});

total++; pass += test('A4 verified evidence has offsets', () => {
  const conf = r.items.filter(i=>i.status==='Confirmed');
  assert(conf.length>0);
  conf.forEach(i=>{ assert(i.evidence.verified===true, i.label+' verified'); assert(i.evidence.start>=0); assert(i.evidence.end>i.evidence.start); });
});

total++; pass += test('A4 invented quote is unverified', () => {
  const ev = findEvidence(sample, 'this quote does not exist at all');
  assert(ev.verified === false);
});

total++; pass += test('A4 altered-number quote is unverified', () => {
  const ev = findEvidence(sample, 'Maybe 6 pages');
  assert(ev.verified === false);
});

total++; pass += test('S2 vague words flagged (modern/simple) and not breakfast/fast-inside', () => {
  const words = r.vagueFlags.map(v=>v.word.toLowerCase());
  assert(words.includes('modern'));
  assert(words.includes('simple'));
  const r2 = analyze('I want a breakfast menu page.');
  const w2 = r2.vagueFlags.map(v=>v.word.toLowerCase());
  assert(!w2.includes('fast'), 'fast inside breakfast should not flag');
  const r2b = analyze('Need a fast website.');
  assert(r2b.vagueFlags.map(v=>v.word.toLowerCase()).includes('fast'), 'standalone fast should flag');
});

total++; pass += test('B1 contradiction next month vs 10 days flagged', () => {
  const r3 = analyze('Launch is next month. Actually we need it in 10 days. Budget is $2000.');
  assert(r3.contradictions.length >= 1, 'has contradiction');
  const c = r3.contradictions.find(c=>c.type==='deadline');
  assert(c, 'deadline contradiction');
  assert(c.status==='Unresolved');
  assert(c.statementA.quote && c.statementB.quote);
});

total++; pass += test('B3 gate blocks sample then passes when resolved', () => {
  assert(r.gate.status === 'Blocked');
  const rules = r.gate.failed.map(f=>f.rule);
  assert(rules.includes('R1'));
  assert(rules.includes('R2'));
  assert(rules.includes('R3'));
  // resolved
  const fixed = JSON.parse(JSON.stringify(r.items));
  const budget = fixed.find(i=>i.category==='budget'); budget.status='Confirmed'; budget.value='$2000'; budget.evidence={quote:'Budget is $2000',start:0,end:1,verified:true,match:'exact'};
  const date = fixed.find(i=>i.category==='date'); date.status='Confirmed'; date.value='2026-06-10'; date.evidence={quote:'Launch on 2026-06-10',start:0,end:1,verified:true,match:'exact'};
  // give prices
  const prices = {}; fixed.filter(i=>['deliverable','feature','pages'].includes(i.category)&&i.status==='Confirmed').forEach(i=>prices[i.id]=100);
  // need a fresh analyze-like gate via apply function
  const { applyPricesAndGate } = require('../server/engine/index');
  const gate2 = applyPricesAndGate(fixed, prices, []);
  assert(gate2.status==='Ready', 'gate ready: '+JSON.stringify(gate2.failed));
});

total++; pass += test('A5 snapshot + B2 scope creep detects added table booking', () => {
  const snap = snapshotFromBrief({items:r.items, project:'Test'});
  assert(snap.version===1);
  assert(Array.isArray(snap.items));
  const rNew = analyze('Please also add table booking and a loyalty program.');
  const creep = detectScopeCreep(snap.items, rNew.items, 'Please also add table booking and a loyalty program.');
  const labels = creep.additions.map(a=>(a.label+' '+a.value).toLowerCase()).join(' ');
  assert(creep.additions.length >= 1, 'has additions');
  assert(/booking|loyalty|table/.test(labels), 'mentions added feature');
});

total++; pass += test('A6 questions include budget/deadline and are de-duplicated', () => {
  const texts = r.questions.map(q=>q.text.toLowerCase());
  assert(texts.some(t=>t.includes('budget')));
  assert(texts.some(t=>t.includes('launch') || t.includes('deadline')));
  const norm = t=>t.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const set = new Set(texts.map(norm));
  assert(set.size === texts.length, 'no duplicates');
});

total++; pass += test('Negated feature not confirmed as in-scope', () => {
  const pay = r.items.find(i=>/payment/.test(i.label.toLowerCase()) && i.category!=='budget');
  assert(pay, 'payment item exists');
  assert(pay.status !== 'Confirmed' || /not included|no/i.test(pay.value), 'not confirmed as in-scope payment');
});

total++; pass += test('Empty input throws', () => {
  let threw=false; try { analyze('   '); } catch(e){ threw=true; assert(e.code==='EMPTY_INPUT'); }
  assert(threw);
});

// ---- NEW TESTS (per task requirements) ----

// TEST: Bakery input -> all Confirmed including Home/About/Contact; only Approval and Done criteria Missing; zero Unclear
total++; pass += test('Bakery input: all Confirmed, only Approval+Done Missing, zero Unclear', () => {
  const text = '5 pages bakery website by 10 Jan 2027. Budget Rs 40000. Home, menu, about, gallery, contact. We will provide photos and text. Online booking form needed.';
  const r = analyze(text);
  assert(r.ok, 'analyze should succeed');
  const unclear = r.items.filter(i=>i.status==='Unclear');
  assert(unclear.length===0, 'expected zero Unclear, got '+unclear.length+': '+unclear.map(i=>i.label).join(', '));
  const missing = r.items.filter(i=>i.status==='Missing');
  const missingLabels = missing.map(i=>i.label);
  assert(missingLabels.some(l=>l.toLowerCase().includes('approval')), 'missing Approval / primary contact');
  assert(missingLabels.some(l=>l.toLowerCase().includes('done criteria')), 'missing Done criteria');
  // Home/About/Contact all Confirmed (labels are "Page: X")
  for(const label of ['Home','About','Contact']){
    const it = r.items.find(i=>i.label.toLowerCase()==='page: '+label.toLowerCase() || i.label.toLowerCase()===label.toLowerCase());
    assert(it && it.status==='Confirmed', label+' should be Confirmed, got '+(it?it.status+' ('+it.label+')':'missing'));
  }
  // Gallery and Menu Confirmed
  for(const label of ['Gallery','Menu']){
    const it = r.items.find(i=>i.label.toLowerCase()==='page: '+label.toLowerCase() || i.label.toLowerCase()===label.toLowerCase());
    assert(it && it.status==='Confirmed', label+' should be Confirmed');
  }
});

// TEST: Hedge across sentence boundary + "Around 5 pages maybe" -> Unclear
total++; pass += test('Hedge: pages Confirmed, blog Unclear (across sentence); "Around 5 pages maybe" -> Unclear', () => {
  const r1 = analyze('5 pages website. Maybe add a blog later.');
  const pages = r1.items.find(i=>i.category==='pages' && !i.isName);
  const blog = r1.items.find(i=>i.label.toLowerCase()==='blog');
  assert(pages && pages.status==='Confirmed', 'pages should be Confirmed, got '+(pages?pages.status:'missing'));
  assert(blog && blog.status==='Unclear', 'blog should be Unclear, got '+(blog?blog.status:'missing'));

  const r2 = analyze('Around 5 pages maybe');
  const pages2 = r2.items.find(i=>i.category==='pages' && !i.isName);
  assert(pages2 && pages2.status==='Unclear', '"Around 5 pages maybe" pages should be Unclear, got '+(pages2?pages2.status:'missing'));
});

// TEST: Negation and trap-word still pass (whole-word matching: breakfast/homepage confirms nothing)
total++; pass += test('Negation/trap-word: negated features not confirmed as in-scope; breakfast trap-word', () => {
  const r = analyze('No payment, no login');
  const pay = r.items.find(i=>/payment/.test(i.label.toLowerCase()) && i.category!=='budget');
  assert(pay, 'payment item exists');
  assert(pay.status!=='Confirmed' || /not included|no/i.test(pay.value) || pay.category==='constraint', 'payment not confirmed as in-scope feature');
  const login = r.items.find(i=>/login/.test(i.label.toLowerCase()));
  assert(login, 'login item exists');
  assert(login.status!=='Confirmed' || /not included|no/i.test(login.value) || login.category==='constraint', 'login not confirmed as in-scope feature');

  // whole-word trap: "fast" inside "breakfast" should NOT flag
  const r2 = analyze('I want a breakfast menu page.');
  const w2 = r2.vagueFlags.map(v=>v.word.toLowerCase());
  assert(!w2.includes('fast'), 'fast inside breakfast should not flag');
});

// TEST: Approve then Export -> file downloads with brief + embedded snapshot, no 404
total++; pass += test('Approve then Export: downloads brief + embedded snapshot, no 404', async () => {
  let server;
  try {
    server = spawn('node', ['server/index.js'], { stdio: ['ignore','pipe','pipe'] });
    await new Promise(res=>setTimeout(res, 1500));

    // Login (demo profile) - brief APIs require auth
    const lr = await fetch('http://localhost:3000/api/auth/login', { method:'POST', body: JSON.stringify({ email:'demo@briefready.app', password:'demo1234' }) });
    const ld = JSON.parse(lr.body);
    assert(ld.ok && ld.token, 'demo login should work');
    const AUTH = { Authorization: 'Bearer ' + ld.token };
    const unauth = await fetch('http://localhost:3000/api/analyze', { method:'POST', body: JSON.stringify({ text:'x' }) });
    assert(unauth.status===401, 'analyze without login should be 401, got '+unauth.status);

    // Analyze
    const ar = await fetch('http://localhost:3000/api/analyze', {
      method:'POST', headers:AUTH, body: JSON.stringify({ text: '5 pages bakery website by 10 Jan 2027. Budget Rs 40000. Home, menu, about, gallery, contact.', meta:{type:'paste',name:'test'} })
    });
    assert(ar.status===200, 'analyze HTTP '+ar.status);
    const ad = JSON.parse(ar.body);
    assert(ad.ok, 'analyze ok: '+(ad.error||''));
    const briefId = ad.id;

    // Approve
    const apr = await fetch('http://localhost:3000/api/brief/'+briefId+'/approve', { method:'POST', headers:AUTH });
    assert(apr.status===200, 'approve HTTP '+apr.status);
    const apd = JSON.parse(apr.body);
    assert(apd.ok, 'approve ok: '+(apd.error||''));
    assert(apd.snapshot, 'snapshot returned on approve');

    // Export MD
    const er = await fetch('http://localhost:3000/api/export/'+briefId+'?format=md', { headers:AUTH });
    assert(er.status!==404, 'export must not 404');
    assert(er.status===200, 'export HTTP '+er.status);
    const cd = er.headers['content-disposition']||'';
    assert(/attachment/.test(cd), 'Content-Disposition should be attachment');
    assert(er.body.includes('# BriefReady Brief'), 'export body should contain brief');
    assert(er.body.includes('Baseline Snapshot'), 'export should embed snapshot JSON');
    assert(er.body.includes('```json'), 'export should include JSON code block');

    // Export PDF
    const er2 = await fetch('http://localhost:3000/api/export/'+briefId+'?format=pdf', { headers:AUTH });
    assert(er2.status===200, 'export PDF HTTP '+er2.status);
    assert(er2.body.startsWith('%PDF'), 'export PDF should be a real PDF file');

  } finally {
    try { server.kill(); } catch(_){}
  }
});

// TEST: Role=Freelancer, Domain=Restaurant -> questions include menu, ordering/booking, delivery area, payment terms; no clinic/e-commerce
total++; pass += test('Profile: Freelancer+Restaurant questions', () => {
  const profile = { role:'freelancer', domain:'restaurant' };
  const items = [
    { id:'1', label:'Menu', category:'feature', value:'Menu', status:'Confirmed', reason:'', evidence:{quote:'menu',verified:true} },
    { id:'2', label:'Booking', category:'feature', value:'Booking', status:'Confirmed', reason:'', evidence:{quote:'booking',verified:true} },
    { id:'3', label:'Budget', category:'budget', value:'$5000', status:'Missing', reason:'', evidence:{quote:'',verified:false} },
    { id:'4', label:'Deadline', category:'date', value:'soon', status:'Missing', reason:'', evidence:{quote:'',verified:false} }
  ];
  const base = buildProfileQuestions(profile, items, [], []);
  const merged = mergeProfileQuestions([], base.profileLayer||[]);
  const texts = merged.map(q=>q.text.toLowerCase());
  assert(texts.some(t=>t.includes('menu')), 'should include menu question: '+JSON.stringify(texts));
  assert(texts.some(t=>t.includes('order')||t.includes('booking')), 'should include ordering/booking: '+JSON.stringify(texts));
  assert(texts.some(t=>t.includes('deliver')||t.includes('area')), 'should include delivery area: '+JSON.stringify(texts));
  assert(texts.some(t=>t.includes('payment')), 'should include payment terms: '+JSON.stringify(texts));
  assert(!texts.some(t=>t.includes('doctor')||t.includes('clinic')||t.includes('patient')), 'no clinic questions: '+JSON.stringify(texts));
  assert(!texts.some(t=>t.includes('product')||t.includes('e-commerce')), 'no e-commerce questions: '+JSON.stringify(texts));
});

// TEST: Role=Client/Business Owner, Domain=Bakery -> benefits from confirmed items only; give us ticks and blanks
total++; pass += test('Profile: Client/Bakery benefits panel + give us ticks and blanks', () => {
  const text = '5 pages bakery website by 10 Jan 2027. Budget Rs 40000. Home, menu, about, gallery, contact. We will provide photos and text. Online booking form needed.';
  const r = analyze(text, { role:'client_owner', domain:'restaurant' });
  const benefits = r.profile.benefits || [];
  assert(benefits.length>0, 'should have benefits from confirmed items');
  const benefitText = benefits.join(' ').toLowerCase();
  assert(benefitText.includes('book')||benefitText.includes('menu')||benefitText.includes('order'), 'should include booking/menu benefits: '+JSON.stringify(benefits));
  // should NOT include generic benefits when confirmed items exist
  assert(!benefitText.includes('faster quotes'), 'should not include generic benefits when confirmed items exist: '+JSON.stringify(benefits));

  const giveUs = r.profile.giveUs || [];
  const giveUsMap = {}; giveUs.forEach(g=>{ giveUsMap[g.key]=g.present; });
  assert(giveUsMap.pages===true, 'pages should be tick');
  assert(giveUsMap.photos===true||giveUsMap.content===true, 'content/photos should be tick');
  assert(giveUsMap.domain!==true, 'domain should be blank');
  assert(giveUsMap.address!==true, 'address should be blank');
  assert(giveUsMap.phone!==true, 'phone should be blank');
  assert(giveUsMap.social!==true, 'social links should be blank');
});

// TEST: Switching profile updates questions/checklist without re-pasting; General+General = universal only
total++; pass += test('Profile: switching profile updates questions; General+General = universal only', () => {
  const items = [
    { id:'1', label:'Budget', category:'budget', value:'$5000', status:'Missing', reason:'', evidence:{quote:'',verified:false} }
  ];
  // General + General => universal only (5 questions)
  const baseGG = buildProfileQuestions({role:'general',domain:'general'}, items, [], []);
  const mergedGG = mergeProfileQuestions([], baseGG.profileLayer||[]);
  assert(mergedGG.length===5, 'General+General should have exactly 5 universal questions, got '+mergedGG.length);
  const keysGG = new Set(mergedGG.map(q=>q.profileKey));
  assert(!keysGG.has('menu_ready')&&!keysGG.has('appt')&&!keysGG.has('product_count'), 'no domain questions for General+General');

  // Freelancer + Restaurant => adds domain + role questions
  const baseFR = buildProfileQuestions({role:'freelancer',domain:'restaurant'}, items, [], []);
  const mergedFR = mergeProfileQuestions([], baseFR.profileLayer||[]);
  const textsFR = mergedFR.map(q=>q.text.toLowerCase());
  assert(textsFR.some(t=>t.includes('menu')), 'freelancer+restaurant should include domain questions');
  assert(textsFR.some(t=>t.includes('payment')), 'freelancer role should include payment terms');
});

// TEST: Dropdown search filters options (typing "rest" shows Restaurant)
total++; pass += test('Frontend: dropdown search filtering exists', () => {
  const appJs = fs.readFileSync('public/app.js','utf8');
  assert(appJs.includes('function filterSelect'), 'filterSelect function should exist in app.js');
  assert(!appJs.includes('roleSearch'), 'role search removed - role lives on the profile');
  assert(appJs.includes('domainSearch.addEventListener'), 'domain search listener should exist');
  // Verify filter logic filters by option text
  assert(appJs.includes('opt.text.toLowerCase().includes(q)'), 'filter should match option text');
});


// TEST: A1 parse works with pure Node deps (no Python): txt, pdf, docx + specific errors
total++; pass += test('A1 parse txt/pdf/docx and bad-file errors (no Python)', () => {
  const { spawnSync } = require('child_process');
  const code = `
    const { parseBuffer } = require('./server/engine/parse');
    const { buildPdf, buildDocx } = require('./server/engine/export');
    (async()=>{
      const txt = await parseBuffer(Buffer.from('Need a 5 page website.'), 'req.txt');
      if (!txt.text.includes('5 page')) throw new Error('txt parse');
      const brief = {id:'t1',status:'approved',source:'Need a website',items:[],contradictions:[],questions:[]};
      const pdfBuf = await buildPdf(brief, {items:[]});
      if (!pdfBuf.toString('latin1').startsWith('%PDF')) throw new Error('pdf build magic');
      const pdf = await parseBuffer(pdfBuf, 'req.pdf');
      if (!/BriefReady/.test(pdf.text)) throw new Error('pdf parse text: '+pdf.text.slice(0,80));
      if (!pdf.meta.positions.length) throw new Error('pdf positions');
      const docxBuf = await buildDocx(brief, {items:[]});
      if (docxBuf[0]!==0x50 || docxBuf[1]!==0x4b) throw new Error('docx build magic PK');
      const docx = await parseBuffer(docxBuf, 'req.docx');
      if (!/BriefReady/.test(docx.text)) throw new Error('docx parse text');
      const bad = [[Buffer.from('x'),'a.exe','Unsupported'],[Buffer.from('not a pdf'),'a.pdf','Could not read this PDF'],[Buffer.from('not a docx'),'a.docx','corrupted'],[Buffer.from('   '),'a.txt','empty']];
      for (const [buf,name,part] of bad) {
        let threw='';
        try { await parseBuffer(buf,name); } catch(e){ threw=e.message; }
        if (!threw.includes(part)) throw new Error(name+' error should mention '+part+', got: '+threw);
      }
      console.log('PARSE_OK');
    })().catch(e=>{ console.error(e.message); process.exit(1); });
  `;
  const r = spawnSync('node', ['-e', code], { encoding:'utf8' });
  assert(r.status===0 && r.stdout.includes('PARSE_OK'), 'parse subprocess: '+(r.stderr||r.stdout));
});

// TEST: A5 export blocked before approval; snapshot JSON downloadable after
total++; pass += test('A5 export requires approval; snapshot JSON after approval', () => {
  const src = fs.readFileSync('server/index.js','utf8');
  assert(src.includes("b.status !== 'approved'"), 'export must check approved status');
  assert(src.includes("format === 'json'"), 'snapshot JSON export exists');
  const html = fs.readFileSync('public/index.html','utf8');
  assert(html.includes('btnExportSnapshot'), 'snapshot download button exists');
});



// TEST: profile accounts - register with role, login, wrong password, role validation
total++; pass += test('Auth: register/login/role/password hashing', () => {
  const auth = require('../server/engine/auth');
  const stored = auth.hashPassword('secret123');
  assert(!stored.includes('secret123'), 'password must not be stored in plain text');
  assert(auth.verifyPassword('secret123', stored), 'correct password verifies');
  assert(!auth.verifyPassword('wrong', stored), 'wrong password rejected');
  assert(auth.validateRegistration({name:'A',email:'a@b.co',password:'123456',role:'freelancer'})===null, 'valid registration passes');
  assert(auth.validateRegistration({name:'A',email:'bad',password:'123456',role:'freelancer'}), 'bad email rejected');
  assert(auth.validateRegistration({name:'A',email:'a@b.co',password:'123',role:'freelancer'}), 'short password rejected');
  assert(auth.validateRegistration({name:'A',email:'a@b.co',password:'123456',role:'king'}), 'unknown role rejected');
  const html = fs.readFileSync('public/index.html','utf8');
  assert(html.includes('authOverlay') && html.includes('roleGrid'), 'login UI with role picker exists');
  assert(!html.includes('id="roleSelect"'), 'role picker removed from client request panel');
});


// TEST: Google sign-in helpers (OAuth URL, config gate, profile fetch)
total++; pass += test('Auth: Google OAuth helpers', () => {
  const google = require('../server/engine/google');
  assert(!google.googleConfig({}).configured, 'unconfigured without env');
  assert(google.googleConfig({GOOGLE_CLIENT_ID:'id',GOOGLE_CLIENT_SECRET:'secret'}).configured, 'configured with env');
  const url = google.buildAuthUrl({clientId:'abc.apps.googleusercontent.com', redirect:'https://example.com/api/auth/google/callback', state:'xyz'});
  assert(url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'), 'auth url host');
  assert(url.includes('client_id=abc.apps.googleusercontent.com') && url.includes('state=xyz') && url.includes('scope=openid+email+profile'), 'auth url params');
  const html = fs.readFileSync('public/index.html','utf8');
  assert(!html.includes('Continue with Google'), 'google button removed - email/password only');
});

console.log(`
${pass}/${total} tests passed`);
process.exit(pass===total ? 0 : 1);
