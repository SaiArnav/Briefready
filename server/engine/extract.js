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

function hasNegationNear(text, matchIndex){
  // look back 60 chars for a negation word boundary
  const start = Math.max(0, matchIndex - 60);
  const before = text.slice(start, matchIndex).toLowerCase();
  return NEGATIONS.some(n => {
    const re = new RegExp(`(^|[^a-z0-9_])${escRe(n)}(?=[^a-z0-9_]|$)`,'i');
    return re.test(before);
  });
}

function wordsBetween(text){
  const m = text.trim().match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)?/g);
  return m ? m.length : 0;
}
function isHedgeUse(h, before, after, between, direction){
  const hl = h.toLowerCase();
  // "about/around/roughly/approximately/approx" are hedge only when indicating quantity (e.g. "about 5 pages", "around $500").
  // Avoid false positive when "about" is a page name in a list.
  if (['about','around','roughly','approximately','approx'].includes(hl)) {
    const ctx = (between + ' ' + (direction==='before' ? after : before)).toLowerCase();
    if (!/(\d|rs\.?|usd|inr|eur|gbp|pages?|screens?|days?|weeks?|months?|[$???])/i.test(ctx)) return false;
  }
  return true;
}
function isHedgedNear(sourceText, matchIndex, matchLen, maxWords=5){
  // Only hedge if in SAME clause/sentence and within maxWords words of the match. Never across sentence boundary.
  let s = Math.max(0, matchIndex - 80);
  for(let i=matchIndex-1;i>=s;i--){ if(/[.!?;\n]/.test(sourceText[i])) { s = i+1; break; } }
  let e = Math.min(sourceText.length, matchIndex + matchLen + 80);
  for(let i=matchIndex+matchLen;i<e;i++){ if(/[.!?;\n]/.test(sourceText[i])) { e = i; break; } }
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

function makeItem({category,label,value,status,reason,quote,sourceText}){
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
  return { id: uid('it'), category, label, value: value || 'To Be Confirmed', status, reason, evidence, source: 'rule' };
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
    {key:'logo', label:'Deliverable', val:'Logo'},
    {key:'branding', label:'Deliverable', val:'Branding'},
    {key:'ecommerce', label:'Deliverable', val:'E-commerce site'},
    {key:'e-commerce', label:'Deliverable', val:'E-commerce site'},
    {key:'online store', label:'Deliverable', val:'Online store'},
    {key:'shopify', label:'Deliverable', val:'Shopify store'}
  ];
  const found=[];
  for(const ty of types){
    const m = findAllWhole(lower, ty.key)[0];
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
    if((f.key==='website'||f.key==='web site') && picked.some(p=>p.key==='website'||p.key==='web site')) continue;
    picked.push(f);
  }
  return picked.map(p => ({ type:p.val, quote: exactQuote(text,p.idx,p.len), idx:p.idx, hedged: isHedgedNear(text,p.idx,p.len,5) }));
}

