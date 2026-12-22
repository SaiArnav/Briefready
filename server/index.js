const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { parseBuffer, MAX_BYTES } = require('./engine/parse');
const { analyze, applyPricesAndGate, detectScopeCreep, snapshotFromBrief, definitionOfDone } = require('./engine/index');
const { buildPdf, buildDocx } = require('./engine/export');
const auth = require('./engine/auth');
const google = require('./engine/google');
const crypto = require('crypto');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES } });
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

const DATA = path.join(__dirname, '..', 'data', 'store.json');
function loadStore(){
  let s;
  try { s = JSON.parse(fs.readFileSync(DATA,'utf8')); } catch { s = {}; }
  s.briefs = s.briefs || {}; s.users = s.users || {}; s.sessions = s.sessions || {}; s.oauthStates = s.oauthStates || {};
  return s;
}
function seedDemoUser(){
  const store = loadStore();
  if (!Object.values(store.users).some(u => u.email === 'demo@briefready.app')) {
    const id = 'usr_demo';
    store.users[id] = { id, name: 'Demo Freelancer', email: 'demo@briefready.app', role: 'freelancer', passwordHash: auth.hashPassword('demo1234'), createdAt: new Date().toISOString() };
    saveStore(store);
  }
}
function currentUser(req){
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const store = loadStore();
  const userId = store.sessions[token];
  return userId ? store.users[userId] || null : null;
}
function requireAuth(req,res,next){
  const user = currentUser(req);
  if (!user) return res.status(401).json({ok:false,error:'Please log in to continue.'});
  req.user = user;
  next();
}
function ownedBrief(req,res){
  const store = loadStore();
  const b = store.briefs[req.params.id];
  if (!b) { res.status(404).json({ok:false,error:'Brief not found.'}); return null; }
  if (b.ownerId && b.ownerId !== req.user.id) { res.status(403).json({ok:false,error:'This brief belongs to another account.'}); return null; }
  return { store, b };
}
function saveStore(s){ fs.mkdirSync(path.dirname(DATA),{recursive:true}); fs.writeFileSync(DATA, JSON.stringify(s,null,2)); }

app.get('/api/health', (req,res)=> res.json({ok:true, name:'BriefReady'}));

seedDemoUser();

app.post('/api/auth/register', (req,res)=>{
  const { name, email, password, role } = req.body || {};
  const err = auth.validateRegistration({ name, email, password, role });
  if (err) return res.status(400).json({ok:false,error:err});
  const store = loadStore();
  const normEmail = String(email).trim().toLowerCase();
  if (Object.values(store.users).some(u => u.email === normEmail)) {
    return res.status(409).json({ok:false,error:'An account with this email already exists. Please log in.'});
  }
  const id = 'usr_' + Date.now().toString(36) + Math.random().toString(36).slice(2,7);
  const user = { id, name: String(name).trim(), email: normEmail, role, passwordHash: auth.hashPassword(String(password)), createdAt: new Date().toISOString() };
  store.users[id] = user;
  const token = auth.newToken();
  store.sessions[token] = id;
  saveStore(store);
  res.json({ ok:true, token, user: auth.publicUser(user) });
});

app.post('/api/auth/login', (req,res)=>{
  const { email, password } = req.body || {};
  const store = loadStore();
  const user = Object.values(store.users).find(u => u.email === String(email||'').trim().toLowerCase());
  if (!user || !user.passwordHash || !auth.verifyPassword(String(password||''), user.passwordHash)) {
    return res.status(401).json({ok:false,error:'Email or password is incorrect.'});
  }
  const token = auth.newToken();
  store.sessions[token] = user.id;
  saveStore(store);
  res.json({ ok:true, token, user: auth.publicUser(user) });
});

app.get('/api/auth/me', requireAuth, (req,res)=> res.json({ ok:true, user: auth.publicUser(req.user) }));

