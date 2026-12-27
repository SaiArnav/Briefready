const { uid } = require('./util');
const { findEvidence, normalizeForMatch, numbersMatch } = require('./evidence');

function numVal(s){
  const m = String(s||'').replace(/,/g,'').match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}
function moneyNorm(s){
  const t = String(s||'').toLowerCase().replace(/,/g,'');
  const n = numVal(t);
  const cur = (t.match(/\$|usd|eur|gbp|inr|rs\.?|₹|£|€/)||[''])[0].replace(/rs\.?/,'inr').replace('₹','inr').replace('$','usd').replace('£','gbp').replace('€','eur');
  const k = /(\d+(?:\.\d+)?)\s*k\b/.exec(t);
  const lakh = /(\d+(?:\.\d+)?)\s*(lakh|crore)/.exec(t);
  return { n: lakh ? parseFloat(lakh[1])*(lakh[2]==='crore'?10000000:100000) : (k ? parseFloat(k[1])*1000 : n), cur: cur||'' , raw:t };
}
function daysFromText(s){
  const t = String(s||'').toLowerCase();
  let d = null;
  const m = t.match(/(\d+)\s*(day|days|week|weeks|month|months|yr|year|years)/);
  if (m){
    const n = parseInt(m[1],10);
    const u = m[2];
    if (u.startsWith('day')) d=n;
    else if (u.startsWith('week')) d=n*7;
    else if (u.startsWith('month')) d=n*30;
    else d=n*365;
  }
  if (/\b(asap|urgent|immediately|right away)\b/.test(t)) d = 3; // rough
  if (/\bnext month\b/.test(t)) d = 30;
  if (/\bnext week\b/.test(t)) d = 7;
  if (/\b(today|tomorrow)\b/.test(t)) d = t.includes('today')?0:1;
  // explicit date like 2026-05-10 not parsed to days-diff; treat as label
  return d;
}
function hasExplicitDate(s){
  return /(\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b|\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b)/i.test(String(s||''));
}
function platformOf(s){
  const t = String(s||'').toLowerCase();
  const found = [];
  ['wordpress','shopify','wix','webflow','custom','react','next.js','nextjs','vue','angular','squarespace'].forEach(p=>{ if (t.includes(p)) found.push(p); });
  return found;
}
function pagesOf(s){
  const m = String(s||'').toLowerCase().match(/(\d+)\s*(?:pages?|screens?)/);
  return m ? parseInt(m[1],10) : null;
}
function quoteFor(item, sourceText){
  const q = (item.evidence && item.evidence.quote) || item.value || '';
  const ev = findEvidence(sourceText, q);
  return ev.verified ? { quote: sourceText.slice(ev.start, ev.end), start: ev.start, end: ev.end, verified:true } : { quote:q, start:-1, end:-1, verified:false };
}

