const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { parseBuffer, MAX_BYTES } = require('./engine/parse');
const { analyze, applyPricesAndGate, detectScopeCreep, snapshotFromBrief, definitionOfDone } = require('./engine/index');
const { buildPdf, buildDocx } = require('./engine/export');
const auth = require('./engine/auth');
const { uid } = require('./engine/util');
const { emptyDependencyMap, validateDependencyMap, simulateDeadline, deadlineItemOf, snapshotDigest } = require('./engine/dependencies');
const { detectVagueReferences, mergeReferenceQuestions, stampQuestions, evaluateQuestionSilence, THRESHOLD_DAYS } = require('./engine/silence');
const crypto = require('crypto');

const app = express();
app.disable('x-powered-by');
app.use((req,res,next)=>{
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'");
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  next();
});
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES } });
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

const DATA = process.env.VERCEL ? '/tmp/briefready-store.json' : path.join(__dirname, '..', 'data', 'store.json');
function loadStore(){
  let s;
  try { s = JSON.parse(fs.readFileSync(DATA,'utf8')); }
  catch(e) {
    if (fs.existsSync(DATA)) {
      const backup = DATA + '.corrupt-' + Date.now();
      try { fs.copyFileSync(DATA, backup); } catch(_){}
      console.error('WARNING: data/store.json could not be parsed; backed up to', backup, 'and starting with an empty store.', e.message);
    }
    s = {};
  }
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
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // sessions expire after 7 days
const DEMO_EMAIL = 'demo@briefready.app';
function createSession(store, user){
  const token = auth.newToken();
  const now = Date.now();
  const session = { userId: user.id, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + SESSION_TTL_MS).toISOString() };
  // Demo isolation: every demo login gets its own sandbox; briefs created in
  // that session are invisible to other demo sessions (judges/strangers).
  if (user.email === DEMO_EMAIL) session.sandboxId = 'demo_' + crypto.randomBytes(9).toString('hex');
  store.sessions[token] = session;
  return token;
}
function currentSession(req){
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const store = loadStore();
  if (!Object.prototype.hasOwnProperty.call(store.sessions, token)) return null;
  const session = store.sessions[token];
  // Legacy sessions (plain userId string, no expiry) are treated as expired.
  if (!session || typeof session !== 'object' || !session.expiresAt || Date.now() > Date.parse(session.expiresAt)) {
    delete store.sessions[token];
    saveStore(store);
    return { expired: true };
  }
  const user = Object.prototype.hasOwnProperty.call(store.users, session.userId) ? store.users[session.userId] : null;
  return user ? { user, session } : null;
}
function requireAuth(req,res,next){
  const found = currentSession(req);
  if (!found) return res.status(401).json({ok:false,error:'Please log in to continue.'});
  if (found.expired) return res.status(401).json({ok:false,error:'Your session has expired. Please log in again.'});
  req.user = found.user;
  req.session = found.session;
  next();
}
function briefVisibleTo(req, b){
  if (!b.ownerId || b.ownerId !== req.user.id) return false;
  if (req.user.email === DEMO_EMAIL) {
    // Demo briefs are scoped to the login session that created them.
    return !!req.session.sandboxId && b.sandboxId === req.session.sandboxId;
  }
  return true;
}
function ownedBrief(req,res){
  const store = loadStore();
  const id = String(req.params.id || '');
  // ID allowlist + own-property check: blocks __proto__/constructor prototype pollution
  if (!/^br_[a-z0-9]+$/i.test(id) || !Object.prototype.hasOwnProperty.call(store.briefs, id)) {
    res.status(404).json({ok:false,error:'Brief not found.'}); return null;
  }
  const b = store.briefs[id];
  if (!briefVisibleTo(req, b)) { res.status(404).json({ok:false,error:'Brief not found.'}); return null; }
  return { store, b };
}
function saveStore(s){
  fs.mkdirSync(path.dirname(DATA),{recursive:true});
  const tmp = DATA + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s,null,2));
  fs.renameSync(tmp, DATA); // atomic replace
}
function itemsFingerprint(items){
  return JSON.stringify((items||[]).map(i=>[i.id,i.label,i.value,i.status,i.reason||'']));
}
function relockIfApproved(b, beforeJson){
  if (b.status === 'approved' && itemsFingerprint(b.items||[]) !== beforeJson) {
    b.status = 'draft';
    b.approvedSnapshot = null;
    b.snapshotJson = null;
    b.approvedAt = null;
    return true;
  }
  return false;
}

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
  const id = 'usr_' + crypto.randomBytes(9).toString('hex');
  const user = { id, name: String(name).trim().slice(0,100), email: normEmail, role, passwordHash: auth.hashPassword(String(password)), createdAt: new Date().toISOString() };
  store.users[id] = user;
  const token = createSession(store, user);
  saveStore(store);
  res.json({ ok:true, token, user: auth.publicUser(user) });
});

