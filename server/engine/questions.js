const { uid } = require('./util');

const normQ = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function tierFor(item) {
  const hay = `${item.category || ''} ${item.label || ''} ${item.value || ''}`.toLowerCase();
  if (/\b(deadline|launch|due|date|timeline|delivery date|go.?live|milestone)\b/.test(hay) || item.category === 'date') return 1;
  if (/\b(budget|cost|price|pricing|payment|pay|invoice|fee|rate)\b/.test(hay) || item.category === 'budget') return 1;
  if (item.category === 'deliverable' || item.category === 'pages' || item.category === 'feature' || item.category === 'scope') return 2;
  if (/\b(scope|deliverable|page|feature|revision|include)\b/.test(hay)) return 2;
  if (item.category === 'content' || item.category === 'responsibility' || item.category === 'done_criteria') return 3;
  if (/\b(content|copy|image|photo|asset|responsib|owner|who will|approve|sign.?off|done|acceptance)\b/.test(hay)) return 3;
  return 4;
}
function tierLabel(t) { return ({ 1: 'deadline/budget', 2: 'scope/contradiction', 3: 'content/responsibility', 4: 'other' })[t] || 'other'; }

function textForItem(item) {
  const label = (item.label || item.category || 'this detail').trim();
  const cat = (item.category || '').toLowerCase();
  const l = label.toLowerCase();
  if (/\b(launch|deadline|due|go.?live|delivery date)\b/.test(l) || cat === 'date')
    return `What is the confirmed launch/deadline date for this project? Please give a specific calendar date (YYYY-MM-DD).`;
  if (/\b(budget|cost|price range|ballpark)\b/.test(l) || cat === 'budget')
    return `What is the confirmed budget (or budget range) for this project?`;
  if (/\b(payment|pay|invoice|milestone payment|deposit)\b/.test(l))
    return `What are the payment terms (e.g., deposit, milestones, and due dates)?`;
  if (/\b(content|copy|who.*(provide|supply)|content owner)\b/.test(l) || (cat === 'content' && /owner|responsib|provide|who/.test(l)))
    return `Who will provide the website content (copy, images/assets), and by when?`;
  if (cat === 'responsibility' || /\b(responsib|owner|who will|point of contact)\b/.test(l))
    return `Who is responsible for ${label}? Please confirm the owner.`;
  if (/\b(page|pages)\b/.test(l) || cat === 'pages')
    return `Which pages are in scope? Please confirm the full page list.`;
  if (/\b(deliverable|scope)\b/.test(l) || cat === 'deliverable')
    return `What are the exact deliverables in scope? Please confirm the deliverable list.`;
  if (/\b(feature|function)\b/.test(l) || cat === 'feature')
    return `Which features are required for ${label}? Please confirm what's included vs. excluded.`;
  if (/\b(done|acceptance|sign.?off|complete)\b/.test(l) || cat === 'done_criteria')
    return `What are the acceptance/done criteria for this project? How will sign-off be confirmed?`;
  if (/\b(revision|round)\b/.test(l))
    return `How many revision rounds are included, and what counts as a revision?`;
  if (item.status === 'Missing')
    return `Could you confirm ${label}? This was not specified in the brief.`;
  const val = item.value ? ` (brief states: "${String(item.value).slice(0, 80)}")` : '';
  return `Could you clarify ${label}${val}? The current brief is unclear.`;
}

function becauseForItem(item) {
  return item.reason || (item.status === 'Missing' ? 'Not specified in the brief.' : 'Marked unclear in the brief.');
}

function qFromItem(item) {
  const sourceType = item.status === 'Missing' ? 'missing' : 'unclear';
  const priority = tierFor(item);
  const reason = becauseForItem(item);
  return {
    id: uid('q'),
    priority,
    priorityLabel: tierLabel(priority),
    text: textForItem(item),
    because: reason,
    reason,
    sourceIds: [item.id].filter(Boolean),
    sourceItemId: item.id || null,
    sourceType,
  };
}