function detectContradictions(items, sourceText){
  const contradictions = [];
  const itemUpdates = {};
  const list = (items||[]).filter(i=>i && i.status !== 'Missing');

  function add(type, a, b, reason){
    // Third-party quoted/uncertain statements do not contradict sender-confirmed ones
    if(/third party|not confirmed by the sender/i.test((a.reason||'')+(b.reason||''))) return;
    // Budgets attached to different named projects are not a contradiction
    const pa=(a.reason||'').match(/\(Project (\d+)\)/), pb=(b.reason||'').match(/\(Project (\d+)\)/);
    if(pa && pb && pa[1]!==pb[1]) return;
    // Range/approximate budgets are Unclear already, not a contradiction
    if(type==='budget' && /range|approximation|hedged|approximate|cap|maximum|up to/i.test((a.reason||'')+(b.reason||''))) return;
    if(/not decided|undecided|to be decided|not fixed|tbd/i.test((a.value||'')+(b.value||''))) return;
    const qa = quoteFor(a, sourceText);
    const qb = quoteFor(b, sourceText);
    // code re-check: both quotes must be verified/found in source
    if (!qa.verified || !qb.verified) return;
    const id = uid('c');
    contradictions.push({
      id, type,
      statementA: { itemId:a.id, label:a.label, value:a.value, quote:qa.quote, start:qa.start, end:qa.end },
      statementB: { itemId:b.id, label:b.label, value:b.value, quote:qb.quote, start:qb.start, end:qb.end },
      reason, status:'Unresolved',
      itemIds:[a.id,b.id],
      evidence:[qa.quote, qb.quote]
    });
    [a.id,b.id].forEach(idi=>{
      itemUpdates[idi] = { status:'Unclear', reasonAppend:`Contradiction (${type}): ${reason}` };
    });
  }

  // deadline/timeline
  const deadlines = list.filter(i=>['date','deadline','timeline'].includes(i.category) || /deadline|launch|deliver|timeline/i.test(i.label||''));
  for (let i=0;i<deadlines.length;i++){
    for (let j=i+1;j<deadlines.length;j++){
      const a=deadlines[i], b=deadlines[j];
      const da = daysFromText(a.value) ?? daysFromText(a.evidence?.quote||'');
      const db = daysFromText(b.value) ?? daysFromText(b.evidence?.quote||'');
      // explicit conflict like next month vs 10 days
      if (da!=null && db!=null && Math.abs(da-db) >= 7) {
        add('deadline', a,b, `"${a.value}" conflicts with "${b.value}" (different timelines).`);
        continue;
      }
      // two different explicit dates
      if (hasExplicitDate(a.value) && hasExplicitDate(b.value) && normalizeForMatch(a.value)!==normalizeForMatch(b.value)) {
        add('deadline', a,b, `Two different dates specified: "${a.value}" vs "${b.value}".`);
      }
    }
  }

  // budget
  const budgets = list.filter(i=>i.category==='budget' || /budget|price|cost/i.test(i.label||''));
  for (let i=0;i<budgets.length;i++){
    for (let j=i+1;j<budgets.length;j++){
      const a=budgets[i], b=budgets[j];
      const ma=moneyNorm(a.value), mb=moneyNorm(b.value);
      if (ma.n!=null && mb.n!=null) {
        const sameCur = (!ma.cur || !mb.cur || ma.cur===mb.cur);
        if (sameCur && ma.n !== mb.n) {
        const qa=(a.evidence&&a.evidence.quote)||a.value||''; const qb=(b.evidence&&b.evidence.quote)||b.value||'';
        // numbersMatch guard: only flag when numeric tokens are actually different
        if (!numbersMatch(normalizeForMatch(qa), normalizeForMatch(qb)) || ma.n !== mb.n)
          add('budget', a,b, `Different budget amounts: "${a.value}" vs "${b.value}".`);
      }
      }
    }
  }

  // pages/screens count
  const pages = list.filter(i=>i.category==='pages' || /pages|screens/i.test(i.label||''));
  for (let i=0;i<pages.length;i++){
    for (let j=i+1;j<pages.length;j++){
      const a=pages[i], b=pages[j];
      const pa=pagesOf(a.value), pb=pagesOf(b.value);
      if (pa!=null && pb!=null && pa!==pb) add('pages', a,b, `Different page/screen counts: ${pa} vs ${pb}.`);
    }
  }

  // platform/scope
  const plats = list.filter(i=>/platform|tech|stack|cms|website|app/i.test((i.category||'')+' '+(i.label||'')) || platformOf(i.value).length);
  for (let i=0;i<plats.length;i++){
    for (let j=i+1;j<plats.length;j++){
      const a=plats[i], b=plats[j];
      const pa=platformOf(a.value+' '+(a.evidence?.quote||''));
      const pb=platformOf(b.value+' '+(b.evidence?.quote||''));
      // conflict if different specific platforms named
      if (pa.length && pb.length) {
        const setA=new Set(pa), setB=new Set(pb);
        let overlap=false; for(const x of setA) if(setB.has(x)) overlap=true;
        if (!overlap) add('platform', a,b, `Different platforms/tech named: "${a.value}" vs "${b.value}".`);
      }
    }
  }

  // feature requested vs excluded
  for (let i=0;i<list.length;i++) for (let j=i+1;j<list.length;j++){
    const a=list[i], b=list[j];
    if ((a.label||'').toLowerCase() !== (b.label||'').toLowerCase()) continue;
    const exA=/^Excluded:/i.test(a.value||''), exB=/^Excluded:/i.test(b.value||'');
    if (exA !== exB) add('feature', a, b, `"${a.label}" is both requested and excluded.`);
  }
  // contact info
  const contacts = list.filter(i=>/contact|email|phone/i.test(i.category||' '+(i.label||'')) || /@|\+?\d[\d\s().-]{7,}\d/.test(i.value||''));
  for (let i=0;i<contacts.length;i++){
    for (let j=i+1;j<contacts.length;j++){
      const a=contacts[i], b=contacts[j];
      const ea=(String(a.value).match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/ig)||[])[0];
      const eb=(String(b.value).match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/ig)||[])[0];
      if (ea && eb && ea.toLowerCase()!==eb.toLowerCase()) add('contact', a,b, `Different contact emails: ${ea} vs ${eb}.`);
    }
  }

  return { contradictions, itemUpdates };
}

module.exports = { detectContradictions };
