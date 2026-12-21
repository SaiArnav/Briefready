/**
 * Shared schema.
 * Item: { id, category, label, value, status, reason, evidence: { quote, start, end, match, verified }, source }
 * status: "Confirmed" | "Unclear" | "Missing"
 * category: deliverable|pages|feature|content|constraint|date|budget|responsibility|done_criteria|other
 */
function uid(prefix='i'){ return prefix+'_'+Math.random().toString(36).slice(2,9); }
function norm(s){ return (s||'').replace(/\r\n/g,'\n'); }
module.exports = { uid, norm };
