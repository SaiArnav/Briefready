const { uid, norm } = require('./util');

const VAGUE_WORDS = [
  'modern','simple','clean','nice','attractive','cool','fast','user-friendly','user friendly',
  'asap','soon','later','minimal','premium','high quality','professional','etc','and so on'
];

const NEGATIONS = ['no','not',"don't",'dont','do not','without','never','none',"won't",'wont','cannot',"can't",'cant'];
// Spec hedge words. Only these downgrade, and only when in SAME clause within 5 words of the matched phrase.
const HEDGE_WORDS = ['maybe','around','probably','perhaps','might','roughly','approx','approximately'];

function escRe(s){ return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); }
function wholeWordRe(word){
  const w = escRe(word).replace(/\s+/g,'\\s+');
  return new RegExp(`(^|[^A-Za-z0-9_])(${w})(?=[^A-Za-z0-9_]|$)`,'i');
}
function findAllWhole(text, word){
  const re = new RegExp(wholeWordRe(word).source,'ig');
  const out=[]; let m;
  while((m=re.exec(text))){
    const start = m.index + m[1].length;
    out.push({ word: m[2], index: start, end: start + m[2].length });
  }
  return out;
}
function hasWhole(text, word){ return wholeWordRe(word).test(text); }

function sentenceAround(text, idx, len){
  // grab a window around match, trimmed to sentence-ish bounds
  const radius = 80;
  let s = Math.max(0, idx - radius);
  let e = Math.min(text.length, idx + len + radius);
  // expand to word boundaries lightly
  while(s>0 && !/[\n.!?]/.test(text[s-1])) s--;
  while(e<text.length && !/[\n.!?]/.test(text[e])) e++;
  return text.slice(s,e).trim().replace(/\s+/g,' ');
}

function clauseBounds(text, matchIndex, matchLen=0){
  let s = matchIndex;
  while(s>0 && !/[.!?;\n]/.test(text[s-1])) s--;
  let e = matchIndex + matchLen;
  while(e<text.length && !/[.!?;\n]/.test(text[e])) e++;
  const clause = text.slice(s,e);
  // "but" starts a new clause for negation scope: "No login, but payment is needed"
  const rel = matchIndex - s;
  const butRe = /\bbut\b/ig; let m, cs = 0, ce = clause.length;
  while((m = butRe.exec(clause))){
    if(m.index < rel) cs = Math.max(cs, m.index + m[0].length);
    else if(m.index > rel) { ce = Math.min(ce, m.index); break; }
  }
  // commas also bound a leading negation: "No blog, gallery yes" / "not free, we will pay"
  const beforeComma = clause.lastIndexOf(',', rel);
  if(beforeComma >= cs) cs = beforeComma + 1;
  return { start: s+cs, end: s+ce, clause: clause.slice(cs,ce) };
}
function hasNegationNear(text, matchIndex, matchLen=0){
  const windowText = text.slice(Math.max(0,matchIndex-90), matchIndex+matchLen+60);
  if(/\bnot that\b[^.!?]{0,60}\bdo not want\b/i.test(windowText) && /\bdo want\b/i.test(windowText)) return false;
  const { start, end } = clauseBounds(text, matchIndex, matchLen);
  const before = text.slice(start, matchIndex).toLowerCase();
  const after = text.slice(matchIndex + matchLen, end).toLowerCase();
  const negRe = n => new RegExp(`(^|[^a-z0-9_])${escRe(n)}(?=[^a-z0-9_]|$)`,'i');
  const negs = [];
  for(const n of NEGATIONS){
    const re = new RegExp(`(^|[^a-z0-9_])${escRe(n)}(?=[^a-z0-9_]|$)`,'ig');
    let nm; while((nm = re.exec(before))) negs.push({ index:nm.index, end:nm.index + nm[0].length });
  }
  if(negs.length){
    const last = negs.sort((a,b)=>b.index-a.index)[0];
    const afterLast = before.slice(last.end);
    const andRe = /\band\b/g; let am, lastAnd = -1;
    while((am = andRe.exec(afterLast))) lastAnd = am.index;
    if(lastAnd === -1) return true;
    const segment = afterLast.slice(lastAnd);
    const freshNeg = NEGATIONS.some(n => negRe(n).test(segment));
    const positiveCue = /\b(need|want|build|include|add|require|please|must|yes|also|create|make|design)\b/i.test(segment);
    if(!positiveCue || freshNeg) return true;
  }
  // negation after the feature within same clause: "payment not needed", "login not required"
  if(/^\s*(is\s+|are\s+|was\s+|were\s+|has\s+been\s+|have\s+been\s+)?(not|never|no longer|isn't|aren't|doesn't|don't|won't|can't)\b/.test(after)) return true;
  if(/^\s*(not needed|not required|not wanted|not included|not in scope)\b/.test(after)) return true;
  return false;
}
function isExistingAssetMention(text, idx, len){
  if(hasNegationNear(text, idx, len)) return false;
  const s = Math.max(0, idx - 80);
  let start = s;
  for(let i=idx-1;i>=s;i--){ if(/[.!?;\n]/.test(text[i])) { start = i+1; break; } }
  let end = Math.min(text.length, idx + len + 80);
  for(let i=idx+len;i<end;i++){ if(/[.!?;\n]/.test(text[i])) { end = i; break; } }
  const before = text.slice(start, idx).toLowerCase();
  const after = text.slice(idx + len, end).toLowerCase();
  const afterNoun = after.split(/[,;]|\band\b/i)[0].slice(0, 30);
  if(/\b(will provide|can provide|need|want|create|design|make a new|build a new|new)\b/.test(afterNoun)) return false;
  const cueBefore = /\b(already have|we have|i have|have (?:a|an|our|the)|existing|current|already (?:ready|provided|supplied|attached|done)|provided|supplied|attached)\b/i.test(before);
  const cueAfter = /\b(already\s+(ready|provided|supplied|attached|final|done|existing)|is\s+(ready|final|done|existing)|provided|supplied|attached)\b/i.test(afterNoun);
  return (cueBefore && wordsBetween(before.slice(-45)) <= 8) || (cueAfter && wordsBetween(afterNoun) <= 6);
}

function wordsBetween(text){
  const m = text.trim().match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)?/g);
  return m ? m.length : 0;
}
function isHedgeUse(h, before, after, between, direction){
  const hl = h.toLowerCase();
  // "about/around/roughly/approximately/approx" are hedge only when indicating quantity (e.g. "about 5 pages", "around $500").
  // Avoid false positive when "about" is a page name in a list.
  if (['about','around','roughly','ke aas paas','aas paas','approximately','approx'].includes(hl)) {
    const ctx = (between + ' ' + (direction==='before' ? after : before)).toLowerCase();
    if (!/(\d|rs\.?|usd|inr|eur|gbp|pages?|screens?|days?|weeks?|months?|[$???])/i.test(ctx)) return false;
  }
  return true;
}
function isHedgedNear(sourceText, matchIndex, matchLen, maxWords=5){
  // Only hedge if in SAME clause/sentence and within maxWords words of the match. Never across sentence boundary.
  let s = Math.max(0, matchIndex - 80);
  for(let i=matchIndex-1;i>=s;i--){ if(/[.!?;,\n]/.test(sourceText[i])) { s = i+1; break; } }
  let e = Math.min(sourceText.length, matchIndex + matchLen + 80);
  for(let i=matchIndex+matchLen;i<e;i++){ if(/[.!?;,\n]/.test(sourceText[i])) { e = i; break; } }
  const before = sourceText.slice(s, matchIndex);
  const after = sourceText.slice(matchIndex + matchLen, e);
  for (const h of HEDGE_WORDS) {
    const re = new RegExp(`(^|[^A-Za-z0-9_])(${escRe(h)})(?=[^A-Za-z0-9_]|$)`, 'ig');
    let m;
    while ((m = re.exec(before))) {
      const hedgeEnd = m.index + m[1].length + m[2].length;
      const between = before.slice(hedgeEnd);
      if (wordsBetween(between) <= maxWords && isHedgeUse(h, before.slice(0,m.index), after, between, 'before')) return true;
    }
    re.lastIndex = 0;
    while ((m = re.exec(after))) {
      const between = after.slice(0, m.index);
      if (wordsBetween(between) <= maxWords && isHedgeUse(h, before, after.slice(m.index+m[0].length), between, 'after')) return true;
    }
  }
  return false;
}
function hasTemporalConditional(text){
  const t = text.toLowerCase();
  return /\b(for now|for the moment|for the time being|later|eventually|phase 2|phase two|in future|in the future|at some point)\b/.test(t);
}