app.patch('/api/auth/profile', requireAuth, (req,res)=>{
  const { name, role } = req.body || {};
  if (role !== undefined && !auth.ROLES.includes(role)) return res.status(400).json({ok:false,error:'Please choose a valid role.'});
  if (name !== undefined && !String(name).trim()) return res.status(400).json({ok:false,error:'Please enter your name.'});
  const store = loadStore();
  const user = store.users[req.user.id];
  if (name !== undefined) user.name = String(name).trim();
  if (role !== undefined) user.role = role;
  saveStore(store);
  res.json({ ok:true, user: auth.publicUser(user) });
});

app.post('/api/auth/logout', requireAuth, (req,res)=>{
  const store = loadStore();
  const token = (req.headers.authorization || '').slice(7);
  delete store.sessions[token];
  saveStore(store);
  res.json({ ok:true });
});

app.get('/api/auth/google', (req,res)=>{
  const cfg = google.googleConfig();
  if (!cfg.configured) return res.redirect('/?google=not_configured');
  const state = crypto.randomBytes(24).toString('hex');
  const store = loadStore();
  store.oauthStates[state] = Date.now();
  saveStore(store);
  res.redirect(google.buildAuthUrl({ clientId: cfg.clientId, redirect: google.redirectUri(req), state }));
});

app.get('/api/auth/google/callback', async (req,res)=>{
  try {
    const cfg = google.googleConfig();
    if (!cfg.configured) return res.redirect('/?google=not_configured');
    const { code, state, error } = req.query;
    if (error || !code) return res.redirect('/?google=cancelled');
    const store = loadStore();
    const issuedAt = store.oauthStates[state];
    delete store.oauthStates[state];
    if (!issuedAt || Date.now() - issuedAt > 10 * 60 * 1000) return res.redirect('/?google=expired');
    const accessToken = await google.exchangeCode({ code, clientId: cfg.clientId, clientSecret: cfg.clientSecret, redirect: google.redirectUri(req) });
    const profile = await google.fetchProfile(accessToken);
    let user = Object.values(store.users).find(u => u.email === profile.email);
    let isNew = false;
    if (!user) {
      const id = 'usr_' + Date.now().toString(36) + Math.random().toString(36).slice(2,7);
      user = { id, name: profile.name, email: profile.email, role: 'general', googleSub: profile.sub, passwordHash: null, createdAt: new Date().toISOString() };
      store.users[id] = user;
      isNew = true;
    } else if (!user.googleSub) {
      user.googleSub = profile.sub;
    }
    const token = auth.newToken();
    store.sessions[token] = user.id;
    saveStore(store);
    res.redirect(`/?token=${token}${isNew ? '&new=1' : ''}`);
  } catch (e) {
    res.redirect('/?google=failed');
  }
});

app.get('/api/briefs', requireAuth, (req,res)=>{
  const store = loadStore();
  const mine = Object.values(store.briefs)
    .filter(b => b.ownerId === req.user.id)
    .sort((a,b)=> String(b.createdAt).localeCompare(String(a.createdAt)))
    .map(b => ({ id:b.id, status:b.status, createdAt:b.createdAt, approvedAt:b.approvedAt||null,
      summary:b.summary||null, preview:String(b.source||'').slice(0,90) }));
  res.json({ ok:true, briefs: mine });
});

app.post('/api/parse', requireAuth, upload.single('file'), async (req,res)=>{
  try {
    if (req.body && typeof req.body.text === 'string' && req.body.text.trim() && !req.file) {
      const text = req.body.text.replace(/\r\n/g,'\n');
      if (!text.trim()) return res.status(400).json({ok:false,error:'Please paste or upload a client request before analysing.'});
      return res.json({ok:true, text, meta:{type:'paste', pages:1, name:'pasted text'}});
    }
    if (!req.file) return res.status(400).json({ok:false,error:'Please paste text or upload a .txt, .pdf, or .docx file.'});
    const out = await parseBuffer(req.file.buffer, req.file.originalname || 'upload');
    return res.json({ok:true, text: out.text, meta: out.meta});
  } catch(e){
    return res.status(400).json({ok:false, error: e.message || 'Could not read the file.'});
  }
});