const loginAttempts = new Map();
app.post('/api/auth/login', (req,res)=>{
  const key = (req.ip || '') + '|' + String((req.body||{}).email||'').trim().toLowerCase();
  const now = Date.now();
  const rec = loginAttempts.get(key) || { count:0, first:now };
  if (now - rec.first > 10*60*1000) { rec.count = 0; rec.first = now; }
  rec.count++; loginAttempts.set(key, rec);
  if (rec.count > 30) return res.status(429).json({ok:false,error:'Too many login attempts. Please wait a few minutes and try again.'});
  const { email, password } = req.body || {};
  const store = loadStore();
  const user = Object.values(store.users).find(u => u.email === String(email||'').trim().toLowerCase());
  const pw = String(password||'').slice(0,200);
  if (!user || !user.passwordHash) { auth.verifyPassword(pw, auth.DUMMY_HASH); return res.status(401).json({ok:false,error:'Email or password is incorrect.'}); }
  if (!auth.verifyPassword(pw, user.passwordHash)) {
    return res.status(401).json({ok:false,error:'Email or password is incorrect.'});
  }
  const token = createSession(store, user);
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
  if (name !== undefined) user.name = String(name).trim().slice(0,100);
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

// Google OAuth is disabled (removed in quick-win pass): the dormant routes had
// known issues (email_verified, state binding, token in URL) and no UI button.
// Email/password login is the supported path.
app.get('/api/auth/google', (req,res)=> res.status(410).json({ok:false,error:'Google sign-in is disabled. Please log in with email and password.'}));
app.get('/api/auth/google/callback', (req,res)=> res.status(410).json({ok:false,error:'Google sign-in is disabled. Please log in with email and password.'}));

app.get('/api/briefs', requireAuth, (req,res)=>{
  const store = loadStore();
  const mine = Object.values(store.briefs)
    .filter(b => briefVisibleTo(req, b))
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
    if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ok:false,error:'Please paste or upload a client request before analysing.'});
    if (text.length > 50000) return res.status(400).json({ok:false,error:'Request is too long (max 50,000 characters). Please paste the relevant part.'});
    const safeMeta = (meta && typeof meta === 'object' && !Array.isArray(meta)) ? meta : {};
    const result = analyze(text, { domain: typeof safeMeta.domain==='string' ? safeMeta.domain.slice(0,50) : 'general', role: req.user.role });
    // persist draft
    const store = loadStore();
    const id = 'br_' + crypto.randomBytes(9).toString('hex');
    const createdAt = new Date().toISOString();
    const b = { id, ownerId: req.user.id, sandboxId: req.session.sandboxId || null, status:'draft', createdAt, ...result, approvedSnapshot:null, prices:{} };
    stampQuestions(b, createdAt, { markAllNew: true });
    store.briefs[id] = b;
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
  const beforeItemsJson = itemsFingerprint(b.items||[]);
  const defectQuestions = (b.questions||[]).filter(q=>['missing','unclear','contradiction','vague','clarification','vague_reference'].includes(q.sourceType));
  const merged = profileMod.mergeProfileQuestions(defectQuestions, base.profileLayer||[]);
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
  const outro="Once you confirm these, we can move ahead with confidence.\n\nBest regards,\n[Your Name]";
  b.questions = merged;
  const nowIso = new Date().toISOString();
  stampQuestions(b, b.createdAt);
  for (const q of (b.questions||[])) if (!q.createdAt && !q.sentAt && !q.askedAt) { q.createdAt = nowIso; q.timestampSource = 'created_now'; }
  mergeReferenceQuestions(b, detectVagueReferences(b.source||''), nowIso);
  b.message = intro+"\n\n"+(b.questions.map((q,i)=>`${i+1}. ${q.text}`).join('\n') || '(No questions for now.)')+"\n\n"+outro;
  b.profile = { role, domain, checklist, giveUs, benefits };
  b.meta = { ...(b.meta||{}), role, domain };
  relockIfApproved(b, beforeItemsJson);
  b.summary = { total:(b.items||[]).length, confirmed:(b.items||[]).filter(i=>i.status==='Confirmed').length, unclear:(b.items||[]).filter(i=>i.status==='Unclear').length, missing:(b.items||[]).filter(i=>i.status==='Missing').length, contradictions:(b.contradictions||[]).length, vague:(b.vagueFlags||[]).length };
  saveStore(store);
  res.json({ok:true, brief:b});
});

app.get('/api/brief/:id', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  res.json({ok:true, brief:b, silenceReport:evaluateQuestionSilence(b)});
});

app.get('/api/brief/:id/silence', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { b } = owned;
  res.json({ok:true, silenceReport:evaluateQuestionSilence(b)});
});