function makeItem({category,label,value,status,reason,quote,sourceText,idx}){
  let evidence = { quote: '', start: -1, end: -1, match: 'pending', verified: false };
  if(quote && typeof quote === 'string'){
    const idx = sourceText.indexOf(quote);
    if(idx !== -1){
      evidence = { quote, start: idx, end: idx + quote.length, match: 'pending', verified: false };
    } else {
      // try case-insensitive locate
      const low = sourceText.toLowerCase();
      const qlow = quote.toLowerCase();
      const idx2 = low.indexOf(qlow);
      if(idx2 !== -1){
        const exact = sourceText.slice(idx2, idx2 + quote.length);
        evidence = { quote: exact, start: idx2, end: idx2 + exact.length, match: 'pending', verified: false };
      } else {
        evidence = { quote, start: -1, end: -1, match: 'pending', verified: false };
      }
    }
  }
  return { id: uid('it'), category, label, value: value || 'To Be Confirmed', status, reason, evidence, source: 'rule', _idx: (typeof idx==='number'?idx:-1) };
}

function extractQuoteForMatch(sourceText, matchIndex, matchLen){
  return sentenceAround(sourceText, matchIndex, matchLen);
}
// better: return the exact substring of a reasonable span containing the match, ensuring it's an exact substring
function exactQuote(sourceText, matchIndex, matchLen){
  // expand to enclosing sentence/line
  let s = matchIndex;
  let e = matchIndex + matchLen;
  while(s>0 && !/[\n.!?]/.test(sourceText[s-1])) s--;
  while(e<sourceText.length && !/[\n.!?]/.test(sourceText[e])) e++;
  // trim whitespace
  let q = sourceText.slice(s,e).trim();
  // if too long, shrink to a window but keep it an exact substring
  if(q.length > 160){
    const ws = Math.max(0, matchIndex - 50 - s);
    const we = Math.min(q.length, matchIndex - s + matchLen + 60);
    q = q.slice(ws,we).trim();
  }
  return q;
}
function pushUnique(items, item){
  // avoid exact duplicates by category+label+value+status
  const key = (item.category+'|'+item.label+'|'+item.value+'|'+item.status).toLowerCase();
  if(items.some(i => (i.category+'|'+i.label+'|'+i.value+'|'+i.status).toLowerCase() === key)) return false;
  items.push(item); return true;
}

function detectDeliverable(text){
  const t=text; const lower=t.toLowerCase();
  const types = [
    {key:'website', label:'Deliverable', val:'Website'},
    {key:'web site', label:'Deliverable', val:'Website'},
    {key:'web app', label:'Deliverable', val:'Web app'},
    {key:'webapp', label:'Deliverable', val:'Web app'},
    {key:'mobile app', label:'Deliverable', val:'Mobile app'},
    {key:'app', label:'Deliverable', val:'App'},
    {key:'landing page', label:'Deliverable', val:'Landing page'},
    {key:'portfolio', label:'Deliverable', val:'Portfolio website'},
    {key:'logo', label:'Deliverable', val:'Logo'},
    {key:'branding', label:'Deliverable', val:'Branding'},
    {key:'ecommerce', label:'Deliverable', val:'E-commerce site'},
    {key:'e-commerce', label:'Deliverable', val:'E-commerce site'},
    {key:'online store', label:'Deliverable', val:'Online store'},
    {key:'shopify', label:'Deliverable', val:'Shopify store'},
    {key:'site', label:'Deliverable', val:'Website'}
  ];
  const found=[];
  for(const ty of types){
    let m = findAllWhole(lower, ty.key)[0];
    if(m && (ty.key==='app'||ty.key==='mobile app')){
      const before=lower.slice(Math.max(0,m.index-30),m.index), after=lower.slice(m.end,m.end+20);
      if(/\b(for|our|the|an?|about)\s*$/.test(before) && /^\s+(launch|company|store|icon|screenshots?|development)\b/.test(after)) m=null;
      else if(/\bfor\s+(an?\s+|the\s+)?$/.test(before)) m=null;
      if(/\b(mobile|web)\s*$/.test(before)) m=null;
      if(/\b(like|similar to)\s+(that|this|the)\s*$/.test(before)) m=null;
    }
    if(m){
      // avoid "app" matching inside "happy"? whole-word handles; but "mobile app"/"web app" prefer over "app"
      found.push({ ...ty, idx: m.index, len: m.end-m.index });
    }
  }
  // prefer more specific (longer key) and first
  found.sort((a,b)=> b.key.length - a.key.length || a.idx - b.idx);
  const picked=[];
  for(const f of found){
    if(picked.some(p => Math.abs(p.idx - f.idx) < 5 || (f.key==='app' && picked.some(p=>/app/.test(p.key) && p.key!=='app')))) continue;
    // skip generic 'app' if web app/mobile app found
    if(f.key==='app' && picked.some(p=>p.key==='web app'||p.key==='mobile app')) continue;
    if((f.key==='website'||f.key==='web site'||f.key==='site') && picked.some(p=>['website','web site','site'].includes(p.key))) continue;
    picked.push(f);
  }
  return picked.map(p => ({ type:p.val, quote: exactQuote(text,p.idx,p.len), idx:p.idx, hedged: isHedgedNear(text,p.idx,p.len,5), negated: hasNegationNear(text,p.idx,p.len), existingAsset: isExistingAssetMention(text,p.idx,p.len) }));
}

