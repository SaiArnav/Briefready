const assert = require('assert');
const { analyze, detectScopeCreep, snapshotFromBrief } = require('../server/engine/index');
const { findEvidence } = require('../server/engine/evidence');

function test(name, fn){ try { fn(); console.log('PASS', name); return 1; } catch(e){ console.error('FAIL', name); console.error('  ', e.message); return 0; } }

let pass=0, total=0;
const sample = `Hi, I need a website for my restaurant. Maybe 5 pages. I want online ordering and a menu. No online payments for now. Can you make it look modern and simple? Launch next month. Budget is flexible. Thanks, Priya`;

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

console.log(`
${pass}/${total} tests passed`);
process.exit(pass===total ? 0 : 1);
