const { norm } = require('./util');

function hasNumber(s){ return /\d+(?:[.,]\d+)?/.test(String(s||'')); }
function isConfirmed(item){ return item && item.status === 'Confirmed'; }
function normStr(s){ return norm(String(s||'')).toLowerCase().trim(); }
function isBudgetItem(it){
  const c = normStr(it.category);
  const l = normStr(it.label);
  return c === 'budget' || l.includes('budget') || l.includes('cost') || l.includes('price range');
}
function isDeadlineItem(it){
  const c = normStr(it.category);
  const l = normStr(it.label);
  return c === 'date' || c === 'deadline' || l.includes('deadline') || l.includes('timeline') || l.includes('due');
}
function isDeliverableItem(it){
  const c = normStr(it.category);
  return c === 'deliverable' || c === 'feature' || c === 'pages' || c === 'page';
}
function getPrice(it, prices){
  if (prices && Object.prototype.hasOwnProperty.call(prices, it.id)) {
    const v = prices[it.id];
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.\-]/g,''));
    return Number.isFinite(n) ? n : null;
  }
  if (it && it.price !== undefined && it.price !== null && it.price !== '') {
    const n = typeof it.price === 'number' ? it.price : Number(String(it.price).replace(/[^0-9.\-]/g,''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function quoteGate(items, { prices = {}, contradictions = [] } = {}){
  const list = Array.isArray(items) ? items : [];
  const contras = Array.isArray(contradictions) ? contradictions : [];
  const checks = [];
  const failed = [];
  const passed = [];

  // R1 budget Confirmed with a numeric value
  const budgetItems = list.filter(isBudgetItem);
  const confirmedBudget = budgetItems.find(it => isConfirmed(it) && hasNumber(it.value));
  const r1 = { rule: 'R1', name: 'Budget confirmed with numeric value' };
  if (confirmedBudget) {
    r1.ok = true; r1.detail = `Budget confirmed: "${confirmedBudget.value}"`;
    passed.push({ rule: 'R1', reason: r1.detail });
  } else {
    const confirmedButNoNum = budgetItems.find(it => isConfirmed(it) && !hasNumber(it.value));
    let reason;
    if (confirmedButNoNum) reason = 'Budget is Confirmed but has no numeric value.';
    else if (budgetItems.length) reason = 'Budget is not Confirmed with a numeric value.';
    else reason = 'No budget item found.';
    r1.ok = false; r1.detail = reason;
    failed.push({ rule: 'R1', reason });
  }
  checks.push(r1);

  // R2 deadline Confirmed with no open contradiction
  const deadlineItems = list.filter(isDeadlineItem);
  const confirmedDeadline = deadlineItems.find(it => isConfirmed(it) && String(it.value||'').trim());
  const openDeadlineContra = contras.find(c => {
    if (!c) return false;
    const t = normStr(c.type || c.category || c.field || '');
    const status = normStr(c.status || 'open');
    const resolved = c.resolved === true || status === 'resolved' || status === 'closed';
    return !resolved && (t.includes('deadline') || t.includes('timeline') || t.includes('date'));
  });
  const r2 = { rule: 'R2', name: 'Deadline confirmed with no open contradiction' };
  if (confirmedDeadline && !openDeadlineContra) {
    r2.ok = true; r2.detail = `Deadline confirmed: "${confirmedDeadline.value}"`;
    passed.push({ rule: 'R2', reason: r2.detail });
  } else {
    let reason;
    if (!confirmedDeadline) reason = deadlineItems.length ? 'Deadline is not Confirmed.' : 'No deadline item found.';
    else reason = `Open ${openDeadlineContra.type || 'deadline/timeline'} contradiction: ${openDeadlineContra.reason || openDeadlineContra.description || 'unresolved contradiction'}.`;
    r2.ok = false; r2.detail = reason;
    failed.push({ rule: 'R2', reason });
  }
  checks.push(r2);

  // R3 every confirmed deliverable has a user-entered price
  const confirmedDeliverables = list.filter(it => isConfirmed(it) && isDeliverableItem(it));
  const missingPrice = confirmedDeliverables.filter(it => getPrice(it, prices) === null);
  const r3 = { rule: 'R3', name: 'Every confirmed deliverable has a user-entered price' };
  if (confirmedDeliverables.length === 0) {
    r3.ok = false; r3.detail = 'No confirmed deliverables/features to price.';
    failed.push({ rule: 'R3', reason: r3.detail });
  } else if (missingPrice.length === 0) {
    r3.ok = true; r3.detail = `All ${confirmedDeliverables.length} confirmed deliverable(s) have prices.`;
    passed.push({ rule: 'R3', reason: r3.detail });
  } else {
    const names = missingPrice.map(it => it.label || it.value || it.id).join(', ');
    const reason = `Missing price for confirmed deliverable(s): ${names}.`;
    r3.ok = false; r3.detail = reason; r3.missing = missingPrice.map(it => ({ id: it.id, label: it.label || it.value || '' }));
    failed.push({ rule: 'R3', reason });
  }
  checks.push(r3);

  return { status: failed.length === 0 ? 'Ready' : 'Blocked', failed, passed, checks };
}

module.exports = { quoteGate };
