const crypto = require('crypto');

const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const THRESHOLD_DAYS = 3;
const ANALYSIS_SOURCE_TYPES = new Set(['missing', 'unclear', 'contradiction', 'vague', 'vague_reference', 'universal', 'domain', 'role']);

const VAGUE_REF_PATTERNS = [
  /\b(?:like|similar to)\s+(?:that|this|the)\s+(?:app|website|site|web ?app|page|design|layout|brand|product|example|reference|one)\b/gi,
  /\b(?:like|similar to)\s+(?:the\s+)?(?:previous|last|earlier|old)\s+(?:app|website|site|web ?app|page|design|layout|version|one)\b/gi,
  /\b(?:same|similar)\s+(?:design|layout|style|look|feel|flow|features?|functionality|experience|thing)?\s*(?:as|like)\s+(?:before|last time|earlier|previously|the previous one|the old one|that one|this one)\b/gi,
  /\b(?:make it|do it|build it|design it)\s+(?:like|same as|similar to)\s+(?:that|this|before|last time|the previous one)\b/gi,
  /\bcopy\s+(?:that|this|the previous|the old)\s+(?:design|site|website|app|page)\b/gi,
  /\b(?:add|include)\s+features?\s+like\s+(?:the\s+)?(?:previous|last|old|that|this)\s+(?:website|site|app|one|version)\b/gi,
  /\bmake it\s+similar\s+to\s+the\s+reference\b/gi,
  /\b(?:similar to|like)\s+(?:the\s+)?reference\b/gi,
  /\buse\s+the\s+same\s+(?:design|layout|style|look|features?)\b(?=\s*[.!?\n]|\s*$)/gi
];
const SPECIFIC_SIGNAL = /(https?:\/\/|www\.|\.[a-z]{2,}(?:\/|\b)|["'][^"']+["']|\b(?:attached|in the attachment|brand guide|style guide|design spec|specification|figma|screenshot|mockup|wireframe|document|pdf|link|url)\b|\b(?:home ?page|contact page|about page|header|footer|navbar|checkout page|pricing page)\b)/i;
const PROPER_NOUN_SIGNAL = /\b(?:as|to|from|like)\s+(?:the\s+)?(?!that\b|this\b|the\b|previous\b|last\b|earlier\b|old\b|same\b|similar\b|my\b|our\b|your\b|their\b|it\b|one\b|before\b|reference\b)[A-Z][A-Za-z0-9-]+/;
const NEGATED_COMPARISON = /\bnot\s+(?:like|similar to|the same as)\b/i;