app.post('/api/analyze', requireAuth, async (req,res)=>{
  try {
    const { text, meta } = req.body || {};
    const result = analyze(text || '', { ...(meta || {}), role: req.user.role });
    // persist draft
    const store = loadStore();
    const id = 'br_' + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
    store.briefs[id] = { id, ownerId: req.user.id, status:'draft', createdAt:new Date().toISOString(), ...result, approvedSnapshot:null, prices:{} };
    saveStore(store);
    res.json({ ok:true, id, result: store.briefs[id] });
  } catch(e){
    res.status(400).json({ ok:false, error: e.message || 'Analysis failed.' });
  }
});

app.post('/api/brief/:id/profile', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const role = req.user.role;
  const domain = (req.body && req.body.domain) || 'general';
  const profileMod = require('./engine/profile');
  const base = profileMod.buildProfileQuestions({role,domain}, b.items||[], b.contradictions||[], b.vagueFlags||[]);
  // 3 layers in order, de-duped. General+General => universal only.
  const merged = profileMod.mergeProfileQuestions([], base.profileLayer||[]);
  const checklist = profileMod.buildChecklist(b.source||'', domain);
  // remove old profile-sourced domain-missing items then add relevant ones
  b.items = (b.items||[]).filter(it => !(it.source === 'profile' && it.status === 'Missing'));
  for (const c of checklist) {
    if (c.scope === 'domain' && !c.present) {
      if (!(b.items||[]).some(it => (it.label||'').toLowerCase() === c.label.toLowerCase())) {
        b.items.push({ id: 'it_'+Math.random().toString(36).slice(2,9), category:'content', label:c.label, value:'To Be Confirmed', status:'Missing', reason:`Not mentioned (important for ${domain} business).`, evidence:{quote:'',start:-1,end:-1,match:'none',verified:false,reason:'Missing value (no source quote to verify)'}, source:'profile' });
      }
    }
  }
  const giveUs = profileMod.buildGiveUs(b.source||'', domain);
  const benefits = (role === 'client_owner') ? profileMod.buildBenefits(b.items||[], b.source||'', role) : [];
  const intro = "Hi [Client Name],\n\nThank you for sharing the details. To make sure we understand everything clearly, could you please confirm these points:";
  const lines=(merged||[]).map((q,i)=>`${i+1}. ${q.text}`);
  const outro="Once you confirm these, we can move ahead with confidence.\n\nBest regards,\n[Your Name]";
  b.questions = merged;
  b.message = intro+"\n\n"+(lines.length?lines.join('\n'):'(No questions for now.)')+"\n\n"+outro;
  b.profile = { role, domain, checklist, giveUs, benefits };
  b.meta = { ...(b.meta||{}), role, domain };
  b.summary = { total:(b.items||[]).length, confirmed:(b.items||[]).filter(i=>i.status==='Confirmed').length, unclear:(b.items||[]).filter(i=>i.status==='Unclear').length, missing:(b.items||[]).filter(i=>i.status==='Missing').length, contradictions:(b.contradictions||[]).length, vague:(b.vagueFlags||[]).length };
  saveStore(store);
  res.json({ok:true, brief:b});
});

app.get('/api/brief/:id', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  res.json({ok:true, brief:b});
});

app.put('/api/brief/:id', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const { items, notes, project, clientName } = req.body || {};
  if (Array.isArray(items)) {
    // only allow safe edits: label/value/status/reason/price fields; preserve evidence
    const byId = Object.fromEntries(b.items.map(i=>[i.id,i]));
    b.items = items.map(it => {
      const old = byId[it.id] || {};
      return { ...old, ...it, evidence: old.evidence || it.evidence, id: old.id || it.id };
    });
  }
  if (notes !== undefined) b.notes = String(notes);
  if (project !== undefined) b.project = String(project);
  if (clientName !== undefined) b.clientName = String(clientName);
  b.updatedAt = new Date().toISOString();
  saveStore(store);
  res.json({ok:true, brief:b});
});