function detectPages(text){
  const results=[];
  const re = /\b(\d{1,3})\s*(?:[- ]?(?:page|pages|screen|screens|section|sections))\b/ig;
  let m;
  while((m=re.exec(text))){
    const quote = exactQuote(text, m.index, m[0].length);
    // Hedge only if in same clause within 5 words of the number/pages phrase (never across sentence boundary).
    const hedged = isHedgedNear(text, m.index, m[0].length, 5);
    results.push({ value: m[1] + ' ' + ( /screen/i.test(m[0]) ? (parseInt(m[1],10)===1?'screen':'screens') : (parseInt(m[1],10)===1?'page':'pages') ), quote, idx:m.index, hedged });
  }
  // Extract page names from comma lists near "pages/website/site" (e.g. "Home, menu, about, gallery, contact")
  const listRe = /\b((?:home|about|contact|services|gallery|menu|pricing|blog|faq|portfolio|team|careers|shop|cart|checkout|login|signup|sign up|book now|booking|reservations?|testimonials?|reviews?)\s*(?:,\s*(?:and\s+)?(?:home|about|contact|services|gallery|menu|pricing|blog|faq|portfolio|team|careers|shop|cart|checkout|login|signup|sign up|book now|booking|reservations?|testimonials?|reviews?|[A-Za-z][A-Za-z0-9 /&'-]{1,25}))+)/ig;
  let lm;
  while((lm=listRe.exec(text))){
    const chunk = lm[0];
    const parts = chunk.split(/\s*,\s*|\s+and\s+/i).map(p=>p.trim()).filter(Boolean);
    for(const p of parts){
      if(!/^[A-Za-z][A-Za-z0-9 /&'-]{1,30}$/.test(p)) continue;
      const pIdx = text.toLowerCase().indexOf(p.toLowerCase(), lm.index);
      if(pIdx === -1) continue;
      if(results.some(r=>r.name && r.name.toLowerCase()===p.toLowerCase())) continue;
      const hedged = isHedgedNear(text, pIdx, p.length, 5);
      results.push({ value: p, name: p, quote: exactQuote(text, lm.index, chunk.length), idx: pIdx, hedged, isName:true });
    }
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
      const neg = hasNegationNear(text, h.index);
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
      const neg = hasNegationNear(text, pIdx);
      const temporal = hasTemporalConditional(sentenceAround(text,pIdx,key.length));
      out.push({ ...def, idx:pIdx, len:key.length, quote, negated:neg, temporal, ctx: quote });
      usedRanges.push({s:pIdx,e:pIdx+key.length});
    }
  }
  return out;
}
function detectBudget(text){
  const out=[];
  // currency + number patterns
  const patterns = [
    {re:/(?:^|[^A-Za-z0-9_])(USD|EUR|GBP|INR|RS\.?|Rs\.?|₹|\$|€|£)\s*[0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kKmM])?\b/g, type:'amount'},
    {re:/\b[0-9][0-9,]*(?:\.[0-9]+)?\s*(?:USD|EUR|GBP|INR|rupees|dollars|k)\b/gi, type:'amount'},
    {re:/\bbudget\s*(?:is|:)?\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kKmM])?)\b/gi, type:'amount'}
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
      const quote = exactQuote(text, idx, val.length);
      out.push({value:val, quote, idx, kind:'amount'});
    }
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
  out.sort((a,b)=> (a.kind==='amount'?0:1)-(b.kind==='amount'?0:1) || a.idx-b.idx);
  for(const o of out){
    if(filtered.some(f=> Math.abs(f.idx-o.idx) < 10)) continue;
    filtered.push(o);
  }
  return filtered;
}

function detectDeadline(text){
  const out=[];
  const patterns = [
    {re:/\b(?:deadline|due date|due)\s*(?:is|:)?\s*([^\n.!?]{2,60})/ig, kind:'explicit'},
    {re:/\b(?:by|before|on)\s+(\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{2,4})?)\b/ig, kind:'explicit'},
    {re:/\b(?:by|before|on)\s+((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{2,4})?)\b/ig, kind:'explicit'},
    {re:/\b(?:in|within)\s+(\d{1,3}\s+(?:day|days|week|weeks|month|months))\b/ig, kind:'explicit'},
    {re:/\b(?:launch|go live|go-live|deliver|delivery|handover)\s+(?:in|within|by|before)\s+([^\n.!?]{2,50})/ig, kind:'explicit'},
    {re:/\b(next\s+(?:week|month|quarter|year))\b/ig, kind:'vague'},
    {re:/\b(this\s+(?:week|month))\b/ig, kind:'vague'},
    {re:/\b(asap|as soon as possible|soon|urgent|urgently|whenever possible|when you can)\b/ig, kind:'vague'},
    {re:/\b(end of (?:this|next)\s+(?:week|month|quarter|year))\b/ig, kind:'vague'}
  ];
  for(const p of patterns){
    const re=new RegExp(p.re.source,p.re.flags);
    let m;
    while((m=re.exec(text))){
      const val = m[0].trim();
      const quote = exactQuote(text,m.index,m[0].length);
      // classify: "next month" has value but not specific date => Unclear per rules
      let kind = p.kind;
      // specific calendar date / duration in N days/weeks is explicit
      if(/\b\d{1,2}\b/.test(val) && /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(val)) kind='explicit';
      if(/\bin\s+\d+\s+(day|days|week|weeks|month|months)\b/i.test(val)) kind='explicit';
      if(/\bwithin\s+\d+\s+(day|days|week|weeks|month|months)\b/i.test(val)) kind='explicit';
      if(/\b(asap|soon|urgent|whenever possible|when you can)\b/i.test(val)) kind='vague';
      if(/\bnext\s+(week|month|quarter|year)\b/i.test(val)) kind='vague';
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
    {re:/\b((?:we|i|client|you|developer|designer|team|they)\s+(?:will|can|shall)?\s*(?:provide|supply|give|handle|write|create|do)\s+(?:the\s+)?(?:content|copy|images|photos|text|logo))\b/ig, who:'stated'},
    {re:/\b(content|copy|images|photos)\s+(?:will be\s+)?(?:provided|supplied|handled)\s+by\s+([a-zA-Z ]{2,30})\b/ig, who:'stated'},
    {re:/\b(?:need help with|you will handle|please handle|handle the)\s+(?:the\s+)?(content|copy|images|photos)\b/ig, who:'stated'}
  ];
  for(const p of patterns){
    const re=new RegExp(p.re.source,p.re.flags); let m;
    while((m=re.exec(text))){
      const quote = exactQuote(text,m.index,m[0].length);
      out.push({ value: m[0].trim(), quote, idx:m.index });
    }
  }
  return out;
}

function detectPlatform(text){
  const plats=['wordpress','shopify','wix','squarespace','webflow','react','next.js','nextjs'];
  const out=[];
  for(const p of plats){
    const m=findAllWhole(text.toLowerCase(), p)[0];
    if(m){ out.push({value:p, quote: exactQuote(text,m.index,m.end-m.index), idx:m.index}); }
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

function extractAndClassify(sourceText){
  const text = norm(sourceText || '');
  const items = [];
  const meta = { engine: 'rule-v1', notes: ['Deterministic rule-based extraction (no AI). Source treated as untrusted data.'] };

  // Deliverables
  const dels = detectDeliverable(text);
  for(const d of dels){
    const status = d.hedged ? 'Unclear' : 'Confirmed';
    pushUnique(items, makeItem({
      category:'deliverable', label:'Deliverable', value:d.type,
      status,
      reason: status==='Confirmed' ? 'Deliverable stated explicitly.' : 'Deliverable mentioned but wording is hedged/uncertain.',
      quote: d.quote, sourceText:text
    }));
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
        quote:p.quote, sourceText:text
      }));
    } else {
      pushUnique(items, makeItem({
        category:'pages', label:'Pages/screens', value:p.value,
        status,
        reason: status==='Confirmed' ? 'Page/screen count stated explicitly.' : 'Page/screen count mentioned but hedged (e.g. "maybe/around").',
        quote:p.quote, sourceText:text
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
          quote:neg.quote, sourceText:text
        }));
      } else {
        // explicit "no X" - clear exclusion. Record as a confirmed constraint (explicit statement)
        pushUnique(items, makeItem({
          category:'constraint', label, value:`Excluded: ${label}`,
          status:'Confirmed', reason:`Explicitly excluded ("${neg.quote}"). Negated features must not be confirmed.`,
          quote:neg.quote, sourceText:text
        }));
      }
      // also if there is a positive mention too, mark unclear conflict
      if(pos){
        pushUnique(items, makeItem({
          category:'feature', label, value:label,
          status:'Unclear', reason:'Conflicting mentions (both requested and excluded/negated). Needs confirmation.',
          quote:pos.quote, sourceText:text
        }));
      }
    } else if(pos){
      const hedged = isHedgedNear(text, pos.idx, pos.len, 5);
      pushUnique(items, makeItem({
        category:'feature', label, value:label,
        status: hedged ? 'Unclear' : 'Confirmed',
        reason: hedged ? 'Feature mentioned but wording is hedged/uncertain.' : 'Feature requested explicitly.',
        quote: pos.quote, sourceText:text
      }));
    }
  }
  // Budget
  const budgets = detectBudget(text);
  if(budgets.length === 0){
    // will be added as missing slot later
  } else {
    for(const b of budgets){
      if(b.kind==='amount'){
        pushUnique(items, makeItem({
          category:'budget', label:'Budget', value:b.value, status:'Confirmed',
          reason:'Budget amount stated explicitly.', quote:b.quote, sourceText:text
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
    if(d.kind==='explicit'){
      pushUnique(items, makeItem({
        category:'date', label:'Deadline / launch', value:d.value, status:'Confirmed',
        reason:'Deadline/date stated explicitly.', quote:d.quote, sourceText:text
      }));
    } else {
      pushUnique(items, makeItem({
        category:'date', label:'Deadline / launch', value:d.value, status:'Unclear',
        reason:'Timing mentioned but not a specific date (vague).', quote:d.quote, sourceText:text
      }));
    }
  }

  // Content responsibility
  const content = detectContentResponsibility(text);
  for(const c of content){
    pushUnique(items, makeItem({
      category:'responsibility', label:'Content responsibility', value:c.value, status:'Confirmed',
      reason:'Content responsibility stated explicitly.', quote:c.quote, sourceText:text
    }));
  }

  // Platform / constraint
  const plats = detectPlatform(text);
  for(const p of plats){
    pushUnique(items, makeItem({
      category:'constraint', label:'Platform', value:p.value, status:'Confirmed',
      reason:'Platform/tool stated explicitly.', quote:p.quote, sourceText:text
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

  // Missing slot generator (important slots)
  const hasCat = (cat) => items.some(i=>i.category===cat);
  const hasLabel = (lbl) => items.some(i=>i.label.toLowerCase()===lbl.toLowerCase());
  const missingSlots = [];
  if(!hasCat('deliverable')) missingSlots.push({category:'deliverable',label:'Deliverable',reason:'No clear deliverable found in source.'});
  if(!hasCat('budget')) missingSlots.push({category:'budget',label:'Budget',reason:'No budget amount found.'});
  if(!hasCat('date')) missingSlots.push({category:'date',label:'Deadline / launch',reason:'No deadline or launch timing found.'});
  if(!hasCat('responsibility') && !hasLabel('Content responsibility')) missingSlots.push({category:'responsibility',label:'Content responsibility',reason:'No owner stated for content/copy/images.'});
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
