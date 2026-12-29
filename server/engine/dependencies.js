const crypto = require('crypto');
const { uid } = require('./util');

const NOT_SPECIFIED = 'Not specified';
const UNAVAILABLE = 'Unavailable (no user-entered estimate)';
const DECLARED = ['completed', 'pending', 'blocked', 'unknown'];
const EXTERNAL = ['completed', 'pending', 'blocked', 'unknown'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function isValidIsoDate(v){ if(!ISO_DATE.test(String(v||''))) return false; const [y,m,d]=String(v).split('-').map(Number); const dt=new Date(Date.UTC(y,m-1,d)); return dt.getUTCFullYear()===y&&dt.getUTCMonth()===m-1&&dt.getUTCDate()===d; }

function emptyDependencyMap() {
  return { version: 1, updatedAt: null, tasks: [], dependencies: [], blockers: [], warnings: [] };
}
function cleanStr(v, max = 300) {
  return typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '';
}
function positiveFinite(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function snapshotDigest(brief) {
  return crypto.createHash('sha256').update(JSON.stringify(brief && brief.approvedSnapshot ? brief.approvedSnapshot : null)).digest('hex').slice(0, 16);
}
function deadlineItemOf(brief) {
  const items = Array.isArray(brief && brief.items) ? brief.items : [];
  const candidates = items.filter(i => i && (i.category === 'date' || /deadline|launch|due date/i.test(i.label || '')));
  const chosen = candidates.find(i => i.status === 'Confirmed' && i.evidence && i.evidence.verified) || candidates[0] || null;
  if (!chosen) return null;
  const value = cleanStr(chosen.value, 200);
  const m = value.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  return {
    itemId: chosen.id,
    label: chosen.label,
    value: value && value !== 'To Be Confirmed' ? value : NOT_SPECIFIED,
    status: /not decided|undecided|to be decided/i.test(value) ? 'Unclear' : (chosen.status || 'unknown'),
    iso: m ? m[1] : null,
    evidenceQuote: (chosen.evidence && chosen.evidence.quote) || ''
  };
}
function validateDependencyMap(input, brief) {
  const warnings = [];
  const src = input && typeof input === 'object' ? input : {};
  const itemIds = new Set(((brief && brief.items) || []).map(i => i && i.id).filter(Boolean));
  const tasks = [];
  const taskIds = new Set();
  const rawTasks = Array.isArray(src.tasks) ? src.tasks.slice(0, 100) : [];
  for (const t of rawTasks) {
    if (!t || typeof t !== 'object') continue;
    const label = cleanStr(t.label, 200);
    if (!label) { warnings.push('Task without a label was skipped.'); continue; }
    let id = cleanStr(t.id, 40);
    if (!/^tsk_[a-z0-9]+$/i.test(id) || taskIds.has(id)) id = uid('tsk');
    taskIds.add(id);
    const owner = cleanStr(t.owner, 150) || null;
    const declaredStatus = DECLARED.includes(t.declaredStatus) && t.declaredStatus !== 'unknown' ? t.declaredStatus : null;
    const dueDate = isValidIsoDate(t.dueDate) ? String(t.dueDate) : null;
    const itemId = typeof t.itemId === 'string' && itemIds.has(t.itemId) ? t.itemId : null;
    tasks.push({
      id,
      label,
      kind: t.kind === 'requirement' ? 'requirement' : 'task',
      declaredStatus,
      statusSource: declaredStatus ? 'user' : null,
      dueDate,
      itemId,
      owner,
      ownerSource: owner ? 'explicit' : null,
      effortHours: positiveFinite(t.effortHours),
      cost: positiveFinite(t.cost),
      deadlineLinked: t.deadlineLinked === true
    });
  }

  const dependencies = [];
  const depIds = new Set();
  const rawDeps = Array.isArray(src.dependencies) ? src.dependencies.slice(0, 300) : [];
  for (const d of rawDeps) {
    if (!d || typeof d !== 'object') continue;
    const dependentId = cleanStr(d.dependentId, 40);
    if (!taskIds.has(dependentId)) { warnings.push('Dependency with an unknown task reference was skipped.'); continue; }
    let dependsOnId = cleanStr(d.dependsOnId, 40);
    if (dependsOnId && !taskIds.has(dependsOnId)) {
      warnings.push('Dependency prerequisite ID did not match a recorded task; treated as unspecified.');
      dependsOnId = null;
    }
    const externalLabel = !dependsOnId ? cleanStr(d.externalLabel, 200) || null : null;
    if (!dependsOnId && !externalLabel) { warnings.push('Dependency without a prerequisite was skipped.'); continue; }
    const externalStatus = EXTERNAL.includes(d.externalStatus) && d.externalStatus !== 'unknown' ? d.externalStatus : null;
    let id = cleanStr(d.id, 40);
    if (!/^dep_[a-z0-9]+$/i.test(id) || depIds.has(id)) id = uid('dep');
    depIds.add(id);
    dependencies.push({
      id,
      dependentId,
      dependsOnId,
      externalLabel,
      externalStatus,
      statusSource: dependsOnId ? 'user' : (externalStatus ? 'user' : null),
      note: cleanStr(d.note, 300) || null
    });
  }

  const blockers = [];
  const blockerIds = new Set();
  const rawBlockers = Array.isArray(src.blockers) ? src.blockers.slice(0, 300) : [];
  for (const b of rawBlockers) {
    if (!b || typeof b !== 'object') continue;
    const reason = cleanStr(b.reason, 400);
    if (!reason) { warnings.push('Blocker without a reason was skipped.'); continue; }
    let targetId = cleanStr(b.targetId, 40);
    if (!taskIds.has(targetId) && !depIds.has(targetId)) {
      warnings.push('Blocker with an unknown target was skipped.');
      continue;
    }
    let id = cleanStr(b.id, 40);
    if (!/^blk_[a-z0-9]+$/i.test(id) || blockerIds.has(id)) id = uid('blk');
    blockerIds.add(id);
    const owner = cleanStr(b.owner, 150) || null;
    blockers.push({
      id,
      targetId,
      reason,
      owner,
      ownerSource: owner ? 'explicit' : null,
      status: b.status === 'resolved' ? 'resolved' : 'active'
    });
  }

  const labelCounts = new Map();
  for (const t of tasks) {
    const k = t.label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    labelCounts.set(k, (labelCounts.get(k) || 0) + 1);
  }
  for (const [k, n] of labelCounts) {
    if (n > 1) warnings.push(`Multiple tasks share the label "${k}"; no automatic merge was performed.`);
  }

  return { version: 1, updatedAt: new Date().toISOString(), tasks, dependencies, blockers, warnings };
}
function detectCycles(map) {
  const tasks = Array.isArray(map && map.tasks) ? map.tasks : [];
  const deps = Array.isArray(map && map.dependencies) ? map.dependencies : [];
  const byId = Object.fromEntries(tasks.map(t => [t.id, t]));
  const edges = new Map();
  for (const d of deps) {
    if (!d.dependsOnId || !byId[d.dependentId] || !byId[d.dependsOnId]) continue;
    if (!edges.has(d.dependentId)) edges.set(d.dependentId, []);
    edges.get(d.dependentId).push(d.dependsOnId);
  }
  const state = new Map();
  const stack = [];
  const cycles = [];
  const seenCycle = new Set();
  function dfs(id) {
    state.set(id, 1);
    stack.push(id);
    for (const next of (edges.get(id) || [])) {
      const st = state.get(next) || 0;
      if (st === 1) {
        const idx = stack.indexOf(next);
        const cyc = stack.slice(idx).concat([next]);
        const key = cyc.slice(0, -1).slice().sort().join('|');
        if (!seenCycle.has(key)) { seenCycle.add(key); cycles.push(cyc); }
      } else if (st === 0) dfs(next);
    }
    stack.pop();
    state.set(id, 2);
  }
  for (const t of tasks) if (!state.get(t.id)) dfs(t.id);
  return cycles;
}
function deriveGraph(map) {
  const tasks = Array.isArray(map && map.tasks) ? map.tasks : [];
  const deps = Array.isArray(map && map.dependencies) ? map.dependencies : [];
  const blockers = Array.isArray(map && map.blockers) ? map.blockers : [];
  const byId = Object.fromEntries(tasks.map(t => [t.id, t]));
  const depById = Object.fromEntries(deps.map(d => [d.id, d]));
  const cycles = detectCycles(map);
  const cycleNodes = new Set();
  for (const c of cycles) for (const id of c) cycleNodes.add(id);
  const memo = new Map();
  const visiting = new Set();
  const inconsistentRecords = [];

  function resolve(id) {
    if (memo.has(id)) return memo.get(id).status;
    if (visiting.has(id)) return 'unknown';
    visiting.add(id);
    const task = byId[id];
    if (!task) { visiting.delete(id); return 'unknown'; }
    const edges = deps.filter(d => d.dependentId === id);
    const prereqs = edges.map(e => {
      const status = e.dependsOnId ? resolve(e.dependsOnId) : (e.externalStatus || 'unknown');
      const label = e.dependsOnId ? (byId[e.dependsOnId] ? byId[e.dependsOnId].label : NOT_SPECIFIED) : (e.externalLabel || NOT_SPECIFIED);
      const prereqTask = e.dependsOnId ? byId[e.dependsOnId] : null;
      const explicitBlocker = blockers.find(b => b.targetId === e.id && b.status === 'active');
      const owner = (explicitBlocker && explicitBlocker.owner) || (prereqTask && prereqTask.owner) || null;
      const ownerSource = (explicitBlocker && explicitBlocker.owner) ? 'blocker' : ((prereqTask && prereqTask.owner) ? 'task' : null);
      return {
        edgeId: e.id,
        label,
        status,
        obviousBlocker: status !== 'completed',
        reason: status !== 'completed' ? `${label} (${status})` : null,
        owner,
        ownerSource,
        ownerText: owner || NOT_SPECIFIED
      };
    });
    const unmet = prereqs.filter(p => p.status !== 'completed');
    const activeBlockers = blockers.filter(b => (b.targetId === id || (depById[b.targetId] && depById[b.targetId].dependentId === id)) && b.status === 'active');
    let status;
    if (task.declaredStatus === 'completed') {
      status = 'completed';
      if (unmet.length) inconsistentRecords.push(`${task.label} is explicitly completed but has unmet recorded dependencies.`);
    } else if (task.declaredStatus === 'blocked') status = 'blocked';
    else if (unmet.some(p => p.status === 'pending' || p.status === 'blocked') || activeBlockers.length) status = 'blocked';
    else if (unmet.length || cycleNodes.has(id)) status = 'unknown';
    else if (task.declaredStatus === 'pending') status = 'pending';
    else status = 'unknown';
    const knownBlockers = [];
    for (const p of unmet) {
      knownBlockers.push({ kind: 'prerequisite', label: p.label, status: p.status, reason: p.reason, owner: p.owner, ownerSource: p.ownerSource, ownerText: p.ownerText });
    }
    for (const b of activeBlockers) {
      knownBlockers.push({ kind: 'explicit_blocker', label: b.reason, status: 'active', reason: b.reason, owner: b.owner || null, ownerSource: b.owner ? 'blocker' : null, ownerText: b.owner || NOT_SPECIFIED });
    }
    const result = {
      id,
      label: task.label,
      task,
      status,
      prereqs,
      knownBlockers,
      cycleInvolved: cycleNodes.has(id)
    };
    memo.set(id, result);
    visiting.delete(id);
    return status;
  }

  const nodes = tasks.map(t => { resolve(t.id); return memo.get(t.id); });
  return { byId, nodes, cycles, inconsistentRecords };
}
function buildChain(nodeId, graph, map) {
  const deps = Array.isArray(map && map.dependencies) ? map.dependencies : [];
  const byId = graph.byId;
  const visited = new Set();
  const edges = [];
  const blockers = [];
  let cycleStopped = false;
  function walk(id) {
    if (visited.has(id)) { cycleStopped = true; return; }
    visited.add(id);
    const outgoing = deps.filter(d => d.dependentId === id);
    for (const e of outgoing) {
      const depLabel = byId[id] ? byId[id].label : NOT_SPECIFIED;
      let prereqLabel = e.externalLabel || NOT_SPECIFIED;
      let prereqStatus = e.externalStatus || 'unknown';
      let prereqOwner = null;
      if (e.dependsOnId && byId[e.dependsOnId]) {
        const target = graph.nodes.find(n => n.id === e.dependsOnId);
        prereqLabel = byId[e.dependsOnId].label;
        prereqStatus = target ? target.status : 'unknown';
        prereqOwner = byId[e.dependsOnId].owner || null;
      }
      const explicit = (map.blockers || []).filter(b => (b.targetId === e.id || b.targetId === id) && b.status === 'active');
      const owner = (explicit.find(b => b.owner) || {}).owner || prereqOwner || null;
      const ownerText = owner || NOT_SPECIFIED;
      edges.push({
        dependentLabel: depLabel,
        dependsOnLabel: prereqLabel,
        dependsOnStatus: prereqStatus,
        dependencyStatus: prereqStatus === 'completed' ? 'completed' : (prereqStatus === 'unknown' ? NOT_SPECIFIED : prereqStatus),
        blockerText: prereqStatus !== 'completed' ? `${prereqLabel} (${prereqStatus})` : 'None — dependency completed',
        ownerText,
        ownerStated: !!owner
      });
      for (const b of explicit) {
        blockers.push({ reason: b.reason, targetLabel: depLabel, owner: b.owner || null, ownerText: b.owner || NOT_SPECIFIED, ownerStated: !!b.owner });
      }
      if (e.dependsOnId && byId[e.dependsOnId]) walk(e.dependsOnId);
    }
  }
  walk(nodeId);
  return { edges, blockers, cycleStopped };
}
function simulateDeadline(brief, inputMap, proposedRaw) {
  const map = validateDependencyMap(inputMap, brief);
  const graph = deriveGraph(map);
  const original = deadlineItemOf(brief);
  const proposedText = cleanStr(proposedRaw, 100) || NOT_SPECIFIED;
  const proposedIso = isValidIsoDate(proposedText) ? proposedText : null;
  const originalIso = original ? original.iso : null;
  if(!proposedIso) return {simulated:false,error:'Enter a valid proposed deadline date (YYYY-MM-DD).',affected:[],unknownImpact:[],knownNotAffected:[],originalDeadline:original||{value:NOT_SPECIFIED,status:NOT_SPECIFIED},proposedDeadline:proposedText,snapshotDigest:snapshotDigest(brief),dataQuality:{cycles:graph.cycles,warnings:map.warnings}};
  let direction = 'unknown';
  if (originalIso && proposedIso) direction = proposedIso < originalIso ? 'earlier' : (proposedIso > originalIso ? 'later' : 'same');
  if(direction==='same') return {simulated:false,error:'Proposed deadline is the same as the original — nothing to simulate.',affected:[],unknownImpact:[],knownNotAffected:[],originalDeadline:original,proposedDeadline:proposedText,snapshotDigest:snapshotDigest(brief),dataQuality:{cycles:graph.cycles,warnings:map.warnings}};
  const openDeadlineContradictions = (brief && brief.contradictions || []).filter(c => c && c.type === 'deadline' && (!c.status || c.status === 'Unresolved'));

  const explicitLinks = map.tasks.filter(t => t.deadlineLinked || (t.dueDate && ((originalIso && t.dueDate === originalIso) || (proposedIso && t.dueDate === proposedIso))));
  const scopeNote = explicitLinks.length
    ? `${explicitLinks.length} task(s) explicitly linked to the project deadline.`
    : 'No task explicitly linked to the project deadline; showing all non-completed recorded tasks as potentially affected. No dependency was inferred.';

  const affected = [];
  const unknownImpact = [];
  const knownNotAffected = [];
  let anyEffortOrCost = false;

  for (const node of graph.nodes) {
    const t = node.task;
    if (t.effortHours != null || t.cost != null) anyEffortOrCost = true;
    const base = {
      id: node.id,
      label: node.label,
      status: node.status,
      declaredStatus: t.declaredStatus || NOT_SPECIFIED,
      effortHours: t.effortHours,
      cost: t.cost,
      effortCostText: (t.effortHours == null && t.cost == null)
        ? UNAVAILABLE
        : `User-entered:${t.effortHours != null ? ` effortHours=${t.effortHours}` : ''}${t.cost != null ? ` cost=${t.cost}` : ''}`
    };
    if (node.status === 'completed') {
      knownNotAffected.push({ ...base, reason: 'Explicitly completed.' });
      continue;
    }
    if (explicitLinks.length && !explicitLinks.some(t2=>t2.id===node.id)) {
      knownNotAffected.push({ ...base, reason: 'Not explicitly linked to the project deadline.' });
      continue;
    }
    if (node.status === 'unknown') {
      // No status recorded: still list as affected, status not specified.
      const chain = buildChain(node.id, graph, map);
      affected.push({ ...base, status:'not specified', chain,
        explanation: `${node.label} — status: not specified; owner: ${t.owner||'not specified'}. Original deadline: ${original ? original.value+' ('+original.status+')' : NOT_SPECIFIED}. Proposed: ${proposedText} (SIMULATED ONLY). Effort/cost: ${base.effortCostText}.`,
        contributingBlockers: [] });
      continue;
    }
    const chain = buildChain(node.id, graph, map);
    const unmetEdges = chain.edges.filter(e => e.dependencyStatus !== 'completed');
    const explanations = [];
    explanations.push(`${node.label} — recorded status: ${node.status}.`);
    if (!chain.edges.length) explanations.push('Recorded dependencies: Not specified (no dependency recorded).');
    else {
      for (const e of chain.edges) {
        explanations.push(`Depends on ${e.dependsOnLabel} (${e.dependsOnStatus}); ${e.blockerText}; blocker owner: ${e.ownerText}.`);
      }
    }
    for (const b of chain.blockers) {
      explanations.push(`Explicit blocker: "${b.reason}" for ${b.targetLabel}; blocker owner: ${b.ownerText}.`);
    }
    if (!unmetEdges.length && !chain.blockers.length && node.status === 'blocked') {
      explanations.push('Status is blocked, but blocker responsible: Not specified.');
    }
    if (chain.cycleStopped) explanations.push('Circular dependency recorded — chain truncated; human resolution required.');
    explanations.push(`Original deadline: ${original ? `${original.value} (${original.status})` : NOT_SPECIFIED}. Proposed deadline: ${proposedText} (SIMULATED ONLY — not saved).`);
    if (direction === 'unknown') explanations.push('Deadline comparison: not calculable from the recorded information; no numeric delay is inferred.');
    else explanations.push(`Deadline direction: ${direction}. No completion dates, hours, costs, or delays were calculated.`);
    if (!anyEffortOrCost) explanations.push('Effort/cost: Unavailable — no user-entered estimate; no numeric impact calculated.');
    else explanations.push(`Effort/cost: ${base.effortCostText}; no numeric impact calculated from assumptions.`);
    affected.push({
      ...base,
      chain,
      explanation: explanations.join(' '),
      contributingBlockers: chain.edges.filter(e => e.dependencyStatus !== 'completed').map(e => ({ label: e.blockerText, ownerText: e.ownerText, ownerStated: e.ownerStated }))
        .concat(chain.blockers.map(b => ({ label: b.reason, ownerText: b.ownerText, ownerStated: b.ownerStated })))
    });
  }

  const dependencyRows = [];
  for (const e of (map.dependencies || [])) {
    const dependent = graph.byId[e.dependentId];
    if (!dependent) continue;
    const prereqLabel = e.dependsOnId ? (graph.byId[e.dependsOnId] ? graph.byId[e.dependsOnId].label : NOT_SPECIFIED) : (e.externalLabel || NOT_SPECIFIED);
    const prereqStatus = e.dependsOnId
      ? (graph.nodes.find(n => n.id === e.dependsOnId) || {}).status || 'unknown'
      : (e.externalStatus || 'unknown');
    const explicit = (map.blockers || []).find(b => b.targetId === e.id && b.status === 'active');
    const prereqNode = e.dependsOnId ? graph.byId[e.dependsOnId] : null;
    const owner = (explicit && explicit.owner) || (prereqNode && prereqNode.owner) || null;
    dependencyRows.push({
      id: e.id,
      taskId: e.dependentId,
      taskLabel: dependent.label,
      dependsOnLabel: prereqLabel,
      status: prereqStatus === 'unknown' ? NOT_SPECIFIED : prereqStatus,
      blockerText: prereqStatus === 'completed' ? 'None — dependency completed' : (explicit ? explicit.reason : `${prereqLabel} (${prereqStatus})`),
      ownerText: owner || NOT_SPECIFIED,
      ownerStated: !!owner
    });
  }

  return {
    simulated: true,
    readOnly: true,
    simulatedBanner: 'SIMULATION ONLY — actual project deadline, approved brief, and Baseline Snapshot are unchanged.',
    originalDeadline: original || { itemId: null, label: NOT_SPECIFIED, value: NOT_SPECIFIED, status: NOT_SPECIFIED, iso: null, evidenceQuote: '' },
    proposedDeadline: proposedText,
    proposedIso,
    direction,
    scopeNote,
    affected,
    unknownImpact,
    knownNotAffected,
    dependencyRows,
    effortCostAvailability: anyEffortOrCost
      ? 'Some tasks have user-entered effort or cost values; no new numeric impact was calculated.'
      : 'Unavailable — no user-entered effort or cost values; no numeric impact calculated.',
    dataQuality: {
      cycles: graph.cycles,
      inconsistentRecords: graph.inconsistentRecords,
      warnings: map.warnings,
      openDeadlineContradictions: openDeadlineContradictions.length
    },
    snapshotDigest: snapshotDigest(brief)
  };
}

module.exports = {
  emptyDependencyMap,
  validateDependencyMap,
  deriveGraph,
  detectCycles,
  simulateDeadline,
  deadlineItemOf,
  snapshotDigest,
  NOT_SPECIFIED,
  UNAVAILABLE
};
