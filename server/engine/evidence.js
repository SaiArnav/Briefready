const { norm } = require('./util');

function normalizeForMatch(s){
  return norm(s)
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// Build index map from normalized string positions to original positions
function buildIndexMap(original){
  const map = []; // normalized index -> original index
  let normChars = [];
  let i = 0;
  const s = original.replace(/\r\n/g,'\n');
  // replicate normalizeForMatch but track indices
  const lower = s.toLowerCase();
  let out = [];
  let lastWasSpace = false;
  let inLeading = true;
  for(let oi=0; oi<lower.length; oi++){
    let ch = lower[oi];
    // normalize quotes/dashes same as normalizeForMatch
    if ("‘’′".includes(ch)) ch = "'";
    else if ('“”'.includes(ch)) ch = '"';
    else if ('–—'.includes(ch)) ch = '-';
    if (/\s/.test(ch)){
      if (inLeading) continue;
      if (lastWasSpace) continue;
      lastWasSpace = true;
      out.push(' '); map.push(oi);
    } else {
      inLeading = false;
      lastWasSpace = false;
      out.push(ch); map.push(oi);
    }
  }
  // trim trailing space
  while(out.length && out[out.length-1]===' '){ out.pop(); map.pop(); }
  return { norm: out.join(''), map, original: s };
}

function findEvidence(source, quote){
  const src = buildIndexMap(source);
  const q = normalizeForMatch(quote);
  if (!q) return { quote: quote||'', start:-1, end:-1, match:'none', verified:false, reason:'empty quote' };
  let idx = src.norm.indexOf(q);
  if (idx !== -1){
    const start = src.map[idx];
    const endOrigIdx = src.map[idx + q.length - 1];
    const end = endOrigIdx + 1; // exclusive
    return { quote: source.slice(start,end), start, end, match:'exact', verified:true, reason:'exact normalized match' };
  }
  // fuzzy: sliding window by tokens/length
  const qTokens = q.split(' ').filter(Boolean);
  if (qTokens.length === 0) return { quote, start:-1, end:-1, match:'none', verified:false, reason:'empty' };
  // window sizes around quote length
  const srcTokens = src.norm.split(' ');
  // build token start positions in norm string
  const tokenStarts = [];
  let pos = 0;
  for(const t of srcTokens){ tokenStarts.push(pos); pos += t.length + 1; }
  const qLen = qTokens.length;
  let best = { score:0, startIdx:-1, endIdx:-1 };
  const minW = Math.max(1, qLen - 2);
  const maxW = qLen + 2;
  for(let w=minW; w<=maxW; w++){
    for(let i=0; i + w <= srcTokens.length; i++){
      const window = srcTokens.slice(i,i+w).join(' ');
      const score = similarity(q, window);
      if (score > best.score) best = { score, startIdx:i, endIdx:i+w };
    }
  }
  if (best.score >= 0.90 && best.startIdx !== -1){
    // numeric token guard
    const windowStr = srcTokens.slice(best.startIdx, best.endIdx).join(' ');
    if (!numbersMatch(q, windowStr)) {
      return { quote, start:-1, end:-1, match:'fuzzy_rejected', verified:false, reason:`fuzzy ${(best.score*100).toFixed(1)}% but numeric tokens differ` };
    }
    // map back to original indices
    const normStart = tokenStarts[best.startIdx];
    const lastTokenIdx = best.endIdx - 1;
    const normEnd = tokenStarts[lastTokenIdx] + srcTokens[lastTokenIdx].length; // exclusive in norm
    const start = src.map[normStart];
    const end = src.map[normEnd - 1] + 1;
    return { quote: source.slice(start,end), start, end, match:'fuzzy', verified:true, reason:`fuzzy ${(best.score*100).toFixed(1)}%`, score: best.score };
  }
  return { quote, start:-1, end:-1, match:'none', verified:false, reason: best.score>0?`best fuzzy ${(best.score*100).toFixed(1)}% < 90%`:'no match' };
}

function numbersMatch(a,b){
  const nums = s => (String(s||'').match(/\d[\d,]*(?:[.:/]\d+)*/g)||[]).map(n=>n.replace(/,/g,'')).join('|');
  return nums(a) === nums(b);
}

function similarity(a,b){
  if (a===b) return 1;
  if (!a||!b) return 0;
  // token overlap (Jaccard) blended with char bigram dice for robustness
  const ta = new Set(a.split(/\s+/));
  const tb = new Set(b.split(/\s+/));
  let inter=0; for(const t of ta) if (tb.has(t)) inter++;
  const jacc = inter / (ta.size + tb.size - inter || 1);
  const dice = bigramDice(a,b);
  return 0.5*jacc + 0.5*dice;
}
function bigramDice(a,b){
  const bg = s => { const m=new Map(); for(let i=0;i<s.length-1;i++){const k=s.slice(i,i+2); m.set(k,(m.get(k)||0)+1);} return m; };
  const A=bg(a), B=bg(b); let inter=0, as=0, bs=0;
  for(const [k,v] of A){ as+=v; const bv=B.get(k)||0; inter+=Math.min(v,bv); }
  for(const [,v] of B) bs+=v;
  return (2*inter)/(as+bs||1);
}

function verifyItem(source, item){
  const ev = findEvidence(source, item.evidence && item.evidence.quote ? item.evidence.quote : item.value || '');
  item.evidence = { ...(item.evidence||{}), ...ev };
  if (!ev.verified){
    item.status = item.status === 'Missing' ? 'Missing' : 'Unclear';
    item.unverified = true;
    item.reason = (item.reason?item.reason+'; ':'') + 'Evidence unverified: ' + ev.reason;
  } else {
    item.unverified = false;
  }
  return item;
}

module.exports = { normalizeForMatch, findEvidence, verifyItem, numbersMatch, similarity };