app.post('/api/brief/:id/approve', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  b.status = 'approved';
  b.approvedAt = new Date().toISOString();
  b.approvedSnapshot = snapshotFromBrief(b);
  // also embed snapshot for export portability
  b.snapshotJson = b.approvedSnapshot;
  saveStore(store);
  res.json({ok:true, brief:b, snapshot:b.approvedSnapshot});
});

app.post('/api/brief/:id/gate', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const prices = (req.body && req.body.prices) || b.prices || {};
  b.prices = prices;
  // attach prices to items for convenience
  b.items.forEach(it=>{ if (prices[it.id] !== undefined) it.price = prices[it.id]; });
  const gate = applyPricesAndGate(b.items, prices, b.contradictions || []);
  b.gate = gate;
  saveStore(store);
  res.json({ok:true, gate, brief:b});
});

app.post('/api/scope-check', requireAuth, async (req,res)=>{
  try {
    const { snapshot, text, meta } = req.body || {};
    let baseItems = [];
    if (snapshot && Array.isArray(snapshot.items)) baseItems = snapshot.items;
    else if (snapshot && snapshot.snapshot && Array.isArray(snapshot.snapshot.items)) baseItems = snapshot.snapshot.items;
    else return res.status(400).json({ok:false,error:'Please provide an approved Baseline Snapshot (JSON) to compare against.'});
    if (!text || !String(text).trim()) return res.status(400).json({ok:false,error:'Please paste the new client request to compare.'});
    // analyse new request
    const result = analyze(String(text), meta||{});
    const creep = detectScopeCreep(baseItems, result.items || [], String(text));
    res.json({ok:true, creep, newAnalysis: result});
  } catch(e){
    res.status(400).json({ok:false,error:e.message||'Scope check failed.'});
  }
});

app.post('/api/scope-check/:id', requireAuth, async (req,res)=>{
  try {
    const owned = ownedBrief(req,res); if (!owned) return;
    const { b } = owned;
    const snap = b.approvedSnapshot;
    if (!snap) return res.status(400).json({ok:false,error:'No approved Baseline Snapshot found for this brief. Approve the brief first.'});
    const { text } = req.body || {};
    if (!text || !String(text).trim()) return res.status(400).json({ok:false,error:'Please paste the new client request to compare.'});
    const result = analyze(String(text), {type:'paste', role:req.user.role});
    const creep = detectScopeCreep(snap.items || [], result.items || [], String(text));
    res.json({ok:true, creep, newAnalysis: result, snapshot: snap});
  } catch(e){ res.status(400).json({ok:false,error:e.message||'Scope check failed.'}); }
});

