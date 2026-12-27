const fs = require('fs');
const { uid, norm } = require('./util');
const { verifyItem } = require('./evidence');
const { extractAndClassify } = require('./extract');
const { detectContradictions } = require('./contradictions');
const { buildQuestions } = require('./questions');
const { detectVagueReferences, mergeReferenceQuestions, downgradeVagueReferenceItems } = require('./silence');

function safeRequire(p){ try { return require(p); } catch(e){ return null; } }
const gateMod = safeRequire('./gate');
const scopeMod = safeRequire('./scope');
const doneMod = safeRequire('./done');
const profileMod = safeRequire('./profile');

const quoteGateFn = (gateMod && gateMod.quoteGate) || function(items,{prices={},contradictions=[]}={}){ 
  const num = s => /(\d[\d,]*(?:\.\d+)?)/.test(String(s||''));
  const budget = items.find(i=>i.category==='budget');
  const deadline = items.find(i=>i.category==='date' || i.category==='deadline');
  const hasDeadlineContra = (contradictions||[]).some(c=>/deadline|date|timeline/i.test(c.type||''));
  const failed=[], passed=[];
  if (budget && budget.status==='Confirmed' && num(budget.value)) passed.push({rule:'R1',reason:'Budget is confirmed with a numeric value.'}); else failed.push({rule:'R1',reason:'Budget is not confirmed with a numeric value.'});
  if (deadline && deadline.status==='Confirmed' && !hasDeadlineContra) passed.push({rule:'R2',reason:'Deadline is confirmed with no open contradiction.'}); else failed.push({rule:'R2',reason: hasDeadlineContra?'Deadline has an open contradiction.':'Deadline is not confirmed.'});
  const deliverables = items.filter(i=> (i.category==='deliverable' || i.category==='feature' || i.category==='pages') && i.status==='Confirmed');
  const missingPrice = deliverables.filter(d=> !(prices[d.id] !== undefined && prices[d.id] !== '' && !isNaN(Number(prices[d.id]))));
  if (deliverables.length===0) failed.push({rule:'R3',reason:'No confirmed deliverables to price.'});
  else if (missingPrice.length===0) passed.push({rule:'R3',reason:'Every confirmed deliverable has a user-entered price.'});
  else failed.push({rule:'R3',reason:'Missing prices for: '+missingPrice.map(d=>d.label).join(', ')});
  return {status: failed.length? 'Blocked':'Ready', failed, passed, checks:[...passed,...failed]};
};
const scopeFn = (scopeMod && scopeMod.detectScopeCreep) || function(){ return {additions:[], summary:'Scope module not loaded'}; };
const snapshotFn = (scopeMod && scopeMod.snapshotFromBrief) || function(brief){ return {version:1, createdAt:new Date().toISOString(), project: brief.project||'', items:(brief.items||[]).map(i=>({id:i.id,category:i.category,label:i.label,value:i.value,status:i.status}))}; };
const doneFn = (doneMod && doneMod.definitionOfDone) || function(){ return []; };