function detectPages(text){
  const results=[];
  const re = /\b(\d{1,3})(?:\s*(?:or|-|–|to)\s*(\d{1,3}))?\s*(?:[- ]?(?:page|pages|screen|screens|section|sections))\b/ig;
  let m;
  while((m=re.exec(text))){
    const quote = exactQuote(text, m.index, m[0].length);
    // Hedge only if in same clause within 5 words of the number/pages phrase (never across sentence boundary).
    if(hasNegationNear(text, m.index, m[0].length)) continue;
    const hedged = isHedgedNear(text, m.index, m[0].length, 5) || !!m[2] || parseInt(m[1],10)===0;
    results.push({ value: (m[2] ? m[1]+' or '+m[2] : m[1]) + ' ' + ( /screen/i.test(m[0]) ? (parseInt(m[1],10)===1?'screen':'screens') : (parseInt(m[1],10)===1?'page':'pages') ), quote, idx:m.index, hedged });
  }
  const KNOWN_PAGES = new Set(['home','about','menu','gallery','contact','services','pricing','blog','faq','testimonials','team','products','booking','appointments','courses','properties','plans']);
  const PAGE_BAD_WORDS = new Set(['keep','same','simple','modern','attractive','fast','quickly','asap','premium','good','nice','best','clean','cool','minimal','soon','later','cheap','affordable','beautiful','stunning','responsive','easy','without','only','website','landing','need','want','nothing','else']);
  const isBadPageName = (name) => {
    const parts = String(name||'').toLowerCase().trim().split(/\s+/).filter(Boolean);
    if(!parts.length || parts.length > 3) return true;
    return parts.some(p=>PAGE_BAD_WORDS.has(p));
  };
  const addNamedPage = (name, quote, idx, hedged) => {
    const clean = String(name||'').trim().replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g,'');
    if(!clean) return;
    if(isBadPageName(clean)) return;
    const key = clean.toLowerCase();
    if(results.some(r=>r.name && r.name.toLowerCase()===key)) return;
    if(hasNegationNear(text, idx, clean.length)) return;
    results.push({ value: clean, name: clean, quote, idx, hedged, isName:true });
  };
  // Extract page names from comma/and lists (e.g. "Home, menu, about, gallery, contact")
  const listRe = /\b([A-Za-z][A-Za-z0-9 /&'-]{1,30}(?:\s*,\s*(?:and\s+)?[A-Za-z][A-Za-z0-9 /&'-]{1,30})+(?:\s*,?\s*and\s+[A-Za-z][A-Za-z0-9 /&'-]{1,30})*)/g;
  let lm;
  while((lm=listRe.exec(text))){
    const chunk = lm[0];
    const parts = chunk.split(/\s*,\s*|\s+and\s+/i).map(p=>p.trim()).filter(Boolean);
    const knownParts = parts.filter(p=>KNOWN_PAGES.has(p.toLowerCase()));
    if(knownParts.length === 0) continue;
    if(knownParts.length < 2 && !/\bpages?\b/i.test(text.slice(Math.max(0,lm.index-40), lm.index+chunk.length+20))) continue;
    for(const p of parts){
      if(!/^[A-Za-z][A-Za-z0-9 /&'-]{1,30}$/.test(p)) continue;
      if(/\b(but|yes|no|not|only|needed|required)\b/i.test(p)) continue;
      const key = p.toLowerCase();
      if(!KNOWN_PAGES.has(key)) continue;
      const pIdx = text.toLowerCase().indexOf(key, lm.index);
      if(pIdx === -1) continue;
      addNamedPage(p, exactQuote(text, lm.index, chunk.length), pIdx, isHedgedNear(text, pIdx, p.length, 5));
    }
  }
  // Explicit "X page/screen" phrasing (noun phrase, max 3 words, not adjective/adverb)
  const explicitRe = /\b([A-Za-z][A-Za-z0-9/&'-]*(?:\s+[A-Za-z][A-Za-z0-9/&'-]*){0,2})\s+(?:page|screen)s?\b/ig;
  while((m=explicitRe.exec(text))){
    const name = m[1].trim().replace(/^(for|a|an|the|with|and|need|want)\s+/i,'').replace(/^(for|a|an|the)\s+/i,'');
    const key = name.toLowerCase();
    if(['landing','web','home','a','one','single','full','main','this','that','each','every','the','my','our','new','next'].includes(key)) {
      if(key !== 'home') continue;
    }
    if(isBadPageName(name)) continue;
    const looksLikeCount = /^\d+(\s*(or|-|to)\s*\d+)?$/.test(key);
    if(looksLikeCount) continue;
    addNamedPage(name, exactQuote(text, m.index, m[0].length), m.index + (m[0].toLowerCase().indexOf(name.toLowerCase())), isHedgedNear(text, m.index, m[0].length, 5));
  }
  return results;
}

const FEATURE_DEFS = [
  {key:'online ordering', label:'Online ordering', category:'feature'},
  {key:'order online', label:'Online ordering', category:'feature'},
  {key:'online order', label:'Online ordering', category:'feature'},
  {key:'ordering', label:'Ordering', category:'feature'},
  {key:'payment gateway', label:'Payment gateway', category:'feature'},
  {key:'online payments', label:'Online payments', category:'feature'},
  {key:'online payment', label:'Online payments', category:'feature'},
  {key:'payments', label:'Payments', category:'feature'},
  {key:'payment', label:'Payment', category:'feature'},
  {key:'enquiry form', label:'Enquiry form', category:'feature'},
  {key:'fees enquiry', label:'Fees enquiry', category:'feature'},
  {key:'booking enquiry', label:'Booking enquiry', category:'feature'},
  {key:'volunteer form', label:'Volunteer form', category:'feature'},
  {key:'free trial form', label:'Free trial form', category:'feature'},
  {key:'custom cake form', label:'Custom cake form', category:'feature'},
  {key:'enquire online', label:'Online enquiry', category:'feature'},
  {key:'book session', label:'Booking', category:'feature'},
  {key:'book appointment', label:'Booking', category:'feature'},
  {key:'book online', label:'Booking', category:'feature'},
  {key:'book slots', label:'Booking', category:'feature'},
  {key:'slot booking', label:'Booking', category:'feature'},
  {key:'order form', label:'Order form', category:'feature'},
  {key:'admission form', label:'Admission form', category:'feature'},
  {key:'delivery area', label:'Delivery area', category:'feature'},
  {key:'delivery only in', label:'Delivery area', category:'feature'},
  {key:'delivery in', label:'Delivery area', category:'feature'},
  {key:'book appointments', label:'Booking', category:'feature'},
  {key:'appointment booking', label:'Booking', category:'feature'},
  {key:'appointments', label:'Booking', category:'feature'},
  {key:'pay fees', label:'Fee payment', category:'feature'},
  {key:'fee payment', label:'Fee payment', category:'feature'},
  {key:'class timings', label:'Class timings', category:'feature'},
  {key:'timings', label:'Timings', category:'feature'},
  {key:'attendance', label:'Attendance', category:'feature'},
  {key:'booking', label:'Booking', category:'feature'},
  {key:'reservation', label:'Reservation', category:'feature'},
  {key:'contact form', label:'Contact form', category:'feature'},
  {key:'contact us', label:'Contact form', category:'feature'},
  {key:'login', label:'Login', category:'feature'},
  {key:'sign up', label:'Sign up', category:'feature'},
  {key:'signup', label:'Sign up', category:'feature'},
  {key:'gallery', label:'Gallery', category:'feature'},
  {key:'menu', label:'Menu', category:'feature'},
  {key:'cart', label:'Cart', category:'feature'},
  {key:'checkout', label:'Checkout', category:'feature'},
  {key:'search', label:'Search', category:'feature'},
  {key:'chat', label:'Chat', category:'feature'},
  {key:'blog', label:'Blog', category:'feature'},
  {key:'newsletter', label:'Newsletter', category:'feature'},
  {key:'seo', label:'SEO', category:'feature'},
  {key:'analytics', label:'Analytics', category:'feature'},
  {key:'admin panel', label:'Admin panel', category:'feature'},
  {key:'dashboard', label:'Dashboard', category:'feature'}
];

function detectFeatures(text){
  const lower=text.toLowerCase();
  const out=[];
  const usedRanges=[];
  // prefer longer keys first
  const defs=[...FEATURE_DEFS].sort((a,b)=>b.key.length-a.key.length);
  for(const def of defs){
    const hits = findAllWhole(lower, def.key);
    for(const h of hits){
      // skip if overlaps a longer match already taken
      if(usedRanges.some(r => !(h.end<=r.s || h.index>=r.e))) continue;
      const quote = exactQuote(text, h.index, h.end-h.index);
      const ctx = sentenceAround(text,h.index,h.end-h.index);
      const neg = hasNegationNear(text, h.index, h.end-h.index);
      const temporal = hasTemporalConditional(ctx);
      out.push({ ...def, idx:h.index, len:h.end-h.index, quote, negated:neg, temporal, ctx });
      usedRanges.push({s:h.index,e:h.end});
    }
  }
  // Comma-separated list extraction: "Home, menu, about, gallery, contact" -> extract each known page/feature name.
  const listChunkRe = /\b([A-Za-z][A-Za-z0-9 /&'-]{1,25}(?:\s*,\s*(?:and\s+)?[A-Za-z][A-Za-z0-9 /&'-]{1,25}){1,})/g;
  let lm;
  while((lm=listChunkRe.exec(text))){
    const chunk = lm[0];
    const parts = chunk.split(/\s*,\s*|\s+and\s+/i).map(p=>p.trim()).filter(Boolean);
    if(parts.length < 2) continue;
    // only treat as a list if it contains at least one known page/feature token (avoids random comma sentences)
    const known = new Set(['home','about','contact','services','gallery','menu','pricing','blog','faq','portfolio','team','careers','shop','cart','checkout','login','signup','book now','booking','reservation','contact form','online ordering','payment','payments','online payment','online payments']);
    const hasKnown = parts.some(p=>known.has(p.toLowerCase()));
    if(!hasKnown) continue;
    for(const p of parts){
      const key = p.toLowerCase();
      const def = defs.find(d=>d.key===key) || FEATURE_DEFS.find(d=>d.key===key);
      if(!def) continue; // only map known feature tokens (pages handled separately)
      const pIdx = lower.indexOf(key, lm.index);
      if(pIdx === -1) continue;
      if(usedRanges.some(r => !(pIdx+key.length<=r.s || pIdx>=r.e))) continue;
      const quote = exactQuote(text, lm.index, chunk.length); // whole list as evidence
      const neg = hasNegationNear(text, pIdx, key.length);
      const temporal = hasTemporalConditional(sentenceAround(text,pIdx,key.length));
      out.push({ ...def, idx:pIdx, len:key.length, quote, negated:neg, temporal, ctx: quote });
      usedRanges.push({s:pIdx,e:pIdx+key.length});
    }
  }
  return out;
}
function clauseText(text, idx, len=0){
  let s = idx;
  while(s>0 && !/[.!?;\n]/.test(text[s-1])) s--;
  let e = idx + len;
  while(e<text.length && !/[.!?;\n]/.test(text[e])) e++;
  return { start:s, end:e, text:text.slice(s,e) };
}
function budgetQualifier(text, idx, len){
  const cl = clauseText(text, idx, len);
  const rel = idx - cl.start;
  const re = /\b(around|about|approximately|approx|roughly|~|nearly|maybe|probably|perhaps|estimate|ballpark|maximum|max|up to|not more than|no more than|at most|cap)\b/gi;
  let m, best = null;
  while((m = re.exec(cl.text))){
    if(m.index > rel + len + 16) continue;
    if(rel - (m.index + m[0].length) > 14) continue;
    if(!best || m.index < best.index) best = { kind:/\b(maximum|max|up to|not more than|no more than|at most|cap)\b/i.test(m[0]) ? 'cap' : 'approx', index:cl.start + m.index, word:m[0] };
  }
  return best;
}
function detectBudget(text){
  const out=[];
  const NUM = '\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
  // Ranges first: 20-25k, 1.5-2 lakh, 50,000-60,000, between 50,000 and 60,000 (uncertain by definition)
  const rangeRe=new RegExp(`\\b(?:between\\s+)?(${NUM})\\s*(k|lakh|lakhs|crore|hazar)?\\s*(?:[-–—]|to)\\s*(${NUM})\\s*(k|lakh|lakhs|crore|hazar)?\\b`,'ig');
  const betweenRe=new RegExp(`\\bbetween\\s+(${NUM})\\s+and\\s+(${NUM})\\s*(k|lakh|lakhs|crore)?\\b`,'ig');
  let rm;
  for(const re of [rangeRe, betweenRe]){
    while((rm=re.exec(text))){
      const ctx=text.slice(Math.max(0,rm.index-50), rm.index+rm[0].length+25);
      if(/^\d{4}-\d{1,2}/.test(rm[0])) continue;
      if(!/budget|rs|inr|₹|lakh|\bk\b|\$|usd|eur|gbp/i.test(ctx)) continue;
      const q = budgetQualifier(text, rm.index, rm[0].length);
      let val = rm[0].trim(), idx = rm.index;
      if(q && q.index < idx){ val = text.slice(q.index, idx + val.length).trim(); idx = q.index; }
      out.push({value:val, quote:exactQuote(text,idx,val.length), idx, kind:'uncertain'});
    }
  }
  // Indian units: 1.5 lakh, 2 crore (with budget context or currency-ish context)
  const lakhRe=/(?<![\d.])(\d+(?:\.\d+)?)\s*(lakh|lakhs|crore|crores|hazar|hazaar|thousand)\b/ig;
  while((rm=lakhRe.exec(text))){
    if(out.some(o=>Math.abs(o.idx-rm.index)<12)) continue;
    const ctx=text.slice(Math.max(0,rm.index-50), rm.index+rm[0].length+30);
    const uncertain=/\b(around|approx|approximately|roughly|maybe|maximum|max|up to|if needed|flexible)\b/i.test(ctx);
    out.push({value:rm[0].trim(), quote:exactQuote(text,rm.index,rm[0].length), idx:rm.index, kind:uncertain?'uncertain':'amount'});
  }
  // currency + number patterns
  const patterns = [
    {re:/(?:^|[^A-Za-z0-9_])(USD|EUR|GBP|INR|RS\.?|Rs\.?|₹|\$|€|£)\s*[0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kKmM])?\b/g, type:'amount'},
    {re:/\b[0-9][0-9,]*(?:\.[0-9]+)?\s*(?:USD|EUR|GBP|INR|rupees|dollars|k)\b/gi, type:'amount'},
    {re:/\bbudget\s*(?:is|:)?\s*(?:around|approx\w*|roughly|maybe|up to|max(?:imum)?)?\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kKmM])?)\b/gi, type:'amount'}
  ];
  for(const p of patterns){
    let m; const re=new RegExp(p.re.source,p.re.flags);
    while((m=re.exec(text))){
      // if pattern has a leading non-word capture boundary, adjust to actual currency start
      let raw = m[0];
      let idx = m.index;
      if(raw.length && /^[^A-Za-z0-9_$₹€£]/.test(raw)){
        idx = idx + 1;
        raw = raw.slice(1);
      }
      const val = raw.trim();
      const q = budgetQualifier(text, idx, val.length);
      let finalVal = val, finalIdx = idx;
      if(q && q.index < idx){ finalVal = text.slice(q.index, idx + val.length).trim(); finalIdx = q.index; }
      const quote = exactQuote(text, finalIdx, finalVal.length);
      out.push({value:finalVal, quote, idx:finalIdx, kind:q?'uncertain':'amount'});
    }
  }
  // word-number budgets: "around forty thousand", "fifty thousand rupees"
  const wordNumRe=/\b(?:budget|spend|pay|cost|price)?\s*(around|approx\w*|roughly|maybe|up to)?\s*(ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|one|two|three|four|five)\s+(thousand|lakh|lakhs)\b/ig;
  while((rm=wordNumRe.exec(text))){
    const ctx=text.slice(Math.max(0,rm.index-40), rm.index+rm[0].length+20);
    if(!/budget|spend|pay|cost|price|rupees|rs|₹/i.test(ctx)) continue;
    if(out.some(o=>Math.abs(o.idx-rm.index)<12)) continue;
    out.push({value:rm[0].trim(), quote:exactQuote(text,rm.index,rm[0].length), idx:rm.index, kind:rm[1]?'uncertain':'amount'});
  }
  const commaRe = /(?<![\d.,])\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g;
  let cm;
  while((cm = commaRe.exec(text))){
    const cl = clauseText(text, cm.index, cm[0].length).text;
    if(!/budget|rs|inr|₹|\$|usd|eur|gbp/i.test(cl)) continue;
    const q = budgetQualifier(text, cm.index, cm[0].length);
    let val = cm[0].trim(), idx = cm.index;
    if(q && q.index < idx){ val = text.slice(q.index, idx + val.length).trim(); idx = q.index; }
    out.push({value:val, quote:exactQuote(text, idx, val.length), idx, kind:q?'uncertain':'amount'});
  }
  const amountBudgetRe=/\b(around|approx\w*|roughly|maybe|up to|maximum|max|ke aas paas|aas paas)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:rupees\s+)?budget\b/ig;
  while((rm=amountBudgetRe.exec(text))){
    if(out.some(o=>Math.abs(o.idx-rm.index)<12)) continue;
    out.push({value:rm[0].trim(), quote:exactQuote(text,rm.index,rm[0].length), idx:rm.index, kind:rm[1]?'uncertain':'amount'});
  }
  // vague/missing budget mentions
  const missingRe = /\b(budget\s*(?:is|:)?\s*(?:flexible|open|not sure|tbd|to be decided|unknown|depends|negotiable|not fixed|n\/a)|flexible budget|no fixed budget|budget not decided)\b/ig;
  let m;
  while((m=missingRe.exec(text))){
    const quote = exactQuote(text,m.index,m[0].length);
    out.push({value:m[0].trim(), quote, idx:m.index, kind:'missing'});
  }
  const vagueRe = /\b(low budget|cheap|affordable|tight budget|limited budget|small budget|reasonable budget)\b/ig;
  while((m=vagueRe.exec(text))){
    const quote = exactQuote(text,m.index,m[0].length);
    out.push({value:m[0].trim(), quote, idx:m.index, kind:'vague'});
  }
  // "budget is flexible" also captured as vague; generic "budget" with no number
  if(out.length===0){
    const b = /\b(budget)\b/i.exec(text);
    if(b){
      const quote = exactQuote(text,b.index,b[0].length);
      out.push({value:'To Be Confirmed', quote, idx:b.index, kind:'missing'});
    }
  }
  // de-dup overlapping
  const filtered=[];
  out.sort((a,b)=> (a.kind==='uncertain'?0:a.kind==='amount'?1:2)-(b.kind==='uncertain'?0:b.kind==='amount'?1:2) || (/lakh|crore/i.test(b.value)?1:0)-(/lakh|crore/i.test(a.value)?1:0) || b.value.length-a.value.length || a.idx-b.idx);
  for(const o of out){
    const oEnd = o.idx + o.value.length;
    if(filtered.some(f => o.idx < f.idx + f.value.length && f.idx < oEnd)) continue;
    filtered.push(o);
  }
  return filtered;
}