function normQ(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function hash(s) {
  return crypto.createHash('sha256').update(String(s || '')).digest('hex').slice(0, 16);
}
function splitSentences(text) {
  const src = String(text || '');
  const out = [];
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    if (/[.!?\n]/.test(src[i])) {
      const raw = src.slice(start, i + 1);
      const lead = raw.match(/^\s*/)[0].length;
      const trail = raw.match(/\s*$/)[0].length;
      const s = start + lead;
      const e = i + 1 - trail;
      if (e > s) out.push({ text: src.slice(s, e), start: s, end: e });
      start = i + 1;
    }
  }
  const raw = src.slice(start);
  const lead = raw.match(/^\s*/)[0].length;
  const trail = raw.match(/\s*$/)[0].length;
  const s = start + lead;
  const e = src.length - trail;
  if (e > s) out.push({ text: src.slice(s, e), start: s, end: e });
  return out;
}
function isSpecificReference(sentence) {
  const s = String(sentence || '');
  // Sentence-initial capital is not a proper noun; strip first word before checking.
  const stripped = s.replace(/^\s*[A-Z][a-z]+\b/, '');
  return SPECIFIC_SIGNAL.test(stripped) || PROPER_NOUN_SIGNAL.test(stripped);
}
function matchVaguePhrase(sentence) {
  const s = String(sentence || '');
  if (!s.trim() || NEGATED_COMPARISON.test(s) || isSpecificReference(s)) return null;
  for (const re of VAGUE_REF_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(s);
    if (m) return m[0];
  }
  return null;
}
function hasVagueReference(text) {
  return splitSentences(text).some(s => !!matchVaguePhrase(s.text));
}
function detectVagueReferences(sourceText) {
  const src = String(sourceText || '');
  const flags = [];
  const seen = new Set();
  for (const sent of splitSentences(src)) {
    const phrase = matchVaguePhrase(sent.text);
    if (!phrase) continue;
    const quote = src.slice(sent.start, sent.end);
    const key = normQ(quote);
    if (seen.has(key)) continue;
    seen.add(key);
    const start = sent.start + sent.text.indexOf(phrase);
    const end = start + phrase.length;
    flags.push({
      id: 'ref_' + hash(key),
      type: 'vague_reference',
      term: phrase,
      label: 'Reference / comparison',
      quote,
      start,
      end,
      evidence: { quote, start, end, match: 'exact', verified: true },
      statusImpact: 'blocks_confirmation',
      reason: `Vague reference: "${phrase}" does not identify the reference or what should be similar.`,
      suggestedQuestions: [
        'Which exact app, website, or example is being referenced (name or link)?',
        'What specifically should be similar — design, functionality, or user experience?'
      ],
      source: 'rule'
    });
  }
  return flags;
}
function questionFromReferenceFlag(flag) {
  const q = `You mentioned a reference ("${flag.quote}"). Which exact app, website, or example do you mean (name or link)? What specifically should be similar — design, functionality, or user experience?`;
  return {
    id: 'q_ref_' + hash(flag.quote),
    priority: 2,
    priorityLabel: 'vague_reference',
    text: q,
    because: `Vague reference: "${flag.quote}" does not identify the reference or the properties to match.`,
    reason: `Vague reference: "${flag.quote}" does not identify the reference or the properties to match.`,
    sourceIds: [],
    sourceItemId: null,
    sourceType: 'vague_reference',
    referenceQuote: flag.quote
  };
}
function mergeReferenceQuestions(brief, flags, nowIso) {
  if (!brief) return 0;
  const questions = Array.isArray(brief.questions) ? brief.questions : [];
  let added = 0;
  for (const flag of (flags || [])) {
    const q = questionFromReferenceFlag(flag);
    const dup = questions.some(existing =>
      (existing.sourceType === 'vague_reference' && normQ(existing.referenceQuote || '') === normQ(flag.quote)) ||
      normQ(existing.text) === normQ(q.text)
    );
    if (dup) continue;
    questions.push({ ...q, createdAt: nowIso || new Date().toISOString(), timestampSource: 'created_now', status: 'open' });
    added++;
  }
  brief.questions = questions.map((q, i) => ({ ...q, index: i + 1 }));
  return added;
}
function downgradeVagueReferenceItems(items, sourceText) {
  const flags = detectVagueReferences(sourceText);
  if (!flags.length || !Array.isArray(items)) return 0;
  let changed = 0;
  for (const it of items) {
    if (!it || it.status !== 'Confirmed') continue;
    if (['budget','date','pages','responsibility','done_criteria','deliverable'].includes(it.category)) continue;
    const value = String(it.value || '');
    const quote = String((it.evidence && it.evidence.quote) || '');
    if (hasVagueReference(value) || hasVagueReference(quote)) {
      it.status = 'Unclear';
      it.reason = (it.reason ? it.reason + '; ' : '') + 'Vague reference requires clarification before confirmation.';
      changed++;
    }
  }
  return changed;
}
function parseDateValue(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  const m = s.match(ISO_DATE_ONLY);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return dt;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t) : null;
}
function utcDay(d) {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
function calendarDaysBetween(from, to) {
  const a = parseDateValue(from);
  const b = parseDateValue(to);
  if (!a || !b) return null;
  const days = Math.round((utcDay(b) - utcDay(a)) / 86400000);
  return days >= 0 ? days : null;
}
function questionTimestamp(q, brief) {
  if (q.sentAt) return { value: q.sentAt, source: 'question_sentAt' };
  if (q.createdAt || q.askedAt) return { value: q.createdAt || q.askedAt, source: 'question_createdAt' };
  if (q.replyId && brief && Array.isArray(brief.replies)) {
    const rep = brief.replies.find(r => r.replyId === q.replyId);
    if (rep && rep.receivedAt) return { value: rep.receivedAt, source: 'reply_receivedAt' };
  }
  if (brief && brief.createdAt && ANALYSIS_SOURCE_TYPES.has(q.sourceType)) {
    return { value: brief.createdAt, source: 'brief_createdAt' };
  }
  return null;
}
function stampQuestions(brief, nowIso, opts = {}) {
  if (!brief || !Array.isArray(brief.questions)) return 0;
  let stamped = 0;
  for (const q of brief.questions) {
    if (q.sentAt || q.createdAt || q.askedAt) continue;
    const ts = questionTimestamp(q, brief);
    if (ts) {
      q.createdAt = ts.value;
      q.timestampSource = ts.source;
      stamped++;
    } else if (opts.markAllNew && nowIso) {
      q.createdAt = nowIso;
      q.timestampSource = 'created_now';
      stamped++;
    }
  }
  return stamped;
}
function isQuestionAnswered(q, brief) {
  if (q.status === 'dismissed') return { answered: false, dismissed: true, reason: 'Dismissed by user.' };
  if (q.status === 'answered' || q.answeredAt) {
    return { answered: true, reason: 'Marked answered.', ref: q.answerRef || null };
  }
  const proposals = (brief && Array.isArray(brief.proposals)) ? brief.proposals : [];
  const linked = proposals.filter(p =>
    (q.id && p.questionId === q.id) ||
    (p.questionText && normQ(p.questionText) === normQ(q.text))
  );
  const approved = linked.find(p => p.status === 'approved' && p.decision && p.decision.action === 'approve');
  if (approved) {
    return {
      answered: true,
      reason: 'Approved reply proposal provided a valid answer.',
      ref: { kind: 'proposal_approved', proposalId: approved.id, replyId: approved.replyId, itemId: approved.decision.itemId || null }
    };
  }
  if (linked.length) return { answered: false, reason: 'Only pending or rejected replies; not a valid answer.' };
  return { answered: false, reason: 'No valid answer recorded.' };
}
function evaluateQuestionSilence(brief, opts = {}) {
  const nowIso = opts.nowIso || new Date().toISOString();
  const thresholdDays = Number.isInteger(opts.thresholdDays) && opts.thresholdDays >= 0 ? opts.thresholdDays : THRESHOLD_DAYS;
  const questions = (brief && Array.isArray(brief.questions)) ? brief.questions : [];
  let unansweredCount = 0, flaggedCount = 0, unknownTimestampCount = 0;
  const rows = [];
  const flagged = [];
  for (const q of questions) {
    const ans = isQuestionAnswered(q, brief);
    const ts = (!ans.answered && !ans.dismissed) ? questionTimestamp(q, brief) : null;
    const parsed = ts ? parseDateValue(ts.value) : null;
    const waitingDays = (ts && parsed) ? calendarDaysBetween(ts.value, nowIso) : null;
    if (!ans.answered && !ans.dismissed) {
      unansweredCount++;
      if (!parsed || waitingDays === null) unknownTimestampCount++;
    }
    const important = (q.priority != null && q.priority <= 2) || ['clarification', 'vague_reference', 'contradiction'].includes(q.sourceType);
    const isFlagged = !ans.answered && !ans.dismissed && important && waitingDays !== null && waitingDays >= thresholdDays;
    const waitingText = ans.answered ? 'Answered'
      : ans.dismissed ? 'Dismissed'
      : waitingDays === null ? 'Waiting time unavailable (question timestamp not recorded or invalid).'
      : `Waiting ${waitingDays} calendar day${waitingDays === 1 ? '' : 's'}`;
    const row = {
      id: q.id,
      index: q.index || null,
      text: q.text,
      sourceType: q.sourceType || null,
      priority: q.priority ?? null,
      important,
      answered: ans.answered,
      answerReason: ans.reason,
      answerRef: ans.ref || null,
      dismissed: !!ans.dismissed,
      timestamp: ts ? ts.value : null,
      timestampSource: ts ? ts.source : null,
      waitingDays,
      waitingText,
      status: ans.answered ? 'answered' : (ans.dismissed ? 'dismissed' : (isFlagged ? 'flagged' : (waitingDays === null ? 'unknown' : 'waiting'))),
      flagged: isFlagged
    };
    rows.push(row);
    if (isFlagged) flagged.push(row);
  }
  return {
    generatedAt: nowIso,
    thresholdDays,
    totalQuestions: questions.length,
    unansweredCount,
    flaggedCount: flagged.length,
    unknownTimestampCount,
    flagged,
    questions: rows
  };
}

module.exports = {
  detectVagueReferences,
  hasVagueReference,
  isSpecificReference,
  questionFromReferenceFlag,
  mergeReferenceQuestions,
  downgradeVagueReferenceItems,
  parseDateValue,
  calendarDaysBetween,
  questionTimestamp,
  stampQuestions,
  isQuestionAnswered,
  evaluateQuestionSilence,
  THRESHOLD_DAYS
};