async function exportHandler(req,res){
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const format = (req.query.format || 'md').toLowerCase();
  // Plan rule A5: nothing exports as final before human approval.
  if (b.status !== 'approved' || !b.approvedSnapshot) {
    return res.status(403).json({ok:false,error:'Approve the brief before exporting. Nothing exports as final before human approval.'});
  }
  const snapshot = b.approvedSnapshot;
  try {
    if (format === 'md' || format === 'markdown') {
      res.setHeader('Content-Type','text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="briefready-${b.id}.md"`);
      return res.send(buildMarkdown(b, snapshot));
    }
    if (format === 'pdf') {
      const buf = await buildPdf(b, snapshot);
      res.setHeader('Content-Type','application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="briefready-${b.id}.pdf"`);
      return res.send(buf);
    }
    if (format === 'docx') {
      const buf = await buildDocx(b, snapshot);
      res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="briefready-${b.id}.docx"`);
      return res.send(buf);
    }
    if (format === 'json' || format === 'snapshot') {
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="briefready-${b.id}-snapshot.json"`);
      return res.send(JSON.stringify(snapshot, null, 2));
    }
  } catch(e) {
    return res.status(500).json({ok:false,error:'Export failed: ' + (e.message || e)});
  }
  return res.status(400).json({ok:false,error:'Unsupported format. Use md, pdf, docx, or json (snapshot).'});
}
app.get('/api/export/:id', requireAuth, exportHandler);
app.post('/api/export/:id', requireAuth, exportHandler);

function esc(s){ return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function buildMarkdown(b, snapshot){
  const lines = [];
  lines.push(`# BriefReady Brief`);
  lines.push(``);
  lines.push(`- Brief ID: ${b.id}`);
  lines.push(`- Status: ${b.status}`);
  lines.push(`- Created: ${b.createdAt || ''}`);
  lines.push(`- Approved: ${b.approvedAt || 'Not approved'}`);
  if (b.clientName) lines.push(`- Client: ${b.clientName}`);
  if (b.project) lines.push(`- Project: ${b.project}`);
  lines.push(``);
  lines.push(`## Original Request (source)`);
  lines.push('```');
  lines.push((b.source||'').slice(0,20000));
  lines.push('```');
  lines.push(``);
  lines.push(`## Confirmed`);
  for(const it of b.items.filter(i=>i.status==='Confirmed')) lines.push(`- [Confirmed] **${it.label}**: ${it.value}  \n  Evidence: "${(it.evidence?.quote||'').replace(/"/g,'\\"')}"`);
  if (!b.items.some(i=>i.status==='Confirmed')) lines.push('- (none)');
  lines.push(``);
  lines.push(`## Unclear (To Be Confirmed)`);
  for(const it of b.items.filter(i=>i.status==='Unclear')) lines.push(`- [Unclear] **${it.label}**: ${it.value}  \n  Why: ${it.reason||''}  \n  Evidence: "${(it.evidence?.quote||'').replace(/"/g,'\\"')}"`);
  if (!b.items.some(i=>i.status==='Unclear')) lines.push('- (none)');
  lines.push(``);
  lines.push(`## Missing (To Be Confirmed)`);
  for(const it of b.items.filter(i=>i.status==='Missing')) lines.push(`- [Missing] **${it.label}**: ${it.value}  \n  Why: ${it.reason||''}`);
  if (!b.items.some(i=>i.status==='Missing')) lines.push('- (none)');
  lines.push(``);
  lines.push(`## Contradictions (unresolved)`);
  for(const c of (b.contradictions||[])) lines.push(`- **${c.type}**: "${c.statementA?.quote||''}" VS "${c.statementB?.quote||''}" — ${c.reason||''}`);
  if (!(b.contradictions||[]).length) lines.push('- (none found)');
  lines.push(``);
  lines.push(`## Client Questions`);
  (b.questions||[]).forEach((q,i)=> lines.push(`${i+1}. ${q.text}`));
  lines.push(``);
  lines.push(`## Quote Readiness Gate`);
  if (b.gate) {
    lines.push(`- Status: ${b.gate.status}`);
    for(const f of (b.gate.failed||[])) lines.push(`- FAIL ${f.rule}: ${f.reason}`);
    for(const p of (b.gate.passed||[])) lines.push(`- PASS ${p.rule}: ${p.reason||''}`);
  } else lines.push('- Not evaluated.');
  lines.push(``);
  lines.push(`## Baseline Snapshot (JSON)`);
  lines.push('```json');
  lines.push(JSON.stringify(snapshot||{}, null, 2));
  lines.push('```');
  lines.push(``);
  lines.push(`---`);
  lines.push(`Generated by BriefReady (rule-based engine). Evidence verified by code. Human approval required before commitment.`);
  return lines.join('\n');
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=> console.log(`BriefReady running on http://localhost:${PORT}`));