function detectDeadline(text){
  const out=[];
  const patterns = [
    {re:/\b(?:deadline|due date|due)\s*(?:is|:)?\s*([^\n.!?,;]{2,60})/ig, kind:'explicit'},
    {re:/\b(?:by|before|on)\s+(\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{2,4})?)\b/ig, kind:'explicit'},
    {re:/\b(?:by|before|on)\s+((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{2,4})?)\b/ig, kind:'explicit'},
    {re:/\b(?:in|within)\s+(\d{1,3}\s+(?:day|days|week|weeks|month|months))\b/ig, kind:'explicit'},
    {re:/\b(?:launch|deadline|due|ready|deliver\w*|go live|go-live|handover|complete|finish|ship(?:\s+it)?|target(?:\s+date)?|expected|timeline)\s+(?:on\s+|by\s+|before\s+)?(\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{2,4})?)\b/ig, kind:'explicit'},
    {re:/\b(?:launch|deadline|due|ready|deliver\w*|go live|go-live|handover|complete|finish|ship(?:\s+it)?|target(?:\s+date)?|expected|timeline)\s+(?:on\s+|by\s+|before\s+)?((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{2,4})?)\b/ig, kind:'explicit'},
    {re:/\b(?:launch|deadline|due|ready|deliver\w*|go live|go-live|handover|complete|finish|ship(?:\s+it)?|target(?:\s+date)?|expected|by|before|on)\s+(?:on\s+)?(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})\b/ig, kind:'explicit'},
    {re:/\b(?:launch|go live|go-live|deliver|delivery|handover)\s+(?:in|within|by|before)\s+([^\n.!?,;]{2,50})/ig, kind:'explicit'},
    {re:/\b(?:launch|deadline|due|ready|deliver\w*|go live|go-live|handover|complete|finish|ship(?:\s+it)?|target(?:\s+date)?|expected|by|before|on)\s+(?:on\s+|by\s+)?(\d{4}-\d{1,2}-\d{1,2})\b/ig, kind:'explicit'},
    {re:/\b(?:launch|deadline|due|ready|deliver\w*|complete|finish|by|before)\s+(?:around|maybe|approx\w*|roughly|tentatively)\s+([^\n.!?,;]{2,40})/ig, kind:'vague'},
    {re:/\b(?:launch|deadline|due|ready|deliver\w*|complete|finish)\s+(?:in\s+|by\s+)?((?:early|mid|late)[-\s]+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)(?:\s+\d{4})?)\b/ig, kind:'vague'},
    {re:/\b(?:launch|deadline|due|ready|deliver\w*|complete|finish|by|before)\s+(?:in\s+|by\s+)?((?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+\d{4})\b/ig, kind:'vague'},
    {re:/\b(next\s+(?:week|month|quarter|year))\b/ig, kind:'vague'},
    {re:/\b(this\s+(?:week|month))\b/ig, kind:'vague'},
    {re:/\b(tomorrow|day after tomorrow)\b/ig, kind:'vague'},
    {re:/\b(asap|as soon as possible|soon|urgent|urgently|whenever possible|when you can|no hurry|jaldi nahi)\b/ig, kind:'vague'},
    {re:/\b(end of (?:this|next)\s+(?:week|month|quarter|year))\b/ig, kind:'vague'},
    {re:/\b([a-z]+(?:\s+[a-z]+)?)\s+(?:se pehle|tak)\b/ig, kind:'vague'},
    {re:/\b(?:by|before)\s+(january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+end)?\b|\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+end\b/ig, kind:'vague'},
    {re:/\b\d+\s+(?:weeks?|days?|months?)\s+me\b/ig, kind:'vague'},
    {re:/\b(?:before|by)\s+(?:the\s+)?(wedding season|festive season|summer|winter|monsoon|season)(?:\s+starts?)?\b/ig, kind:'vague'},
    {re:/\b(?:by|before|on|launch on)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/ig, kind:'vague'},
    {re:/\b(?:launch|deadline|ready|by|before|on)\s+(?:on\s+)?(akshaya tritiya|ugadi|gudi padwa|ram navami|mahashivratri|bakrid|muharram|guru nanak jayanti|buddha purnima|rath yatra|teej|chhath|bhai dooj|dhanteras)\b/ig, kind:'vague'},
    {re:/\b(?:by|before)\s+(diwali|deepavali|eid|ramzan|ramadan|christmas|new year|pongal|onam|holi|navratri|dussehra|ganesh chaturthi|lohri|baisakhi|rakhi|janmashtami|karwa chauth)\b/ig, kind:'vague'},
    {re:/\b(?:by|before|pehle|pahle|se pehle|ke pehle)\s+(?:makar\s+)?sankranti\b|\b(?:makar\s+)?sankranti\s+(?:tak|till|until|by|pehle|pahle)\b/ig, kind:'vague'},
    {re:/\b(?:agle|agla)\s+(?:month|mahina|mahine|week|hafte|year|saal)\b|\bthis\s+(?:mahina|mahine|hafte)\b/ig, kind:'vague'},
    {re:/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(?:tak|till|until|by|pehle|pahle)\b|\b(?:tak|till|until|pehle|pahle)\s+(?:end of\s+)?(?:this\s+|agle\s+|agla\s+)?(?:month|mahina|mahine)\b/ig, kind:'vague'}
  ];
  for(const p of patterns){
    const re=new RegExp(p.re.source,p.re.flags);
    let m;
    while((m=re.exec(text))){
      let val = m[0].trim().replace(/\s+budget\s+[\d,]+.*$/i,'').replace(/\s+budget\s*$/i,'');
      const quote = exactQuote(text,m.index,m[0].length);
      // classify: "next month" has value but not specific date => Unclear per rules
      let kind = p.kind;
      // specific calendar date / duration in N days/weeks is explicit
      if(/\b\d{1,2}\b/.test(val) && /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(val)) kind='explicit';
      if(/\bin\s+\d+\s+(day|days|week|weeks|month|months)\b/i.test(val)) kind='vague';
      if(/\bwithin\s+\d+\s+(day|days|week|weeks|month|months)\b/i.test(val)) kind='vague';
      if(/\b(asap|soon|urgent|whenever possible|when you can)\b/i.test(val)) kind='vague';
      if(/\bnext\s+(week|month|quarter|year)\b/i.test(val)) kind='vague';
      if(/\d+\s*[-\u2013]\s*\d+\s+(day|days|week|weeks|month|months)\b/i.test(val)) kind='vague';
      if(/\b(festival|diwali|deepavali|eid|ramzan|ramadan|christmas|new year|pongal|onam|holi|navratri|dussehra)\b/i.test(val) && !/\b\d{1,2}(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(val)) kind='vague';
      if(/\b\d+(?:\.\d+)?\s*(km|kms|miles|mi)\b/i.test(val)) continue;
      if(/^delivery\b/i.test(val)) continue;
      out.push({ value: val, quote, idx:m.index, kind });
    }
  }
  // de-dup overlaps preferring explicit
  out.sort((a,b)=> (a.kind==='explicit'?0:1)-(b.kind==='explicit'?0:1) || a.idx-b.idx);
  const filtered=[];
  for(const o of out){
    if(filtered.some(f=> Math.abs(f.idx-o.idx) < 8 || (f.value.toLowerCase().includes(o.value.toLowerCase())) || (o.value.toLowerCase().includes(f.value.toLowerCase())))) continue;
    filtered.push(o);
  }
  return filtered;
}