function analyze(sourceText, meta={}){
  const source = norm(sourceText || '');
  const profile = { role: (meta && meta.role) || 'general', domain: (meta && meta.domain) || 'general' };
  if (!source.trim()) { const err = new Error('Please paste or upload a client request before analysing.'); err.code='EMPTY_INPUT'; throw err; }
  let extraction;
  try { extraction = extractAndClassify(source); }
  catch (e) {
    return { ok:false, error:'We could not analyse this request reliably. Please try again.', meta, source, items:[], vagueFlags:[], contradictions:[], questions:[], message:'', gate:null, doneCriteria:[] };
  }
  let items = (extraction.items || []).map(it => ({
    id: it.id || uid('it'),
    category: it.category || 'other',
    label: it.label || 'Item',
    value: (it.value == null || String(it.value).trim() === '') ? 'To Be Confirmed' : String(it.value),
    status: ['Confirmed','Unclear','Missing'].includes(it.status) ? it.status : 'Unclear',
    reason: it.reason || '',
    evidence: it.evidence || { quote: it.value || '', start:-1, end:-1, match:'pending', verified:false },
    source: it.source || 'rule'
  }));
  let vagueFlags = (extraction.vagueFlags || []).filter(v => v && v.word && !String(v.word).toLowerCase().startsWith('negated:'));

  // A4 evidence verification
  items = items.map(it => {
    if (it.status === 'Missing') {
      it.value = 'To Be Confirmed';
      it.evidence = { quote:'', start:-1, end:-1, match:'none', verified:false, reason:'Missing value (no source quote to verify)' };
      return it;
    }
    const before = it.status;
    verifyItem(source, it);
    if (before === 'Confirmed' && !it.evidence.verified) {
      it.status = 'Unclear';
      it.reason = (it.reason?it.reason+'; ':'') + 'Downgraded: no verified evidence.';
    }
    if (it.status === 'Confirmed' && !it.evidence.verified) {
      it.status = 'Unclear';
      it.reason = (it.reason?it.reason+'; ':'') + 'Cannot confirm without verified quote.';
    }
    if (it.status !== 'Confirmed' && (!it.value || !String(it.value).trim())) it.value = 'To Be Confirmed';
    return it;
  });

  const referenceFlags = detectVagueReferences(source);
  downgradeVagueReferenceItems(items, source);

  // B1 contradictions
  let contradictions = []; let itemUpdates = {};
  try {
    const cres = detectContradictions(items, source) || {contradictions:[], itemUpdates:{}};
    contradictions = Array.isArray(cres) ? cres : (cres.contradictions || []);
    itemUpdates = (cres && cres.itemUpdates) || {};
  } catch(e) { contradictions = []; }
  for (const it of items){
    const u = itemUpdates[it.id];
    if (u){
      if (u.status) it.status = u.status;
      if (u.reasonAppend) it.reason = (it.reason?it.reason+'; ':'') + u.reasonAppend;
      if (u.value) it.value = u.value;
    }
  }
  const contradictedIds = new Set();
  for (const c of contradictions){ (c.itemIds||c.items||[]).forEach(id=>contradictedIds.add(id)); }
  for (const it of items){
    if (contradictedIds.has(it.id) && it.status === 'Confirmed') {
      it.status = 'Unclear'; it.reason = (it.reason?it.reason+'; ':'') + 'Conflicting statements found; human resolution required.';
    }
  }
  for(const it of items){ if (!['Confirmed','Unclear','Missing'].includes(it.status)) it.status='Unclear'; if(it.status!=='Confirmed' && (!it.value||it.value==='')) it.value='To Be Confirmed'; }

  // A6
  let qres = {questions:[], message:''};
  try { qres = buildQuestions(items, contradictions, vagueFlags) || qres; } catch(e){ qres={questions:[], message:''}; }

  // Profile layer: role/domain questions + checklist + benefits (no facts invented)
  let profileOut = { role: profile.role, domain: profile.domain, checklist: [], giveUs: [], benefits: [], questions: qres.questions||[] };
  try {
    if (profileMod) {
      const base = profileMod.buildProfileQuestions(profile, items, contradictions, vagueFlags);
      // 3 layers in order, de-duped. General+General => universal only.
      const merged = profileMod.mergeProfileQuestions(qres.questions||[], base.profileLayer||[]);
      const checklist = profileMod.buildChecklist(source, profile.domain);
      // Make domain checklist items appear as Missing only for selected domain when absent
      for (const c of checklist) {
        if (c.scope === 'domain' && !c.present) {
          const label = c.label;
          if (!items.some(it => (it.label||'').toLowerCase() === label.toLowerCase())) {
            items.push({ id: uid('it'), category:'content', label, value:'To Be Confirmed', status:'Missing', reason:`Not mentioned (important for ${profile.domain} business).`, evidence:{quote:'',start:-1,end:-1,match:'none',verified:false,reason:'Missing value (no source quote to verify)'}, source:'profile' });
          }
        }
      }
      // remove profile-sourced missing items not relevant to current domain
      const keepMissing = new Set(checklist.filter(c=>c.scope==='domain' && !c.present).map(c=>c.label.toLowerCase()));
      for (let i=items.length-1;i>=0;i--){ const it=items[i]; if(it.source==='profile' && it.status==='Missing' && !keepMissing.has((it.label||'').toLowerCase())) items.splice(i,1); }
      const giveUs = profileMod.buildGiveUs(source, profile.domain, items);
      const benefits = (profile.role === 'client_owner') ? profileMod.buildBenefits(items, source, profile.role) : [];
      const message = buildProfileMessage(merged);
      qres.questions = merged;
      qres.message = message;
      profileOut = { role: profile.role, domain: profile.domain, checklist, giveUs, benefits };
    } else {
      profileOut.checklist = [];
      profileOut.giveUs = [];
      profileOut.benefits = (profile.role === 'client_owner') ? [] : [];
    }
  } catch(e) { /* keep base questions */ }

  const nowIso = new Date().toISOString();
  mergeReferenceQuestions(qres, referenceFlags, nowIso);
  qres.message = buildProfileMessage(qres.questions || []);

  // B3
  let gate = null;
  try { gate = quoteGateFn(items, { prices:{}, contradictions }); } catch(e){ gate = {status:'Blocked', failed:[{rule:'error',reason:String(e.message||e)}], passed:[], checks:[]}; }

  // S1
  let doneCriteria = [];
  try { doneCriteria = doneFn(items) || []; } catch(e){ doneCriteria=[]; }

  const summary = { total: items.length, confirmed: items.filter(i=>i.status==='Confirmed').length, unclear: items.filter(i=>i.status==='Unclear').length, missing: items.filter(i=>i.status==='Missing').length, contradictions: contradictions.length, vague: vagueFlags.length };
  return { ok:true, meta:{...meta, role: profile.role, domain: profile.domain, analyzedAt:nowIso, engine:'Rule-based deterministic engine (no external AI API). Evidence verified by code.'}, source, items, vagueFlags, referenceFlags, contradictions, questions:qres.questions||[], message:qres.message||'', gate, doneCriteria, summary, profile: profileOut };
}

function buildProfileMessage(questions){
  const intro = "Hi [Client Name],\n\nThank you for sharing the details. To make sure we understand everything clearly, could you please confirm these points:";
  const lines = (questions||[]).map((q,i)=>`${i+1}. ${q.text}`);
  const outro = "Once you confirm these, we can move ahead with confidence.\n\nBest regards,\n[Your Name]";
  if (!lines.length) return intro + "\n\n(No questions for now.)\n\n" + outro;
  return intro + "\n\n" + lines.join('\n') + "\n\n" + outro;
}

function applyPricesAndGate(items, prices={}, contradictions=[]){ return quoteGateFn(items, { prices, contradictions }); }
module.exports = { analyze, applyPricesAndGate, detectScopeCreep: scopeFn, snapshotFromBrief: snapshotFn, definitionOfDone: doneFn };
