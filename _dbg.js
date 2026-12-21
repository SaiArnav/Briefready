const s='5 pages bakery website by 10 Jan 2027. Budget Rs 40000. Home, menu, about, gallery, contact. We will provide photos and text. Online booking form needed.';
function escRe(s){ return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); }
function wholeWordRe(word){ const w = escRe(word).replace(/\s+/g,'\\s+'); return new RegExp('(^|[^A-Za-z0-9_])('+w+')(?=[^A-Za-z0-9_]|$)','i'); }
function hasWhole(text, word){ return wholeWordRe(word).test(text); }
function isHedgedNear(sourceText, matchIndex, matchLen, windowBefore=30, windowAfter=15){
  let sidx = Math.max(0, matchIndex - windowBefore);
  for(let i=matchIndex-1;i>=sidx;i--){ if(/[.!?;\n]/.test(sourceText[i])) { sidx = i+1; break; } }
  const before = sourceText.slice(sidx, matchIndex);
  const comma = before.lastIndexOf(',');
  if(comma !== -1 && (matchIndex - (sidx+comma+1)) > 20) sidx = sidx + comma + 1;
  let e = Math.min(sourceText.length, matchIndex + matchLen + windowAfter);
  for(let i=matchIndex+matchLen;i<e;i++){ if(/[.!?;\n]/.test(sourceText[i])) { e = i; break; } }
  const t = sourceText.slice(sidx,e).toLowerCase();
  const localHedges = ['maybe','perhaps','possibly','might','around','about','roughly','approximately','approx','or so','sort of','kind of','probably','i think','i guess','not sure','tbd','up to'];
  const found = localHedges.filter(h => hasWhole(t,h) || (h.includes(' ') && t.includes(h)));
  return {found, window:t};
}
for(const name of ['5 pages','menu','gallery']){
  const idx=s.toLowerCase().indexOf(name);
  console.log(name, idx, JSON.stringify(isHedgedNear(s,idx,name.length,40,10)));
}