function qFromContradiction(c) {
  const ids = [].concat(c.itemIds || c.sourceIds || c.ids || (c.items || []).map((x) => x && x.id).filter(Boolean)).filter(Boolean);
  const a = c.a || c.itemA || c.left || (c.items && c.items[0]) || {};
  const b = c.b || c.itemB || c.right || (c.items && c.items[1]) || {};
  const labelA = a.label || a.category || 'one detail';
  const va = a.value != null ? String(a.value) : (c.valueA || '');
  const vb = b.value != null ? String(b.value) : (c.valueB || '');
  const desc = (c.description || c.reason || c.message || '').replace(/\s+/g, ' ').trim();
  let text;
  if (desc) {
    text = `The brief contains conflicting information: ${desc} Please confirm which is correct.`;
  } else if (va && vb && va !== vb) {
    text = `The brief gives conflicting information for ${labelA}: "${va}" vs "${vb}". Which one is correct?`;
  } else {
    text = `The brief contains conflicting information about ${labelA}. Please confirm which is correct.`;
  }
  const reason = desc || `Conflicting values found for ${labelA}.`;
  return {
    id: uid('q'),
    priority: 2,
    priorityLabel: tierLabel(2),
    text,
    because: reason,
    reason,
    sourceIds: ids,
    sourceItemId: ids[0] || c.id || null,
    sourceType: 'contradiction',
  };
}

function qFromVague(v) {
  const term = String(v.term || v.value || v.word || 'this term').trim();
  const label = v.label || v.category || 'the requirement';
  const ids = [v.itemId || v.sourceItemId || v.id].filter(Boolean);
  const quote = v.quote || (v.evidence && v.evidence.quote) || '';
  const prio = tierFor({ category: v.category || '', label, value: term }) === 1 ? 1 : 3;
  const reason = quote
    ? `Vague term "${term}" used: "${String(quote).slice(0, 120)}". Needs a concrete definition.`
    : `Vague term "${term}" needs a concrete definition.`;
  return {
    id: uid('q'),
    priority: prio,
    priorityLabel: tierLabel(prio),
    text: `When you say "${term}"${label && label !== 'the requirement' ? ` for ${label}` : ''}, what do you mean specifically? Please share 2-3 reference examples or describe the concrete outcome you expect.`,
    because: reason,
    reason,
    sourceIds: ids,
    sourceItemId: ids[0] || null,
    sourceType: 'vague',
  };
}

function dedupe(questions) {
  const seen = new Set();
  const out = [];
  for (const q of questions) {
    const key = normQ(q.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}

function sortQuestions(questions) {
  const rank = { missing: 0, unclear: 1, contradiction: 2, vague: 3 };
  return questions.slice().sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    const ra = rank[a.sourceType] ?? 9;
    const rb = rank[b.sourceType] ?? 9;
    if (ra !== rb) return ra - rb;
    return 0;
  });
}

function buildMessage(questions) {
  const intro = "Hi [Client Name],\n\nThank you for sharing the brief. Before we proceed, could you please confirm the following points so we can align on scope and avoid rework:";
  const lines = questions.map((q, i) => `${i + 1}. ${q.text}`);
  const outro = "Once you confirm these details, we'll be able to move forward with confidence.\n\nBest regards,\n[Your Name]";
  if (lines.length === 0) {
    return `${intro}\n\n(No clarification questions at this time.)\n\n${outro}`;
  }
  return `${intro}\n\n${lines.join('\n')}\n\n${outro}`;
}

/**
 * Build prioritized clarification questions from Unclear/Missing items and contradictions.
 * @param {Array} items - extracted items ({id,category,label,value,status,reason,...})
 * @param {Array} contradictions - detected contradictions
 * @param {Array} vagueFlags - vague terms detected (optional)
 * @returns {{questions: Array, message: string}}
 */
function buildQuestions(items, contradictions, vagueFlags) {
  const list = Array.isArray(items) ? items : [];
  const contras = Array.isArray(contradictions) ? contradictions : [];
  const vflags = Array.isArray(vagueFlags) ? vagueFlags : [];

  const questions = [];

  // Unclear and Missing items
  for (const item of list) {
    if (!item || (item.status !== 'Unclear' && item.status !== 'Missing')) continue;
    questions.push(qFromItem(item));
  }

  // Contradictions
  for (const c of contras) {
    if (!c) continue;
    questions.push(qFromContradiction(c));
  }

  // Vague flags
  for (const v of vflags) {
    if (!v) continue;
    questions.push(qFromVague(v));
  }

  const ordered = sortQuestions(dedupe(questions)).map((q, i) => ({ ...q, index: i + 1 }));
  const message = buildMessage(ordered);
  return { questions: ordered, message };
}

module.exports = { buildQuestions };