app.post('/api/brief/:id/silence/refresh', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const nowIso = new Date().toISOString();
  stampQuestions(b, b.createdAt);
  const flags = detectVagueReferences(b.source || '');
  b.referenceFlags = flags;
  const added = mergeReferenceQuestions(b, flags, nowIso);
  b.summary = { total:(b.items||[]).length, confirmed:(b.items||[]).filter(i=>i.status==='Confirmed').length, unclear:(b.items||[]).filter(i=>i.status==='Unclear').length, missing:(b.items||[]).filter(i=>i.status==='Missing').length, contradictions:(b.contradictions||[]).length, vague:(b.vagueFlags||[]).length };
  b.updatedAt = nowIso;
  saveStore(store);
  res.json({ok:true, addedQuestions:added, referenceFlags:flags, brief:b, silenceReport:evaluateQuestionSilence(b)});
});

app.put('/api/brief/:id', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const { items, notes, project, clientName } = req.body || {};
  const beforeItemsJson = itemsFingerprint(b.items||[]);
  if (Array.isArray(items)) {
    // Only existing items may be edited; fabricated items are dropped.
    // Whitelisted fields only; evidence is server-owned and preserved.
    const byId = Object.fromEntries((b.items||[]).map(i=>[i.id,i]));
    const next = [];
    for (const it of items) {
      const old = byId[it && it.id];
      if (!old) continue;
      const merged = { ...old };
      if (typeof it.label === 'string' && it.label.trim()) merged.label = it.label.slice(0,200);
      if (typeof it.value === 'string' && it.value.trim()) merged.value = it.value.slice(0,500);
      if (typeof it.reason === 'string') merged.reason = it.reason.slice(0,1000);
      if (['Confirmed','Unclear','Missing'].includes(it.status)) {
        if (it.status === 'Confirmed' && !(old.evidence && old.evidence.verified)) {
          merged.status = 'Unclear';
          merged.reason = (merged.reason?merged.reason+'; ':'') + 'Cannot confirm without verified evidence.';
        } else merged.status = it.status;
      }
      if (it.price !== undefined) merged.price = it.price;
      next.push(merged);
    }
    // Items omitted by the client are kept (no silent deletion via PUT)
    for (const old of (b.items||[])) if (!next.some(n=>n.id===old.id)) next.push(old);
    b.items = next;
  }
  if (notes !== undefined) b.notes = String(notes);
  if (project !== undefined) b.project = String(project);
  if (clientName !== undefined) b.clientName = String(clientName);
  // Editing an approved brief re-locks export until re-approved (A5)
  relockIfApproved(b, beforeItemsJson);
  b.updatedAt = new Date().toISOString();
  saveStore(store);
  res.json({ok:true, brief:b});
});

app.post('/api/brief/:id/reply', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const text = String((req.body && req.body.text) || '');
  if (!text.trim()) return res.status(400).json({ok:false,error:'Please paste the client reply before parsing.'});
  if (text.length > 20000) return res.status(400).json({ok:false,error:'Reply is too long. Please paste up to 20000 characters.'});
  try {
    const { parseReply } = require('./engine/reply');
    const out = parseReply(b, text);
    if (!out.duplicate) {
      b.replies = Array.isArray(b.replies) ? b.replies : [];
      b.proposals = Array.isArray(b.proposals) ? b.proposals : [];
      b.replyClarifications = Array.isArray(b.replyClarifications) ? b.replyClarifications : [];
      b.replies.push(out.reply);
      b.proposals.push(...out.proposals);
      b.replyClarifications.push(...out.clarifications);
      const qNorm = s => String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
      b.questions = Array.isArray(b.questions) ? b.questions : [];
      for (const c of out.clarifications) {
        if (!c.message) continue;
        if ((b.questions||[]).some(q => qNorm(q.text) === qNorm(c.message))) continue;
        b.questions.push({ id: uid('q'), priority: 1, priorityLabel:'clarification', text:c.message, because:c.reason||'', reason:c.reason||'', sourceIds:[], sourceItemId:c.existingItemId||null, sourceType:'clarification', replyId:out.reply.replyId, createdAt:out.reply.receivedAt, timestampSource:'reply_receivedAt', status:'open' });
      }
      b.questions = b.questions.map((q,i)=>({...q, index:i+1}));
      stampQuestions(b, b.createdAt);
      saveStore(store);
    }
    res.json({ ok:true, duplicate:out.duplicate, reply:out.reply, proposals:out.proposals, clarifications:out.clarifications, extraSegments:out.extraSegments, brief:b });
  } catch(e){ res.status(400).json({ok:false,error:e.message||'Could not parse the reply.'}); }
});