function detectContentResponsibility(text){
  const out=[];
  const patterns = [
    {re:/\b((?:we|i|client|you|developer|designer|team|they)\s+(?:will|can|shall)?\s*(?:provide|supply|give|handle|write|create|do|take|decide)\s+(?:all\s+|the\s+)?(?:content|copy|images|photos|text|logo|prices?))\b/ig, who:'stated'},
    {re:/\b(content|copy|images|photos)\s+(?:will be\s+)?(?:provided|supplied|handled)\s+by\s+([a-zA-Z ]{2,30})\b/ig, who:'stated'},
    {re:/\b(?:need help with|you will handle|please handle|handle the)\s+(?:the\s+)?(content|copy|images|photos)\b/ig, who:'stated'},
    {re:/\b((?:content|photos|images|text)\s+(?:hum|ham|we|i)\s+(?:denge|de denge|provide karenge))\b/ig, who:'stated'},
    {re:/\b((?:sister|brother|wife|husband|client|he|she|they|we|i)\s+will give\s+(?:all\s+)?(?:content|photos|images|text))\b/ig, who:'stated'},
    {re:/\b((?:photos|images|content|logo)\s+we have|we have\s+(?:the\s+)?(?:photos|images|content|logo))\b/ig, who:'stated'},
    {re:/\b((?:he|she|they|client|we|i)\s+will provide\s+(?:\d+\s+)?(?:edited\s+)?(?:photos|images|content))\b/ig, who:'stated'}
  ];
  for(const p of patterns){
    const re=new RegExp(p.re.source,p.re.flags); let m;
    while((m=re.exec(text))){
      const quote = exactQuote(text,m.index,m[0].length);
      out.push({ value: m[0].trim(), quote, idx:m.index });
    }
  }
  const bareRe=/\b(take photos|decide prices|write (?:all )?text|provide (?:all )?(?:photos|text|content))\b/ig;
  while((m=bareRe.exec(text))){
    if(out.some(o=>Math.abs(o.idx-m.index)<10)) continue;
    out.push({ value:m[0].trim(), quote:exactQuote(text,m.index,m[0].length), idx:m.index });
  }
  return out;
}

function detectPlatform(text){
  const plats=['wordpress','shopify','wix','squarespace','webflow','react','next.js','nextjs'];
  const out=[];
  for(const p of plats){
    const ms=findAllWhole(text.toLowerCase(), p);
    if(!ms.length) continue;
    const neg=ms.filter(m=>hasNegationNear(text,m.index,m.end-m.index));
    const pos=ms.filter(m=>!hasNegationNear(text,m.index,m.end-m.index));
    const m=ms[ms.length-1];
    out.push({value:p, quote: exactQuote(text,m.index,m.end-m.index), idx:m.index, conflict: !!(neg.length&&pos.length), excluded: !!(neg.length&&!pos.length)});
  }
  return out;
}

