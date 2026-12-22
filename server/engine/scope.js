const { norm, uid } = require('./util');

function normStr(s){
  return norm(String(s||''))
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function tokens(s){
  const stop = new Set(['a','an','the','and','or','to','for','of','with','on','in','is','are','be','need','needs','want','wants','please','add','new','make','build','create','page','feature','site','website']);
  return normStr(s).replace(/\b(enquiry|inquiry)\b/g,'contact').split(' ').filter(t => t && t.length > 1 && !stop.has(t));
}
function overlapScore(a,b){
  const ta = tokens(a); const tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const sa = new Set(ta); const sb = new Set(tb);
  let inter = 0; for(const t of sa) if (sb.has(t)) inter++;
  const union = new Set([...sa,...sb]).size || 1;
  const jacc = inter / union;
  const contain = sa.size && sb.size ? inter / Math.min(sa.size, sb.size) : 0;
  return Math.max(jacc, contain * 0.95);
}
function itemText(it){
  if (!it) return '';
  return [it.label, it.value, it.category, it.name, it.title].filter(Boolean).join(' ');
}
function isScopeItem(it){
  const c = normStr(it && (it.category || ''));
  if (['deliverable','feature','pages','page','scope','content','functionality'].includes(c)) return true;
  const t = normStr(itemText(it));
  return /(page|form|booking|payment|checkout|e ?commerce|shop|cart|menu|gallery|blog|login|account|search|seo|chat|integration|api|admin|dashboard)/.test(t);
}
function isBaselineItem(it){
  if (!it) return false;
  const st = normStr(it.status);
  const approved = it.approved === true || st === 'approved' || st === 'confirmed' || st === 'unclear';
  // only approved/confirmed/unclear included in baseline snapshot; missing excluded by caller, but be safe
  return approved && st !== 'missing';
}

function findMatch(newItem, baselineItems){
  const nText = itemText(newItem);
  const nCat = normStr(newItem.category||'');
  let best = { score: 0, item: null };
  for(const b of (baselineItems||[])){
    const bText = itemText(b);
    const bCat = normStr(b.category||'');
    let score = overlapScore(nText, bText);
    // boost same category
    if (nCat && bCat && nCat === bCat) score += 0.05;
    // exact-ish normalized label/value match
    const nlv = normStr((newItem.label||'') + ' ' + (newItem.value||''));
    const blv = normStr((b.label||'') + ' ' + (b.value||''));
    if (nlv && blv && (nlv === blv || nlv.includes(blv) || blv.includes(nlv))) score = Math.max(score, 0.96);
    if (score > best.score) best = { score, item: b };
  }
  return best;
}

function quoteForItem(it, sourceText){
  const q = (it && it.evidence && it.evidence.quote) || it.quote || it.value || it.label || '';
  if (q) return String(q);
  if (!sourceText) return '';
  const text = itemText(it);
  const t = normStr(text);
  if (!t) return '';
  // find a line containing a key token
  const lines = String(sourceText).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const toks = tokens(text).slice(0,3);
  for(const line of lines){
    const nl = normStr(line);
    if (toks.length && toks.every(tok => nl.includes(tok))) return line;
  }
  return '';
}

function detectScopeCreep(baselineItems, newItems, newSourceTextOrOpts){
  const base = Array.isArray(baselineItems) ? baselineItems : (baselineItems && baselineItems.items) || [];
  let newSourceText = '';
  let incoming = Array.isArray(newItems) ? newItems : [];
  if (newSourceTextOrOpts && typeof newSourceTextOrOpts === 'object' && !Array.isArray(newSourceTextOrOpts)) {
    newSourceText = newSourceTextOrOpts.newSourceText || newSourceTextOrOpts.sourceText || '';
    if (Array.isArray(newSourceTextOrOpts.newItems)) incoming = newSourceTextOrOpts.newItems;
  } else if (typeof newSourceTextOrOpts === 'string') {
    newSourceText = newSourceTextOrOpts;
  }
  // allow detectScopeCreep(baselineSnapshot, newItemsOrTextString) not supported (needs extraction); keep safe
  if (typeof newItems === 'string') {
    newSourceText = newItems;
    incoming = [];
  }
  const baseFiltered = base.filter(b => isBaselineItem(b) && !/^excluded:/i.test(String(b.value||'')) && normStr(b.category)!=='constraint');
  const additions = [];
  const seenAdd = new Set();
  const basePages = baseFiltered.map(b=>{ const m=String(b.value||'').match(/(\d+)\s*(?:pages?|screens?)/i); return m?+m[1]:null; }).find(n=>n!=null);
  for(const it of incoming){
    if (!it || !isScopeItem(it)) continue;
    // Excluded / missing / unclear-future items are not scope additions
    if (normStr(it.category)==='constraint' || /^excluded:/i.test(String(it.value||''))) continue;
    if (normStr(it.status)==='missing' || normStr(it.status)==='unclear') continue;
    const addKey = normStr((it.label||'')+' '+(it.value||''));
    if (seenAdd.has(addKey)) continue;
    const newPagesM = String(it.value||'').match(/(\d+)\s*(?:pages?|screens?)/i);
    if (newPagesM && basePages!=null && +newPagesM[1] !== basePages) {
      seenAdd.add(addKey);
      additions.push({ id: it.id || uid('add'), label: it.label || 'Pages/screens', value: it.value || '', category: it.category || 'pages',
        quote: quoteForItem(it, newSourceText) || String(it.value||''), reason: `Changed from approved baseline (${basePages} pages/screens)`,
        closestBaseline: null });
      continue;
    }
    const match0 = findMatch(it, baseFiltered);
    const match = match0;
    if (match.score >= 0.72) continue; // considered already in scope
    const quote = quoteForItem(it, newSourceText);
    seenAdd.add(addKey);
    additions.push({
      id: it.id || uid('add'),
      label: it.label || it.value || 'Unnamed item',
      value: it.value || '',
      category: it.category || 'other',
      quote: quote || String(it.value || it.label || ''),
      reason: 'Outside approved scope',
      closestBaseline: match.item ? { id: match.item.id, label: match.item.label || match.item.value || '', score: Number(match.score.toFixed(2)) } : null
    });
  }
  const summary = additions.length
    ? `${additions.length} potential scope addition(s) detected outside the approved baseline.`
    : 'No scope additions detected outside the approved baseline.';
  return { additions, summary, baselineCount: baseFiltered.length, checkedCount: incoming.filter(isScopeItem).length };
}

function snapshotFromBrief(brief){
  const items = Array.isArray(brief) ? brief : (brief && (brief.items || brief.brief || brief.requirements)) || [];
  const snapItems = (Array.isArray(items) ? items : []).filter(it => {
    if (!it) return false;
    const st = normStr(it.status);
    if (st === 'missing') return false;
    // approved snapshot: include confirmed/unclear/approved
    return st === 'confirmed' || st === 'unclear' || st === 'approved' || it.approved === true;
  }).map(it => ({
    id: it.id || uid('s'),
    category: it.category || 'other',
    label: it.label || '',
    value: it.value || '',
    status: it.status || 'Confirmed',
    evidence: it.evidence ? { quote: it.evidence.quote || '', start: it.evidence.start, end: it.evidence.end } : undefined
  }));
  return { version: 1, createdAt: new Date().toISOString(), items: snapItems };
}

module.exports = { detectScopeCreep, snapshotFromBrief };