app.post('/api/brief/:id/reply/:pid/decision', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const { decision, expectedStatus } = req.body || {};
  const beforeItemsJson = itemsFingerprint(b.items||[]);
  const previousSnapshot = b.approvedSnapshot;
  const previousApprovedAt = b.approvedAt;
  try {
    const { decideProposal } = require('./engine/reply');
    const out = decideProposal(b, String(req.params.pid||''), decision, expectedStatus);
    if (decision === 'approve' && relockIfApproved(b, beforeItemsJson)) {
      if (previousSnapshot) {
        b.baselineHistory = Array.isArray(b.baselineHistory) ? b.baselineHistory : [];
        b.baselineHistory.push({ snapshot:previousSnapshot, approvedAt:previousApprovedAt, supersededAt:new Date().toISOString(), reason:'Approved client reply change' });
      }
    }
    b.summary = { total:(b.items||[]).length, confirmed:(b.items||[]).filter(i=>i.status==='Confirmed').length, unclear:(b.items||[]).filter(i=>i.status==='Unclear').length, missing:(b.items||[]).filter(i=>i.status==='Missing').length, contradictions:(b.contradictions||[]).length, vague:(b.vagueFlags||[]).length };
    b.updatedAt = new Date().toISOString();
    saveStore(store);
    res.json({ok:true, proposal:out.proposal, changedItem:out.changedItem, brief:b});
  } catch(e){ res.status(e.status||400).json({ok:false, code:e.code||undefined, error:e.message||'Could not apply decision.'}); }
});

app.get('/api/brief/:id/dependencies', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { b } = owned;
  res.json({
    ok:true,
    dependencyMap: b.dependencyMap || emptyDependencyMap(),
    baselineDeadline: deadlineItemOf(b),
    approved: b.status === 'approved',
    snapshotDigest: snapshotDigest(b),
    itemsFingerprint: itemsFingerprint(b.items || [])
  });
});

app.put('/api/brief/:id/dependencies', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  const input = (req.body && req.body.dependencyMap) ? req.body.dependencyMap : req.body;
  const map = validateDependencyMap(input, b);
  b.dependencyMap = map;
  b.updatedAt = new Date().toISOString();
  saveStore(store);
  res.json({ ok:true, dependencyMap: map, snapshotDigest: snapshotDigest(b), itemsFingerprint: itemsFingerprint(b.items || []) });
});

app.post('/api/brief/:id/what-if', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { b } = owned;
  const body = req.body || {};
  const map = body.dependencyMap ? body.dependencyMap : (b.dependencyMap || emptyDependencyMap());
  try {
    const simulation = simulateDeadline(b, map, body.proposedDeadline);
    res.json({ ok:true, simulation, dependencyMap: validateDependencyMap(map, b) });
  } catch(e){ res.status(400).json({ok:false,error:e.message||'Could not run simulation.'}); }
});

app.post('/api/brief/:id/approve', requireAuth, (req,res)=>{
  const owned = ownedBrief(req,res); if (!owned) return;
  const { store, b } = owned;
  // Approval floor: a brief with nothing actually confirmed must not be
  // approved/exported as a baseline. Require at least one Confirmed
  // deliverable, or at least two Confirmed (non-excluded) items.
  const confirmed = (b.items||[]).filter(i => i.status === 'Confirmed' && i.category !== 'existing_asset' && !/^Excluded:/i.test(String(i.value||'')));
  const hasDeliverable = confirmed.some(i => i.category === 'deliverable');
  if (!hasDeliverable && confirmed.length < 2) {
    return res.status(422).json({ok:false, code:'APPROVAL_FLOOR', error:'This brief has nothing confirmed yet, so it cannot be approved as a baseline. Confirm at least the deliverable (what is being built) from the client request first, then approve.'});
  }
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
  b.items.forEach(it=>{ if (prices[it.id] !== undefined) it.price = prices[it.id]; else delete it.price; });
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
  lines.push('````');
  lines.push((b.source||'').slice(0,20000).replace(/```/g,'` ` `'));
  lines.push('````');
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

app.use('/api', (req,res)=> res.status(404).json({ok:false,error:'Not found.'}));
app.use((err, req, res, next)=>{
  if (err && (err.code === 'LIMIT_FILE_SIZE')) return res.status(400).json({ok:false,error:'File too large. Maximum upload size is 10 MB.'});
  if (err && err.type === 'entity.too.large') return res.status(413).json({ok:false,error:'Request too large. Please paste a shorter request or upload a file up to 10 MB.'});
  if (err && err.name === 'MulterError') return res.status(400).json({ok:false,error:'Upload failed: ' + err.message});
  if (err) return res.status(400).json({ok:false,error:'Request could not be processed.'});
  next();
});
const PORT = process.env.PORT || 3000;
if (require.main === module) app.listen(PORT, ()=> console.log(`BriefReady running on http://localhost:${PORT}`));
module.exports = app;
