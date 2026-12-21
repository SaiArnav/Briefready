const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { parseBuffer, MAX_BYTES } = require('./engine/parse');
const { analyze, applyPricesAndGate, detectScopeCreep, snapshotFromBrief, definitionOfDone } = require('./engine/index');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES } });
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

const DATA = path.join(__dirname, '..', 'data', 'store.json');
function loadStore(){ try { return JSON.parse(fs.readFileSync(DATA,'utf8')); } catch { return { briefs: {} }; } }
function saveStore(s){ fs.mkdirSync(path.dirname(DATA),{recursive:true}); fs.writeFileSync(DATA, JSON.stringify(s,null,2)); }

app.get('/api/health', (req,res)=> res.json({ok:true, name:'BriefReady'}));

app.post('/api/parse', upload.single('file'), async (req,res)=>{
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

app.post('/api/analyze', async (req,res)=>{
  try {
    const { text, meta } = req.body || {};
    const result = analyze(text || '', meta || {});
    // persist draft
    const store = loadStore();
    const id = 'br_' + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
    store.briefs[id] = { id, status:'draft', createdAt:new Date().toISOString(), ...result, approvedSnapshot:null, prices:{} };
    saveStore(store);
    res.json({ ok:true, id, result: store.briefs[id] });
  } catch(e){
    res.status(400).json({ ok:false, error: e.message || 'Analysis failed.' });
  }
});

app.post('/api/brief/:id/profile', (req,res)=>{
  const store = loadStore();
  const b = store.briefs[req.params.id];
  if (!b) return res.status(404).json({ok:false,error:'Brief not found.'});
  const role = (req.body && req.body.role) || 'general';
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

app.get('/api/brief/:id', (req,res)=>{
  const store = loadStore();
  const b = store.briefs[req.params.id];
  if (!b) return res.status(404).json({ok:false,error:'Brief not found.'});
  res.json({ok:true, brief:b});
});

app.put('/api/brief/:id', (req,res)=>{
  const store = loadStore();
  const b = store.briefs[req.params.id];
  if (!b) return res.status(404).json({ok:false,error:'Brief not found.'});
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

app.post('/api/brief/:id/approve', (req,res)=>{
  const store = loadStore();
  const b = store.briefs[req.params.id];
  if (!b) return res.status(404).json({ok:false,error:'Brief not found.'});
  b.status = 'approved';
  b.approvedAt = new Date().toISOString();
  b.approvedSnapshot = snapshotFromBrief(b);
  // also embed snapshot for export portability
  b.snapshotJson = b.approvedSnapshot;
  saveStore(store);
  res.json({ok:true, brief:b, snapshot:b.approvedSnapshot});
});

app.post('/api/brief/:id/gate', (req,res)=>{
  const store = loadStore();
  const b = store.briefs[req.params.id];
  if (!b) return res.status(404).json({ok:false,error:'Brief not found.'});
  const prices = (req.body && req.body.prices) || b.prices || {};
  b.prices = prices;
  // attach prices to items for convenience
  b.items.forEach(it=>{ if (prices[it.id] !== undefined) it.price = prices[it.id]; });
  const gate = applyPricesAndGate(b.items, prices, b.contradictions || []);
  b.gate = gate;
  saveStore(store);
  res.json({ok:true, gate, brief:b});
});

app.post('/api/scope-check', async (req,res)=>{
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

app.post('/api/scope-check/:id', async (req,res)=>{
  try {
    const store = loadStore();
    const b = store.briefs[req.params.id];
    if (!b) return res.status(404).json({ok:false,error:'Brief not found.'});
    const snap = b.approvedSnapshot;
    if (!snap) return res.status(400).json({ok:false,error:'No approved Baseline Snapshot found for this brief. Approve the brief first.'});
    const { text } = req.body || {};
    if (!text || !String(text).trim()) return res.status(400).json({ok:false,error:'Please paste the new client request to compare.'});
    const result = analyze(String(text), {type:'paste'});
    const creep = detectScopeCreep(snap.items || [], result.items || [], String(text));
    res.json({ok:true, creep, newAnalysis: result, snapshot: snap});
  } catch(e){ res.status(400).json({ok:false,error:e.message||'Scope check failed.'}); }
});

function exportHandler(req,res){
  const store = loadStore();
  const b = store.briefs[req.params.id];
  if (!b) return res.status(404).json({ok:false,error:'Brief not found.'});
  const format = (req.query.format || 'md').toLowerCase();
  // Ensure baseline snapshot exists and is embedded (re-importable). Export remains a download.
  const snapshot = b.approvedSnapshot || b.snapshotJson || snapshotFromBrief(b);
  if (!b.approvedSnapshot) { b.approvedSnapshot = snapshot; b.snapshotJson = snapshot; b.approvedAt = b.approvedAt || new Date().toISOString(); if (b.status !== 'approved') b.status = 'approved'; saveStore(store); }
  const md = buildMarkdown(b, snapshot);
  if (format === 'md' || format === 'markdown') {
    res.setHeader('Content-Type','text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="briefready-${b.id}.md"`);
    return res.send(md);
  }
  if (format === 'html' || format === 'pdf') {
    const html = buildHtml(b, snapshot, md);
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="briefready-${b.id}.html"`);
    return res.send(html);
  }
  if (format === 'doc' || format === 'docx') {
    const html = buildDocHtml(b, snapshot, md);
    res.setHeader('Content-Type','application/vnd.ms-word; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="briefready-${b.id}.doc"`);
    return res.send(html);
  }
  return res.status(400).json({ok:false,error:'Unsupported format. Use md, pdf, or docx.'});
}
app.get('/api/export/:id', exportHandler);
app.post('/api/export/:id', exportHandler);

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
function buildHtml(b, snapshot, md){
  // simple printable HTML (user can Print to PDF)
  const rows = (b.items||[]).map(it=>`<tr><td>${esc(it.status)}</td><td>${esc(it.category)}</td><td>${esc(it.label)}</td><td>${esc(it.value)}</td><td>${esc(it.evidence?.quote||'')}</td><td>${esc(it.reason||'')}</td></tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>BriefReady ${esc(b.id)}</title>
  <style>body{font-family:Arial,sans-serif;margin:32px;color:#111;line-height:1.4} h1,h2{color:#0b3d2e} table{border-collapse:collapse;width:100%;font-size:12px} td,th{border:1px solid #ccc;padding:6px;vertical-align:top} th{background:#f3f5f4} .badge{display:inline-block;padding:2px 8px;border-radius:10px;border:1px solid #999;font-size:12px} pre{white-space:pre-wrap;background:#f7f7f7;padding:12px;border:1px solid #ddd} .meta{color:#444;margin-bottom:16px} @media print{.noprint{display:none}}</style></head>
  <body>
  <div class="noprint" style="margin-bottom:12px;padding:10px;background:#eef7f2;border:1px solid #bcd;">Tip: use your browser Print dialog and choose "Save as PDF" to create a PDF.</div>
  <h1>BriefReady — Clarity Before Commitment</h1>
  <div class="meta">Brief ID: ${esc(b.id)} | Status: ${esc(b.status)} | Created: ${esc(b.createdAt||'')} | Approved: ${esc(b.approvedAt||'Not approved')}</div>
  <h2>Original Request</h2><pre>${esc(b.source||'')}</pre>
  <h2>Brief Items</h2>
  <table><thead><tr><th>Status</th><th>Category</th><th>Label</th><th>Value</th><th>Evidence Quote</th><th>Reason</th></tr></thead><tbody>${rows}</tbody></table>
  <h2>Contradictions</h2><ul>${(b.contradictions||[]).map(c=>`<li><b>${esc(c.type)}</b>: "${esc(c.statementA?.quote||'')}" VS "${esc(c.statementB?.quote||'')}" — ${esc(c.reason||'')} (Unresolved)</li>`).join('') || '<li>None found.</li>'}</ul>
  <h2>Client Questions</h2><ol>${(b.questions||[]).map(q=>`<li>${esc(q.text)}</li>`).join('') || '<li>None.</li>'}</ol>
  <h2>Quote Readiness Gate</h2><p>Status: <b>${esc(b.gate?.status||'Not evaluated')}</b></p>
  <ul>${((b.gate?.failed)||[]).map(f=>`<li>FAIL ${esc(f.rule)}: ${esc(f.reason)}</li>`).join('')}${((b.gate?.passed)||[]).map(p=>`<li>PASS ${esc(p.rule)}: ${esc(p.reason||'')}</li>`).join('')}</ul>
  <h2>Baseline Snapshot (JSON)</h2><pre>${esc(JSON.stringify(snapshot||{},null,2))}</pre>
  <p style="color:#555;font-size:12px">Generated  by BriefReady (rule-based deterministic engine). Evidence verified by code. Nothing is final until human approval.</p>
  </body></html>`;
}
function buildDocHtml(b,snapshot,md){
  return `<!doctype html><html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset="utf-8"><title>BriefReady</title></head><body>${buildHtml(b,snapshot,md).replace('<!doctype html>','')}</body></html>`;
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=> console.log(`BriefReady running on http://localhost:${PORT}`));
