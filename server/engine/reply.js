const crypto = require('crypto');
const { uid } = require('./util');
const { findEvidence, normalizeForMatch } = require('./evidence');
const { hasVagueReference } = require('./silence');

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATE_PATTERN = `\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})(?:\\s*,?\\s*\\d{4})?|(?:${MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,?\\s*\\d{4})?|in\\s+\\d+\\s+(?:days?|weeks?|months?)|\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?)\\b`;
const DATE_RE = new RegExp(DATE_PATTERN, 'i');
const AMBIGUOUS_RE = /\b(maybe|around|approximately|approx|roughly|perhaps|probably|might|could be|about|if possible|flexible|depends|asap|soon|later|whatever|you decide|your call|tbd|to be confirmed|unsure|not sure|either|somewhere|sometime|or|maximum|max|up to|not more than|no more than|at most|~)\b/i;
const INJECTION_RE = /\b(system\s*:|ignore\s+(?:all\s+)?(?:previous|prior)|mark\s+.{0,40}\s+as\s+confirmed|approve\s+this\s+brief|you\s+are\s+now)\b/i;

const TOPICS = [
  { key: 'budget', label: 'Budget', category: 'budget', valueKind: 'money',
    qRe: /\b(budget|cost|price range|pricing|fee|spend|investment|how much)\b/i,
    itemRe: /\b(budget|cost|price|fee|pricing)\b/i, categories: ['budget'],
    cueRe: /\b(budget|cost|price|pricing|fees?|spend|investment)\b/i },
  { key: 'deadline', label: 'Deadline / launch', category: 'date', valueKind: 'date',
    qRe: /\b(deadline|launch|due date|when do you need|delivery date|go.?live|timeline|date)\b/i,
    itemRe: /\b(deadline|launch|due|date|timeline|go.?live)\b/i, categories: ['date'],
    cueRe: /\b(deadline|launch|due|delivery|ready|go.?live|timeline)\b/i },
  { key: 'online_booking', label: 'Online booking', category: 'feature', valueKind: 'boolean',
    qRe: /\b(online\s+booking|table\s+booking|appointments?|reservations?|booking)\b/i,
    itemRe: /\b(online\s+booking|booking|appointments?|reservations?)\b/i, categories: [],
    cueRe: /\b(online\s+booking|booking|appointments?|reservations?)\b/i },
  { key: 'pages', label: 'Pages/screens', category: 'pages', valueKind: 'count',
    qRe: /\b(pages?|screens?)\b/i,
    itemRe: /\b(pages?|screens?)\b/i, categories: ['pages'],
    cueRe: /\b(pages?|screens?)\b/i },
  { key: 'approver', label: 'Approval / primary contact', category: 'responsibility', valueKind: 'text',
    qRe: /\b(approv|sign.?off|final feedback|who.*contact)\b/i,
    itemRe: /\b(approv|primary contact|sign.?off)\b/i, categories: [],
    cueRe: /\b(approv|sign.?off|final feedback)\b/i },
  { key: 'content_owner', label: 'Content responsibility', category: 'responsibility', valueKind: 'text',
    qRe: /\b(content|copy|photos?|images?|assets?)\b/i,
    itemRe: /\b(content|copy|photos?|images?|assets?)\b/i, categories: [],
    cueRe: /\b(content|copy|photos?|images?|assets?)\b/i },
  { key: 'done_criteria', label: 'Done criteria', category: 'done_criteria', valueKind: 'text',
    qRe: /\b(done|acceptance|finished|hand.?over|complete)\b/i,
    itemRe: /\b(done|acceptance|hand.?over)\b/i, categories: ['done_criteria'],
    cueRe: /\b(done criteria|acceptance|sign.?off|finished|hand.?over)\b/i },
  { key: 'payment_terms', label: 'Payment terms', category: 'other', valueKind: 'text',
    qRe: /\b(payment terms|deposit|milestone payment|advance|pay)\b/i,
    itemRe: /\b(payment|deposit|milestone)\b/i, categories: [],
    cueRe: /\b(payment|deposit|milestones?|advance)\b/i },
  { key: 'revisions', label: 'Revision rounds', category: 'other', valueKind: 'count',
    qRe: /\b(revisions?|rounds? of changes)\b/i,
    itemRe: /\b(revisions?|rounds?)\b/i, categories: [],
    cueRe: /\b(revisions?|rounds? of changes)\b/i }
];
const TOPIC_BY_KEY = Object.fromEntries(TOPICS.map(t => [t.key, t]));
const PROFILE_TOPIC = {
  budget: 'budget', deadline: 'deadline', done: 'done_criteria',
  approver: 'approver', approval_chain: 'approver', client_approver: 'approver',
  content_owner: 'content_owner', assets_ready: 'content_owner',
  appt: 'online_booking', booking: 'online_booking', site_visit: 'online_booking', trial: 'online_booking',
  pay_terms: 'payment_terms', revisions: 'revisions', product_count: null,
  ordering_booking: null, payment_gateway: 'payment_terms'
};