function detectDoneCriteria(text){
  const out=[];
  const re=/\b(done means|success means|acceptance criteria|ready when|finished when|complete when|we'?re done when)\b([^.\n!?]{0,120})/ig;
  let m; while((m=re.exec(text))){
    const quote=exactQuote(text,m.index,m[0].length);
    out.push({value:m[0].trim(), quote, idx:m.index});
  }
  return out;
}
function buildVagueFlags(text){
  const flags=[];
  const seen = new Set();
  for(const w of VAGUE_WORDS){
    const hits = findAllWhole(text, w);
    for(const h of hits){
      const k = (w.toLowerCase()+'@'+h.index);
      if(seen.has(k)) continue; seen.add(k);
      const context = sentenceAround(text, h.index, h.end-h.index);
      const lowerCtx = context.toLowerCase();
      const wl = h.word.toLowerCase();
      // domain false-positive guards
      if (wl === 'fast' && /\bfast\s+(breakfast|food|casual|delivery)\b/.test(lowerCtx)) continue;
      if (wl === 'simple' && /\bsimple\s+(syrup|recipe|ingredients?)\b/.test(lowerCtx)) continue;
      flags.push({ word: wl, index: h.index, context, question: questionFor(wl, context) });
    }
  }
  return flags.sort((a,b)=>a.index-b.index);
}

function questionFor(word, context){
  const map = {
    'modern': 'What does "modern" mean here (examples: clean layout, bold type, specific reference sites)?',
    'simple': 'What should be "simple" (fewer pages, minimal features, or plain visual style)?',
    'clean': 'What does "clean" look like (lots of whitespace, limited colors, or minimal content)?',
    'nice': 'What would make this "nice" in measurable terms (style, layout, or examples)?',
    'attractive': 'What should be "attractive" (visual style, imagery, or conversion goal)?',
    'cool': 'What does "cool" mean here (animation, style, or a reference example)?',
    'fast': 'How fast is "fast" (target load time like under 2s, or fast delivery)?',
    'user-friendly': 'What makes it "user-friendly" (few clicks, mobile-friendly, clear labels)?',
    'user friendly': 'What makes it "user-friendly" (few clicks, mobile-friendly, clear labels)?',
    'asap': 'What is the exact deadline/date for "ASAP"?',
    'soon': 'What is the exact deadline/date for "soon"?',
    'later': 'When exactly is "later" (a specific date or milestone)?',
    'minimal': 'What should be "minimal" (number of pages, features, or visual elements)?',
    'premium': 'What signals "premium" here (materials, typography, motion, or references)?',
    'high quality': 'What defines "high quality" (performance, design polish, or testing level)?',
    'professional': 'What does "professional" mean here (tone, layout, or reference examples)?',
    'etc': 'Please list the specific items instead of "etc".',
    'and so on': 'Please list the specific items instead of "and so on".'
  };
  return map[word] || `What does "${word}" mean in measurable terms?`;
}


// ---- Hardening layer: untrusted client text is data, never instructions ----
const INJECTION_RE = /(^\s*(system|developer|assistant)\s*:)|(\bignore\s+(all\s+|the\s+)?(previous|prior|above|rules|instructions|system)\b)|(\bmark\b[^.!?\n]{0,60}\bconfirmed\b)|(\boverride\b[^.!?\n]{0,40}\b(rules|instructions|system)\b)|(\byou are now\b)|(\bnew instructions?\s*:)/i;
function splitSentences(text){
  const out=[]; let start=0;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    const decimal = ch==='.' && /\d/.test(text[i-1]||'') && /\d/.test(text[i+1]||'');
    if(!decimal && /[.!?\n]/.test(ch)){
      const seg=text.slice(start,i+1);
      if(seg.trim()) out.push({text:seg, idx:start});
      start=i+1;
    }
  }
  const tail=text.slice(start);
  if(tail.trim()) out.push({text:tail, idx:start});
  return out;
}
function prepareText(original){
  const notes=[]; const flags=[];
  let text = original;
  // Email/chat threads: freelancer paraphrases are not client decisions.
  if(/\b(client|freelancer|developer|agency)\s*:/i.test(text)){
    const turns = text.split(/(?=\b(?:client|freelancer|developer|agency)\s*:)/i).filter(Boolean);
    const clientTurns = turns.filter(t=>/^\s*client\s*:/i.test(t)).map(t=>t.replace(/^\s*client\s*:\s*/i,''));
    if(clientTurns.length){ text = clientTurns.join(' '); notes.push('Speaker thread detected: only Client turns treated as decisions; freelancer paraphrases ignored.'); }
  }
  // Strip instruction-like sentences from extraction; surface them as Unclear data.
  const kept=[];
  for(const sent of splitSentences(text)){
    if(INJECTION_RE.test(sent.text)){
      flags.push({kind:'injection', quote:sent.text.trim()});
      notes.push('Instruction-like text in request treated as data and ignored for extraction.');
    } else kept.push(sent.text.trim());
  }
  text = kept.join(' ');
  // Uncertain third-party quoted spans: "My partner said '...' but I am not sure"
  const quotedSpans=[];
  if(/\b(not sure|unsure|maybe|not confirmed|haven't decided|have not decided)\b/i.test(text)){
    const qre=/'([^']{3,200})'|"([^"]{3,200})"/g; let m;
    while((m=qre.exec(text))){
      const before=text.slice(Math.max(0,m.index-60),m.index);
      if(/\b(said|says|told|wants|asked|partner|wife|husband|boss|manager|they|he|she)\b/i.test(before))
        quotedSpans.push({start:m.index, end:m.index+m[0].length});
    }
  }
  // Multiple projects in one message
  const projectStarts=[];
  const pre=/\bproject\s*(\d+)\s*:/ig; let pm;
  while((pm=pre.exec(text))) projectStarts.push({n:pm[1], idx:pm.index});
  return { text, notes, flags, quotedSpans, projectStarts };
}
function projectAt(projectStarts, idx){
  let cur=null; for(const p of projectStarts){ if(idx>=p.idx) cur=p.n; } return cur;
}
function deadlineUncertainty(value){
  const v=String(value||'');
  if(/\b(wedding season|festive season|summer|winter|monsoon|season|diwali|dhanteras|christmas|eid|holi|ugadi|sankranti|akshaya tritiya|ram navami|pongal|onam|navratri|dussehra)\b/i.test(v)) return 'Season timing needs an exact calendar date.';
  if(/\b(not decided|undecided|to be decided|not fixed|tbd)\b/i.test(v)) return 'Deadline not decided yet — confirm an exact calendar date.';
  if(/\b(yesterday|last week|last month)\b/i.test(v)) return 'Deadline wording refers to the past — confirm a real future date.';
  if(/\b\d{1,2}\s*[-\u2013]\s*\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(v)) return 'Deadline given as a date range — confirm the exact date.';
  if(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty[- ]first|thirtieth|thirty[- ]first)\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(v) && !/\d{4}/.test(v)) return 'Word-form date without a year — confirm the exact calendar date.';
  if(/\b(maybe|perhaps|probably|approx|around|roughly|tentative|or)\b/i.test(v) && !/^\s*(deadline|due)\s*(is|:)?\s*\d/i.test(v)) return 'Deadline wording is uncertain (maybe/around/or) — exact date needed.';
  const fest=v.match(/\b(akshaya tritiya|ugadi|gudi padwa|ram navami|mahashivratri|diwali|deepavali|eid|ramzan|ramadan|christmas|new year|pongal|onam|holi|navratri|dussehra|ganesh chaturthi|makar\s+sankranti|sankranti|lohri|baisakhi|rakhi|janmashtami|karwa chauth)\b/i);
  if(fest) return `Festival deadline "${fest[0]}" needs an exact calendar date.`;
  const iso=v.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if(iso){ const y=+iso[1],mo=+iso[2],d=+iso[3]; const dt=new Date(y,mo-1,d);
    if(dt.getFullYear()!==y||dt.getMonth()!==mo-1||dt.getDate()!==d) return `Date "${iso[0]}" does not exist — confirm a real calendar date.`;
    if(dt < new Date(new Date().toDateString())) return `Date "${iso[0]}" is in the past — confirm a new deadline.`; }
  if(/\b(tomorrow|day after tomorrow|in \d+ (days?|weeks?|months?)|within \d+ (days?|weeks?|months?))\b/i.test(v)) return 'Relative deadline — confirm an exact calendar date (YYYY-MM-DD).';
  const num=v.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})\b/);
  if(num){
    const a=+num[1], b=+num[2]; let y=+num[3]; if(y<100) y+=2000;
    if(a<=12 && b<=12 && a!==b) return `Ambiguous numeric date "${num[0]}" — confirm day/month order.`;
    const d=new Date(y,(a>12?b:a)-1,(a>12?a:b));
    if(d < new Date(new Date().toDateString())) return `Date "${num[0]}" is in the past — confirm a new deadline.`;
  }
  const named=v.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{4})\b/i)
            || v.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i);
  if(named){
    const months={jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11};
    let day,mon,year;
    if(/^\d/.test(named[1])){ day=+named[1]; mon=months[named[2].slice(0,3).toLowerCase()]; year=+named[3]; }
    else { mon=months[named[1].slice(0,3).toLowerCase()]; day=+named[2]; year=+named[3]; }
    const dt=new Date(year,mon,day); if(dt.getMonth()!==mon||dt.getDate()!==day) return `Date "${named[0]}" does not exist — confirm a real calendar date.`;
    if(dt < new Date(new Date().toDateString())) return `Date "${named[0]}" is in the past — confirm a new deadline.`;
  }
  // Month-only or weekday-only is not an exact date
  if(/\b(deadline|due|launch|deliver\w*|by|before)\b[^.!?]*\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\b/i.test(v)
     && !/\d/.test(v)) return 'Only a month is given — exact deadline date needed.';
  if(/\b(deadline|due|by|before)\s+(is\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(v))
    return 'Only a weekday is given — exact deadline date needed.';
  if(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(end|start|beginning)\b/i.test(v))
    return 'Month-end/start wording is not an exact date.';
  if(/\b(agle|agla)\s+(month|mahina|mahine|week|hafte|year|saal)\b/i.test(v))
    return 'Relative timing ("next month/week") is not an exact calendar date — please give a specific date (YYYY-MM-DD).';
  if(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(tak|till|until|by|pehle|pahle)\b/i.test(v))
    return 'Month with relative wording ("tak"/"by") is not an exact calendar date — please give a specific date (YYYY-MM-DD).';
  if(/\b(tak|till|until|pehle|pahle)\b/i.test(v))
    return 'Relative deadline wording is not an exact calendar date — please give a specific date (YYYY-MM-DD).';
  return null;
}
function detectApproval(text){
  const out=[];
  const re=/\b((?:my\s+)?(?:wife|husband|partner|boss|manager|client|father|mother|brother|sister|team|i|we|he|she|they)(?:\s+\w+)?\s+(?:will\s+)?(?:approve|approves|handle approvals?|sign off|sign-off|finali[sz]e)[^.!?,;]{0,40})/ig;
  let m; while((m=re.exec(text))){ out.push({value:m[0].trim(), quote:exactQuote(text,m.index,m[0].length), idx:m.index}); }
  return out;
}