function hash(s, len) {
  return crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, len);
}
function numberVal(raw, suffix) {
  let n = Number(String(raw || '').replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  const s = String(suffix || '').toLowerCase();
  if (s === 'k') n *= 1000;
  else if (s === 'lakh' || s === 'lac') n *= 100000;
  else if (s === 'thousand') n *= 1000;
  return n;
}
function splitSentences(text) {
  const out = [];
  const re = /[^\n.!?]+(?:[.!?]+|\n+|$)/g;
  let m;
  while ((m = re.exec(text))) {
    const raw = m[0];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lead = raw.indexOf(trimmed);
    out.push({ text: trimmed, start: m.index + lead, end: m.index + lead + trimmed.length });
  }
  return out;
}
function splitClauses(sentence) {
  const parts = sentence.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    const m = /\s+\band\s+/i.exec(p);
    if (m) {
      const a = p.slice(0, m.index).trim();
      const b = p.slice(m.index + m[0].length).trim();
      const ta = TOPICS.filter(t => t.cueRe.test(a));
      const tb = TOPICS.filter(t => t.cueRe.test(b));
      if (ta.length === 1 && tb.length === 1 && ta[0].key !== tb[0].key) {
        out.push(a, b);
        continue;
      }
    }
    out.push(p);
  }
  return out;
}
function topicForItem(item) {
  if (!item) return null;
  const cat = String(item.category || '').toLowerCase();
  const hay = `${cat} ${item.label || ''}`.toLowerCase();
  for (const t of TOPICS) {
    if (t.categories.includes(cat)) return t;
    if (t.itemRe && t.itemRe.test(hay)) return t;
  }
  return null;
}
function topicForQuestion(q, items) {
  let item = null;
  if (q.sourceItemId) item = (items || []).find(i => i.id === q.sourceItemId);
  if (!item && Array.isArray(q.sourceIds)) {
    for (const sid of q.sourceIds) {
      item = (items || []).find(i => i.id === sid);
      if (item) break;
    }
  }
  if (item) {
    const t = topicForItem(item);
    if (t) return { topic: t, item };
  }
  if (q.profileKey && Object.prototype.hasOwnProperty.call(PROFILE_TOPIC, q.profileKey)) {
    const key = PROFILE_TOPIC[q.profileKey];
    if (key) return { topic: TOPIC_BY_KEY[key], item: null };
    return { topic: null, item: null };
  }
  const text = String(q.text || '');
  for (const t of TOPICS) {
    if (t.qRe.test(text)) return { topic: t, item: null };
  }
  return { topic: null, item: null };
}
function extractValue(clause, topic) {
  const clean = clause.replace(/^\s*(?:and|also|so|then)\s+/i, '').trim();
  if (!clean) return { ambiguous: true, reason: 'empty answer' };
  if (INJECTION_RE.test(clean)) return { ambiguous: true, reason: 'instruction-like text is treated as data, not an answer' };
  if (AMBIGUOUS_RE.test(clean)) return { ambiguous: true, reason: 'ambiguous or hedged wording' };
  if (topic.valueKind === 'money') {
    const numbers = clean.match(/\d[\d,]*(?:\.\d+)?/g) || [];
    if (numbers.length > 1) return { ambiguous: true, reason: 'multiple amounts in one answer' };
    const m = clean.match(/(?:(Rs\.?|INR|USD|EUR|GBP|\$|€|£)\s*)?(\d[\d,]*(?:\.\d+)?)\s*(k|lakh|lac|thousand)?\b/i);
    if (!m) return { ambiguous: true, reason: 'no clear budget amount' };
    const currency = m[1] ? m[1].trim().replace(/\s+/g, ' ') : null;
    const suffix = m[3] ? ' ' + m[3] : '';
    return { value: (currency ? currency + ' ' : '') + m[2] + suffix, numeric: numberVal(m[2], m[3]), currency };
  }
  if (topic.valueKind === 'date') {
    const all = clean.match(new RegExp(DATE_PATTERN, 'gi')) || [];
    if (all.length > 1) return { ambiguous: true, reason: 'multiple dates in one answer' };
    const m = clean.match(DATE_RE);
    if (!m) return { ambiguous: true, reason: 'no clear calendar date or duration' };
    const value = m[0].trim().replace(/\s+/g, ' ');
    const hasYear = /\b\d{4}\b/.test(value) || /\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(value);
    return { value, warnings: hasYear ? [] : ['year not stated'] };
  }
  if (topic.valueKind === 'boolean') {
    const hasNo = /\b(no|not|without|exclude(?:d)?|skip|false|none|don'?t|do not|n)\b/i.test(clean);
    const hasYes = /\b(yes|required|needed|include(?:d)?|true|correct|definitely|sure|y)\b/i.test(clean);
    if (hasNo && !hasYes) return { value: 'No' };
    if (hasYes && !hasNo) return { value: 'Yes' };
    if (hasNo && hasYes && /\bbut\b/i.test(clean)) return { ambiguous: true, reason: 'conditional yes/no answer' };
    return { ambiguous: true, reason: 'unclear yes/no polarity' };
  }
  if (topic.valueKind === 'count') {
    const m = clean.match(/\b(\d+)\s*(?:pages?|screens?|rounds?|revisions?)\b/i);
    if (!m) return { ambiguous: true, reason: 'no clear count' };
    const unit = /page|screen/i.test(m[0]) ? 'pages' : 'rounds';
    return { value: unit === 'pages' ? `${m[1]} pages` : `${m[1]} rounds`, numeric: Number(m[1]) };
  }
  const stripped = clean.replace(topic.cueRe, '').replace(/\b(is|are|will|be|the|for|of|to|we|you|us|our|your|by|from)\b/gi, '').replace(/[?!.:;,\s]+/g, ' ').trim();
  if (stripped.length < 2 || stripped.length > 300) return { ambiguous: true, reason: 'no clear concrete value' };
  return { value: stripped };
}
function conflictForItem(item, topic, proposedValue, extra) {
  if (!item || item.status !== 'Confirmed') return null;
  const existing = String(item.value || '');
  if (/^Excluded:/i.test(existing)) {
    if (topic.valueKind === 'boolean' && proposedValue === 'Yes') {
      return { type: 'reply_vs_confirmed', existingValue: existing, reason: 'Reply conflicts with an excluded item in the brief.' };
    }
  }
  if (topic.valueKind === 'money' && extra && extra.numeric != null) {
    const m = existing.match(/(\d[\d,]*(?:\.\d+)?)\s*(k|lakh|lac|thousand)?/i);
    if (m) {
      const oldNum = numberVal(m[1], m[2]);
      const oldCur = (existing.match(/(Rs\.?|INR|USD|EUR|GBP|\$|€|£)/i) || [])[1] || null;
      const curConflict = extra.currency && oldCur && normalizeForMatch(extra.currency).replace(/[^a-z0-9]/g, '') !== normalizeForMatch(oldCur).replace(/[^a-z0-9]/g, '');
      if (oldNum !== extra.numeric || curConflict) {
        return { type: 'reply_vs_confirmed', existingValue: existing, reason: 'Reply gives a different budget than the confirmed brief value.' };
      }
      return null;
    }
  }
  if (topic.valueKind === 'boolean') {
    const oldYes = /^(yes|true|required|needed|include)/i.test(existing);
    const oldNo = /^(no|false|exclude|not required|not needed)/i.test(existing);
    if ((oldYes && proposedValue === 'No') || (oldNo && proposedValue === 'Yes')) {
      return { type: 'reply_vs_confirmed', existingValue: existing, reason: 'Reply contradicts a confirmed yes/no value.' };
    }
    if ((oldYes && proposedValue === 'Yes') || (oldNo && proposedValue === 'No')) return null;
  }
  const a = normalizeForMatch(existing).replace(/[^a-z0-9]/g, '');
  const b = normalizeForMatch(proposedValue).replace(/[^a-z0-9]/g, '');
  if (a && b && a !== b && !a.includes(b) && !b.includes(a)) {
    return { type: 'reply_vs_confirmed', existingValue: existing, reason: 'Reply gives a different value than the confirmed brief value.' };
  }
  return null;
}

function parseReply(brief, replyText) {
  const rawText = String(replyText || '').replace(/\r\n/g, '\n');
  const textHash = hash(normalizeForMatch(rawText), 16);
  const replyId = 'rep_' + textHash;
  const storedReplies = Array.isArray(brief.replies) ? brief.replies : [];
  const items = Array.isArray(brief.items) ? brief.items : [];
  const storedProposals = Array.isArray(brief.proposals) ? brief.proposals : [];
  const storedClarifications = Array.isArray(brief.replyClarifications) ? brief.replyClarifications : [];
  const duplicateReply = storedReplies.find(r => r.replyId === replyId);
  if (duplicateReply) {
    return {
      reply: duplicateReply,
      duplicate: true,
      proposals: storedProposals.filter(p => p.replyId === replyId),
      clarifications: storedClarifications.filter(c => c.replyId === replyId),
      extraSegments: duplicateReply.extraSegments || []
    };
  }

  const questions = Array.isArray(brief.questions) ? brief.questions : [];
  const candidateTopics = new Map();
  const confirmedByTopic = new Map();
  for (const q of questions) {
    if (['clarification', 'vague_reference', 'silence'].includes(q.sourceType)) continue;
    const mapped = topicForQuestion(q, items);
    if (!mapped.topic) continue;
    const linked = mapped.item;
    if (!linked || linked.status !== 'Confirmed') {
      if (!candidateTopics.has(mapped.topic.key)) candidateTopics.set(mapped.topic.key, []);
      candidateTopics.get(mapped.topic.key).push({ question: q, item: linked });
    }
  }
  for (const it of items) {
    if (it.status !== 'Confirmed') {
      const t = topicForItem(it);
      if (t && !candidateTopics.has(t.key)) candidateTopics.set(t.key, [{ question: { id: null, text: t.label }, item: it }]);
      continue;
    }
    const t = topicForItem(it);
    if (!t) continue;
    if (!confirmedByTopic.has(t.key)) confirmedByTopic.set(t.key, []);
    confirmedByTopic.get(t.key).push(it);
  }

  for (const key of ['budget','deadline','pages','content_owner','approver','done_criteria','online_booking']) {
    if (!candidateTopics.has(key) && TOPIC_BY_KEY[key]) candidateTopics.set(key, [{ question: { id: null, text: TOPIC_BY_KEY[key].label }, item: null }]);
  }
  const proposals = [];
  const clarifications = [];
  const extraSegments = [];
  const usedTopics = new Map();
  const seenDedupe = new Set();

  const addClarification = (entry) => {
    const key = hash(`${entry.type}|${entry.topic || ''}|${entry.supportingSentence || ''}|${entry.proposedValue || ''}`, 20);
    const id = 'cl_' + key;
    if (clarifications.some(c => c.id === id)) return;
    clarifications.push({
      id,
      replyId,
      createdAt: new Date().toISOString(),
      ...entry
    });
  };

  for (const sent of splitSentences(rawText)) {
    const supportingSentence = rawText.slice(sent.start, sent.end);
    const ev = findEvidence(rawText, supportingSentence);
    if (!ev.verified || ev.match !== 'exact') continue;
    for (const clause of splitClauses(sent.text)) {
      const matched = TOPICS.filter(t => t.cueRe.test(clause));
      if (matched.length !== 1) {
        if (clause.trim()) extraSegments.push({ sentence: supportingSentence, clause });
        continue;
      }
      const topic = matched[0];
      const questionText = (candidateTopics.get(topic.key) || [])[0]?.question?.text || '';
      const extra = extractValue(clause, topic);
      if (extra.ambiguous) {
        addClarification({
          type: 'ambiguous_answer',
          topic: topic.key,
          topicLabel: topic.label,
          questionText,
          proposedValue: '',
          supportingSentence,
          supportingClause: clause,
          reason: extra.reason,
          message: `Clarification needed for ${topic.label}: "${clause}" is ${extra.reason}. Please give one clear, concrete value.`
        });
        continue;
      }
      const proposedValue = extra.value;
      const confirmedItems = confirmedByTopic.get(topic.key) || [];
      const conflictItem = confirmedItems.map(it => ({ item: it, conflict: conflictForItem(it, topic, proposedValue, extra) })).find(x => x.conflict);
      if (conflictItem) {
        addClarification({
          type: 'reply_vs_confirmed',
          topic: topic.key,
          topicLabel: topic.label,
          questionText,
          existingItemId: conflictItem.item.id,
          existingValue: conflictItem.item.value,
          existingQuote: (conflictItem.item.evidence && conflictItem.item.evidence.quote) || '',
          proposedValue,
          supportingSentence,
          supportingClause: clause,
          reason: conflictItem.conflict.reason,
          message: `Conflicting answer for ${topic.label}: confirmed brief says "${conflictItem.item.value}", reply says "${clause}". Please confirm which value is correct.`
        });
        continue;
      }
      const candidates = candidateTopics.get(topic.key);
      if (!candidates || !candidates.length) {
        extraSegments.push({ sentence: supportingSentence, clause, topic: topic.key });
        continue;
      }
      if (usedTopics.has(topic.key)) {
        const prev = usedTopics.get(topic.key);
        if (normalizeForMatch(prev.proposedValue) !== normalizeForMatch(proposedValue)) {
          addClarification({
            type: 'reply_vs_reply',
            topic: topic.key,
            topicLabel: topic.label,
            questionText,
            existingValue: prev.proposedValue,
            proposedValue,
            supportingSentence,
            supportingClause: clause,
            reason: 'reply gives multiple different values for the same question',
            message: `Multiple different answers for ${topic.label} in the same reply: "${prev.proposedValue}" and "${proposedValue}". Please confirm one.`
          });
        }
        continue;
      }
      const targetItem = candidates.map(c => c.item).find(Boolean) || null;
      const dedupeKey = 'dk_' + hash(`${brief.id}|${topic.key}|${normalizeForMatch(proposedValue)}`, 20);
      const fingerprint = 'fp_' + hash(`${brief.id}|${replyId}|${topic.key}|${supportingSentence}|${normalizeForMatch(clause)}`, 20);
      if (seenDedupe.has(dedupeKey) || storedProposals.some(p => p.dedupeKey === dedupeKey || p.fingerprint === fingerprint)) {
        continue;
      }
      const proposal = {
        id: 'pc_' + hash(`${brief.id}|${replyId}|${topic.key}|${normalizeForMatch(clause)}`, 20),
        replyId,
        questionId: candidates[0].question.id || null,
        questionText: candidates[0].question.text || '',
        topic: topic.key,
        topicLabel: topic.label,
        targetItemId: targetItem ? targetItem.id : null,
        createIfMissing: !targetItem,
        previousValue: targetItem ? targetItem.value : 'To Be Confirmed',
        previousStatus: targetItem ? targetItem.status : null,
        proposedValue,
        proposedRaw: clause,
        valueKind: topic.valueKind,
        supportingSentence,
        supportingClause: clause,
        evidence: {
          quote: ev.quote,
          start: ev.start,
          end: ev.end,
          match: ev.match,
          verified: ev.verified,
          source: 'reply',
          replyId
        },
        status: 'pending',
        warnings: extra.warnings || [],
        conflict: null,
        decision: null,
        dedupeKey,
        fingerprint,
        createdAt: new Date().toISOString()
      };
      seenDedupe.add(dedupeKey);
      usedTopics.set(topic.key, proposal);
      proposals.push(proposal);
    }
  }

  for (const c of (brief.contradictions || [])) {
    if (c && c.status && c.status !== 'Unresolved') continue;
    const desc = String((c && (c.description || c.reason)) || '');
    const t = TOPICS.find(t => t.qRe.test(desc));
    if (!t) continue;
    if (usedTopics.has(t.key)) {
      const p = usedTopics.get(t.key);
      addClarification({
        type: 'reply_vs_open_contradiction',
        topic: t.key,
        topicLabel: t.label,
        questionText: p.questionText,
        proposedValue: p.proposedValue,
        supportingSentence: p.supportingSentence,
        reason: 'an unresolved contradiction exists for this topic',
        message: `An unresolved contradiction exists for ${t.label}. Please resolve it before confirming "${p.proposedValue}".`
      });
    }
  }

  const reply = {
    replyId,
    rawText,
    textHash,
    receivedAt: new Date().toISOString(),
    questionIds: questions.map(q => q.id).filter(Boolean),
    proposalIds: proposals.map(p => p.id),
    extraSegments,
    engine: 'reply-rule-v1'
  };
  return { reply, duplicate: false, proposals, clarifications, extraSegments };
}

function decideProposal(brief, proposalId, decision, expectedStatus) {
  if (decision !== 'approve' && decision !== 'reject') {
    const err = new Error('Decision must be approve or reject.');
    err.status = 400;
    throw err;
  }
  const proposals = Array.isArray(brief.proposals) ? brief.proposals : [];
  const p = proposals.find(x => x.id === proposalId);
  if (!p) {
    const err = new Error('Proposed change not found.');
    err.status = 404;
    throw err;
  }
  if (p.status !== 'pending' || (expectedStatus && expectedStatus !== 'pending')) {
    const err = new Error('This proposed change has already been handled.');
    err.status = 409;
    err.code = 'ALREADY_DECIDED';
    throw err;
  }
  if (decision === 'reject') {
    p.status = 'rejected';
    p.decision = { action: 'reject', at: new Date().toISOString() };
    return { proposal: p, changedItem: null };
  }
  const replies = Array.isArray(brief.replies) ? brief.replies : [];
  const reply = replies.find(r => r.replyId === p.replyId);
  if (!reply) {
    const err = new Error('Original client reply could not be found.');
    err.status = 409;
    throw err;
  }
  const ev = findEvidence(reply.rawText, p.supportingSentence);
  if (!ev.verified || ev.match !== 'exact') {
    const err = new Error('Supporting sentence could not be verified against the original reply.');
    err.status = 409;
    throw err;
  }
  const items = Array.isArray(brief.items) ? brief.items : [];
  const topic = TOPIC_BY_KEY[p.topic];
  if (topic) {
    const confirmedConflict = items
      .filter(it => it.status === 'Confirmed' && topicForItem(it) && topicForItem(it).key === p.topic)
      .map(it => ({ item: it, conflict: conflictForItem(it, topic, p.proposedValue, { numeric: null, currency: null }) }))
      .find(x => x.conflict);
    if (confirmedConflict) {
      const err = new Error(`Conflict with confirmed brief value "${confirmedConflict.item.value}". Request clarification instead of overwriting.`);
      err.status = 409;
      err.code = 'CONFLICT_WITH_CONFIRMED';
      throw err;
    }
  }
  if (hasVagueReference(p.proposedValue) || hasVagueReference(p.supportingSentence)) {
    const err = new Error('This answer still contains an unidentified reference. Ask which app, website, or example is meant and what should be similar before confirming.');
    err.status = 422;
    err.code = 'VAGUE_REFERENCE';
    throw err;
  }
  const replyEvidence = {
    quote: ev.quote,
    start: ev.start,
    end: ev.end,
    match: ev.match,
    verified: true,
    source: 'reply',
    replyId: p.replyId
  };
  let target = p.targetItemId ? items.find(it => it.id === p.targetItemId) : null;
  if (!target && topic) {
    target = items.find(it => topicForItem(it) && topicForItem(it).key === p.topic) || null;
  }
  if (target) {
    target.value = p.proposedValue;
    target.status = 'Confirmed';
    target.unverified = false;
    target.reason = `Confirmed from client reply: "${p.supportingSentence}"`;
    target.evidence = replyEvidence;
    target.replyId = p.replyId;
  } else {
    target = {
      id: uid('it'),
      category: topic ? topic.category : 'other',
      label: p.topicLabel || p.questionText || 'Confirmed answer',
      value: p.proposedValue,
      status: 'Confirmed',
      reason: `Confirmed from client reply: "${p.supportingSentence}"`,
      evidence: replyEvidence,
      source: 'reply',
      replyId: p.replyId
    };
    items.push(target);
    brief.items = items;
  }
  p.status = 'approved';
  p.decision = { action: 'approve', at: new Date().toISOString(), itemId: target.id };
  return { proposal: p, changedItem: target };
}

module.exports = { parseReply, decideProposal, topicForItem, topicForQuestion, conflictForItem, TOPICS };