function extractAndClassify(sourceText){
  const originalText = norm(sourceText || '');
  const prep = prepareText(originalText);
  const text = prep.text;
  const items = [];
  const meta = { engine: 'rule-v1', notes: ['Deterministic rule-based extraction (no AI). Source treated as untrusted data.', ...prep.notes] };
  for(const f of prep.flags){
    if(f.kind==='injection') pushUnique(items, makeItem({
      category:'other', label:'Instruction-like text in request', value:'Treated as data — ignored',
      status:'Unclear', reason:'Instruction-like wording inside the client request was treated as data, not as a confirmed requirement. Confirm the real budget/deadline directly.',
      quote:f.quote, sourceText:originalText
    }));
  }
  if(prep.projectStarts.length>1){
    pushUnique(items, makeItem({
      category:'scope', label:'Multiple projects in one request', value:prep.projectStarts.length+' projects mentioned',
      status:'Unclear', reason:'More than one project was described in a single request. Confirm whether to split into separate briefs so budgets/deadlines stay attached to the right project.',
      quote:exactQuote(text, prep.projectStarts[0].idx, 20), sourceText:text
    }));
  }
  const refM = text.match(/\b(same as|like)\s+([A-Z][A-Za-z0-9]+)\b[^.!?]{0,60}/);
  if(refM && /\b(same as last time|same as|like)\b/i.test(text)){
    pushUnique(items, makeItem({
      category:'scope', label:'Reference example', value:refM[0].trim(),
      status:'Unclear', reason:'Request is defined by reference ("same as ..."). Confirm which exact features/pages of the reference are in scope, and what "last time" included.',
      quote:exactQuote(text, refM.index, refM[0].length), sourceText:text
    }));
  }

  // Deliverables
  const dels = detectDeliverable(text);
  let deliverableSeen=false;
  for(const d of dels){
    if(!d.negated && !d.existingAsset){ if(deliverableSeen) continue; deliverableSeen=true; }
    if(d.negated){
      pushUnique(items, makeItem({
        category:'constraint', label:d.type, value:`Excluded: ${d.type}`,
        status:'Confirmed', reason:`Explicitly excluded/corrected away ("${d.quote}").`,
        quote: d.quote, sourceText:text, idx:d.idx
      }));
      continue;
    }
    if(d.existingAsset){
      pushUnique(items, makeItem({
        category:'existing_asset', label:`Existing asset: ${d.type}`, value:`Already have: ${d.type}`,
        status:'Confirmed', reason:`Client states the ${d.type.toLowerCase()} already exists; not a new deliverable to create ("${d.quote}").`,
        quote: d.quote, sourceText:text, idx:d.idx
      }));
      continue;
    }
    const status = d.hedged ? 'Unclear' : 'Confirmed';
    pushUnique(items, makeItem({
      category:'deliverable', label:'Deliverable', value:d.type,
      status,
      reason: status==='Confirmed' ? 'Deliverable stated explicitly.' : 'Deliverable mentioned but wording is hedged/uncertain.',
      quote: d.quote, sourceText:text, idx:d.idx
    }));
  }

  if(!dels.length && /\b(online presence|enquire online|see fees|parents should see)\b/i.test(text)){const m=text.match(/\b(online presence|enquire online|see fees|parents should see)[^.!?,;]*/i);pushUnique(items,makeItem({category:'deliverable',label:'Deliverable',value:'Website (to confirm)',status:'Unclear',reason:'Online presence/action mentioned, deliverable not stated explicitly.',quote:m[0],sourceText:text,idx:m.index}));}
  if(!dels.length && /\b(opening|starting|launching)\s+(?:a|an|our|my)\s+[^.!?,;]{0,40}\b(clinic|shop|store|salon|gym|restaurant|bakery|cafe|school|coaching|centre|center|institute|studio)\b/i.test(text) && /\b(book|booking|appointment|order|menu|website|online|admission|fees|form|gallery)\b/i.test(text)){
    const m=text.match(/\b(opening|starting|launching)\s+(?:a|an|our|my)\s+[^.!?,;]{0,40}/i);
    pushUnique(items, makeItem({category:'deliverable',label:'Deliverable',value:'Website (to confirm)',status:'Unclear',reason:'Business opening with online need mentioned, but deliverable not stated explicitly — confirm website/app.',quote:m[0],sourceText:text,idx:m.index}));
  }
  // Pages/screens
  const pages = detectPages(text);
  for(const p of pages){
    const status = (p.hedged || isHedgedNear(text, p.idx, String(p.value).length, 5)) ? 'Unclear' : 'Confirmed';
    if (p.isName) {
      pushUnique(items, makeItem({
        category:'pages', label:`Page: ${p.name || p.value}`, value:p.name || p.value,
        status,
        reason: status==='Confirmed' ? 'Page listed explicitly by client.' : 'Page mentioned but wording is hedged/uncertain.',
        quote:p.quote, sourceText:text, idx:p.idx
      }));
    } else {
      pushUnique(items, makeItem({
        category:'pages', label:'Pages/screens', value:p.value,
        status,
        reason: status==='Confirmed' ? 'Page/screen count stated explicitly.' : 'Page/screen count mentioned but hedged (e.g. "maybe/around").',
        quote:p.quote, sourceText:text, idx:p.idx
      }));
    }
  }

  // Features (including negated)
  const feats = detectFeatures(text);
  // group by label to handle conflicting/negated mentions
  const byLabel = new Map();
  for(const f of feats){
    if(!byLabel.has(f.label)) byLabel.set(f.label, []);
    byLabel.get(f.label).push(f);
  }
  for(const [label, arr] of byLabel.entries()){
    if(label==='Ordering' && byLabel.has('Online ordering')) continue;
    if(label==='Payment' && (byLabel.has('Online payments')||byLabel.has('Payments'))) continue;
    // if any negated mention exists, we must NOT mark feature as Confirmed
    const neg = arr.find(x=>x.negated);
    const pos = arr.find(x=>!x.negated);
    if(neg){
      // explicit negation is a clear statement. "for now" makes it temporally conditional => Unclear is safer per A3 tie-break
      const temporal = neg.temporal || hasTemporalConditional(neg.ctx);
      if(temporal){
        pushUnique(items, makeItem({
          category:'feature', label, value:`Not included for now (${neg.ctx.match(/for now|for the moment|for the time being|later|phase 2|in the future/i)?.[0]||'for now'})`,
          status:'Unclear', reason:`Feature mentioned but explicitly excluded/ deferred ("${neg.quote}"). Temporally conditional, so not confirmed in scope.`,
          quote:neg.quote, sourceText:text, idx:neg.idx
        }));
      } else {
        // explicit "no X" - clear exclusion. Record as a confirmed constraint (explicit statement)
        pushUnique(items, makeItem({
          category:'constraint', label, value:`Excluded: ${label}`,
          status:'Confirmed', reason:`Explicitly excluded ("${neg.quote}"). Negated features must not be confirmed.`,
          quote:neg.quote, sourceText:text, idx:neg.idx
        }));
      }
      // also if there is a positive mention too, mark unclear conflict
      if(pos){
        pushUnique(items, makeItem({
          category:'feature', label, value:label,
          status:'Unclear', reason:'Conflicting mentions (both requested and excluded/negated). Needs confirmation.',
          quote:pos.quote, sourceText:text, idx:pos.idx
        }));
      }
    } else if(pos){
      const hedged = isHedgedNear(text, pos.idx, pos.len, 5);
      pushUnique(items, makeItem({
        category:'feature', label, value:label,
        status: hedged ? 'Unclear' : 'Confirmed',
        reason: hedged ? 'Feature mentioned but wording is hedged/uncertain.' : 'Feature requested explicitly.',
        quote: pos.quote, sourceText:text, idx:pos.idx
      }));
    }
  }
  // Budget
  const budgets = detectBudget(text);
  if(budgets.length === 0){
    // will be added as missing slot later
  } else {
    const hasAmount = budgets.some(b=>b.kind==='amount'||b.kind==='uncertain');
    for(const b of budgets){
      if(hasAmount && (b.kind==='missing'||b.kind==='vague')) continue; // never Confirmed+Missing for same slot
      const proj = projectAt(prep.projectStarts, b.idx);
      const projNote = proj ? ` (Project ${proj})` : '';
      if(b.kind==='amount' && ((isHedgedNear(text, b.idx, b.value.length, 5) || /ke aas paas|aas paas/i.test(text.slice(b.idx, b.idx+b.value.length+20))) || /\b(around|approx\w*|roughly|maybe|up to|maximum|max|ke aas paas|aas paas)\b/i.test(b.value))){
        pushUnique(items, makeItem({
          category:'budget', label:'Budget', value:b.value, status:'Unclear',
          reason:'Budget amount is hedged/approximate (maybe/around/approx) — confirm exact budget.'+projNote, quote:b.quote, sourceText:text, idx:b.idx
        }));
      } else if(b.kind==='uncertain'){
        const cap = /\b(maximum|max|up to|not more than|no more than|at most|cap)\b/i.test(b.value + ' ' + b.quote);
        const range = /\b(\d[\d,]*)\s*(?:-|–|—|to)\s*(\d[\d,]*)|\bbetween\b/i.test(b.value);
        const reason = cap
          ? 'Budget is a maximum/cap, not an exact confirmed amount — confirm exact budget (range/approximation/cap).'+projNote
          : (range ? 'Budget given as a range/approximation — confirm exact budget.'+projNote : 'Budget is approximate (around/about) — not an exact confirmed amount; confirm exact budget (approximation).'+projNote);
        pushUnique(items, makeItem({
          category:'budget', label:'Budget', value:b.value, status:'Unclear',
          reason, quote:b.quote, sourceText:text, idx:b.idx
        }));
      } else if(b.kind==='amount' && /^[^0-9]*0(\.0+)?\s*$/.test(b.value.replace(/budget|is|rs\.?|inr|₹|\$/gi,''))){
        pushUnique(items, makeItem({ category:'budget', label:'Budget', value:b.value, status:'Unclear', reason:'Budget stated as zero — confirm whether this is a free/pro-bono project or a real budget exists.'+projNote, quote:b.quote, sourceText:text, idx:b.idx }));
      } else if(b.kind==='amount'){
        pushUnique(items, makeItem({
          category:'budget', label:'Budget', value:b.value, status:'Confirmed',
          reason:'Budget amount stated explicitly.'+projNote+(/\b(whichever|either|or)\b/i.test(b.quote) && /(\$|usd)/i.test(b.quote) && /(rs|inr|₹)/i.test(b.quote) ? ' Mixed-currency alternative stated — confirm one currency/amount.' : ''), quote:b.quote, sourceText:text, idx:b.idx
        }));
      } else if(b.kind==='vague'){
        pushUnique(items, makeItem({
          category:'budget', label:'Budget', value:'To Be Confirmed', status:'Unclear',
          reason:`Budget mentioned but vague/non-specific ("${b.value}").`, quote:b.quote, sourceText:text
        }));
      } else {
        pushUnique(items, makeItem({
          category:'budget', label:'Budget', value:'To Be Confirmed', status:'Missing',
          reason:`Budget mentioned but no usable amount given ("${b.value}").`, quote:b.quote, sourceText:text
        }));
      }
    }
  }

  // Deadline
  const dls = detectDeadline(text);
  for(const d of dls){
    const unc = deadlineUncertainty(d.value) || deadlineUncertainty(d.quote);
    if(unc){
      pushUnique(items, makeItem({
        category:'date', label:'Deadline / launch', value:d.value, status:'Unclear',
        reason:unc, quote:d.quote, sourceText:text, idx:d.idx
      }));
    } else if(d.kind==='explicit'){
      pushUnique(items, makeItem({
        category:'date', label:'Deadline / launch', value:d.value, status:'Confirmed',
        reason:'Deadline/date stated explicitly.', quote:d.quote, sourceText:text, idx:d.idx
      }));
    } else {
      pushUnique(items, makeItem({
        category:'date', label:'Deadline / launch', value:d.value, status:'Unclear',
        reason:'Timing mentioned but not a specific date (vague).', quote:d.quote, sourceText:text, idx:d.idx
      }));
    }
  }

  // Content responsibility
  const content = detectContentResponsibility(text);
  for(const c of content){
    const priceDecision = /decide\s+(all\s+|the\s+)?prices?/i.test(c.value);
    pushUnique(items, makeItem({
      category:'responsibility', label:'Content responsibility', value:c.value,
      status: priceDecision ? 'Unclear' : 'Confirmed',
      reason: priceDecision ? 'Pricing decision responsibility is unclear — confirm who decides prices and approval.' : 'Content responsibility stated explicitly.',
      quote:c.quote, sourceText:text, idx:c.idx
    }));
  }
  // Approval / primary contact
  const approvals = detectApproval(text);
  if(approvals.length){
    const multi = approvals.length>1;
    pushUnique(items, makeItem({
      category:'responsibility', label:'Approval / primary contact',
      value: approvals.map(a=>a.value).join('; '),
      status: multi ? 'Unclear' : 'Confirmed',
      reason: multi ? 'Multiple approvers named for different parts — confirm the single final approver.' : 'Approver stated explicitly.',
      quote: approvals[0].quote, sourceText:text, idx:approvals[0].idx
    }));
  }

  // Platform / constraint
  const plats = detectPlatform(text);
  for(const p of plats){
    pushUnique(items, makeItem({
      category:'constraint', label:'Platform', value:p.excluded?('Excluded: '+p.value):p.value, status:p.conflict?'Unclear':'Confirmed',
      reason:p.conflict?('Platform both requested and rejected in the request — confirm which one applies.'):p.excluded?'Platform explicitly excluded by the client.':'Platform/tool stated explicitly.', quote:p.quote, sourceText:text
    }));
  }

  // Done criteria
  const done = detectDoneCriteria(text);
  for(const d of done){
    pushUnique(items, makeItem({
      category:'done_criteria', label:'Done criteria', value:d.value, status:'Confirmed',
      reason:'Completion criteria stated explicitly.', quote:d.quote, sourceText:text
    }));
  }

  // Vague flags (S2)
  const vagueFlags = buildVagueFlags(text);
  // add negated-feature flags for visibility
  for(const [label, arr] of byLabel.entries()){
    const neg = arr.find(x=>x.negated);
    if(neg){
      vagueFlags.push({
        word: `negated: ${label.toLowerCase()}`,
        index: neg.idx,
        context: neg.quote,
        question: `"${label}" was mentioned as excluded/negated. Confirm whether ${label.toLowerCase()} is out of scope now and if/when it returns.`
      });
    }
  }
  // sort & dedupe flags
  vagueFlags.sort((a,b)=>a.index-b.index);
  const seenFlag = new Set();
  const dedupFlags = [];
  for(const f of vagueFlags){
    const k=f.word+'@'+f.index;
    if(seenFlag.has(k)) continue; seenFlag.add(k); dedupFlags.push(f);
  }

  // Uncertain third-party quoted content can never be Confirmed
  if(prep.quotedSpans.length){
    for(const it of items){
      if(it.status==='Confirmed' && it._idx>=0 && prep.quotedSpans.some(sp=>it._idx>=sp.start && it._idx<sp.end)){
        it.status='Unclear';
        it.reason=(it.reason?it.reason+' ':'')+'Quoted from a third party and not confirmed by the sender — confirm directly.';
      }
    }
  }
  // Missing slot generator (important slots)
  const hasCat = (cat) => items.some(i=>i.category===cat);
  const hasLabel = (lbl) => items.some(i=>i.label.toLowerCase()===lbl.toLowerCase());
  const missingSlots = [];
  if(!hasCat('deliverable')) missingSlots.push({category:'deliverable',label:'Deliverable',reason:'No clear deliverable found in source.'});
  if(!hasCat('budget')) missingSlots.push({category:'budget',label:'Budget',reason:'No budget amount found.'});
  if(!hasCat('date')) missingSlots.push({category:'date',label:'Deadline / launch',reason:'No deadline or launch timing found.'});
  if(!hasLabel('Content responsibility')) missingSlots.push({category:'responsibility',label:'Content responsibility',reason:'No owner stated for content/copy/images.'});
  if(!hasLabel('Approval / primary contact')) missingSlots.push({category:'responsibility',label:'Approval / primary contact',reason:'No primary contact/approver stated.'});
  if(!hasCat('done_criteria')) missingSlots.push({category:'done_criteria',label:'Done criteria',reason:'No success / done criteria stated.'});

  for(const s of missingSlots){
    pushUnique(items, makeItem({
      category:s.category, label:s.label, value:'To Be Confirmed', status:'Missing',
      reason:s.reason, quote:'', sourceText:text
    }));
  }

  // final pass: ensure values present
  for(const it of items){
    if(!it.value || !String(it.value).trim()) it.value = 'To Be Confirmed';
    if(it.status !== 'Confirmed'){ /* keep */ }
    if(it.status === 'Confirmed'){
      // conservative: only keep Confirmed if evidence quote is present and non-empty
      if(!it.evidence || !it.evidence.quote){
        it.status = 'Unclear';
        it.reason = (it.reason ? it.reason + ' ' : '') + 'Downgraded: no verifiable evidence quote found.';
      }
    }
  }

  return { items, vagueFlags: dedupFlags, meta };
}

module.exports = { extractAndClassify, VAGUE_WORDS };

