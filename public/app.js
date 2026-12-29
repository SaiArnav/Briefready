(() => {
  const $ = (id) => document.getElementById(id);
  const THEME_KEY = 'briefready_theme';
  function applyTheme(theme) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    const btn = $('btnTheme');
    if (btn) {
      const icon = btn.querySelector('.theme-icon');
      const dark = t === 'dark';
      if (icon) icon.textContent = dark ? '☀' : '☾';
      btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      btn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
      btn.setAttribute('aria-pressed', String(dark));
    }
  }
  function initTheme() {
    let saved = 'light';
    try { saved = localStorage.getItem(THEME_KEY) || 'light'; } catch {}
    applyTheme(saved);
    const btn = $('btnTheme');
    if (btn) btn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(THEME_KEY, next); } catch {}
      applyTheme(next);
    });
  }
  // theme handled by theme.js (single bottom-right toggle)
  const state = { briefId: null, brief: null, result: null, selectedItemId: null, snapshotLoaded: null, activeTab: 'all', role:'general', domain:'general' };
  const emptyDepMap = () => ({ version:1, updatedAt:null, tasks:[], dependencies:[], blockers:[], warnings:[] });
  let depMap = emptyDepMap();
  let depLoadedFor = null;
  let silenceReport = null;
  let silenceLoadedFor = null;
  /* ---------- Profile accounts ---------- */
  const authState = { token: localStorage.getItem('briefready_token') || '', user: null, mode: 'login', role: 'freelancer', profileRole: 'freelancer' };
  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (authState.token) headers.Authorization = 'Bearer ' + authState.token;
    const res = await window.fetch(url, { ...options, headers });
    if (res.status === 401 && !String(url).includes('/api/auth/')) {
      setUser(null);
      showAuth();
    }
    return res;
  }
  function setUser(user, token) {
    authState.user = user;
    if (token !== undefined) {
      authState.token = token || '';
      if (token) localStorage.setItem('briefready_token', token);
      else localStorage.removeItem('briefready_token');
    }
    state.role = user ? user.role : 'general';
    $('userName').textContent = user ? user.name : 'Guest';
    $('userRole').textContent = user ? user.roleLabel : 'Not logged in';
    $('userAvatar').textContent = user ? user.name.trim().charAt(0).toUpperCase() : '?';
    document.body.classList.toggle('logged-in', !!user);
    showAnalyzeHint();
  }
  function draftKey() { return authState.user ? 'briefready_draft_' + authState.user.id : null; }
  function saveDraft() { const k = draftKey(); if (!k) return; try { localStorage.setItem(k, $('sourceText').value); } catch {} }
  function restoreDraft() { const k = draftKey(); if (!k) return; try { const v = localStorage.getItem(k); if (v && !$('sourceText').value) { $('sourceText').value = v; } } catch {} }
  function showAuth() { $('authOverlay').classList.remove('hidden'); document.body.classList.add('auth-open'); setTimeout(()=>{ const e=$('authEmail'); if(e) e.focus(); },0); }
  function hideAuth() { const btn = document.activeElement && document.activeElement.id ? document.activeElement : $('authSubmit'); if (window.briefWaveFrom) window.briefWaveFrom(btn); $('authOverlay').classList.add('hidden'); document.body.classList.remove('auth-open'); }
  function setAuthMode(mode) {
    authState.mode = mode;
    $('tabLogin').classList.toggle('active', mode === 'login');
    $('tabRegister').classList.toggle('active', mode === 'register');
    $('tabLogin').setAttribute('aria-pressed', String(mode === 'login'));
    $('tabRegister').setAttribute('aria-pressed', String(mode === 'register'));
    $('authNameWrap').classList.toggle('hidden', mode === 'login');
    $('authRoleWrap').classList.toggle('hidden', mode === 'login');
    $('authSubmit').textContent = mode === 'login' ? 'Log in →' : 'Create profile →';
    $('authPassword').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    $('authError').classList.add('hidden');
  }
  function pickRole(gridId, role, key) {
    authState[key] = role;
    document.querySelectorAll('#' + gridId + ' .role-card').forEach(c => { const on = c.dataset.role === role; c.classList.toggle('selected', on); c.setAttribute('aria-pressed', String(on)); });
  }
  async function doAuth(payload, endpoint) {
    const r = await window.fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await r.json();
    if (!data.ok) throw new Error(data.error || 'Something went wrong.');
    setUser(data.user, data.token);
    hideAuth();
    restoreDraft();
    refreshProfileOnCurrentAnalysis();
  }
  $('tabLogin').addEventListener('click', () => setAuthMode('login'));
  $('tabRegister').addEventListener('click', () => setAuthMode('register'));
  document.querySelectorAll('#roleGrid .role-card').forEach(c => c.addEventListener('click', () => pickRole('roleGrid', c.dataset.role, 'role')));
  document.querySelectorAll('#profileRoleGrid .role-card').forEach(c => c.addEventListener('click', () => pickRole('profileRoleGrid', c.dataset.role, 'profileRole')));
  pickRole('roleGrid', 'freelancer', 'role');
  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('authError'); err.classList.add('hidden');
    try {
      if (authState.mode === 'register') {
        await doAuth({ name: $('authName').value, email: $('authEmail').value, password: $('authPassword').value, role: authState.role }, '/api/auth/register');
      } else {
        await doAuth({ email: $('authEmail').value, password: $('authPassword').value }, '/api/auth/login');
      }
    } catch (ex) { err.textContent = friendlyError(ex, 'Something went wrong. Please try again.'); err.classList.remove('hidden'); $('authOverlay').querySelector('.auth-card').classList.remove('shake'); void $('authOverlay').offsetWidth; $('authOverlay').querySelector('.auth-card').classList.add('shake'); }
  });
  $('btnDemo').addEventListener('click', async () => {
    try { await doAuth({ email: 'demo@briefready.app', password: 'demo1234' }, '/api/auth/login'); }
    catch (ex) { const err = $('authError'); err.textContent = friendlyError(ex, 'Something went wrong. Please try again.'); err.classList.remove('hidden'); }
  });
  $('btnLogout').addEventListener('click', async () => {
    try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch {}
    setUser(null, '');
    showAuth();
  });
  $('userChip').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('userChip').click(); } });
  $('userChip').addEventListener('click', () => {
    if (!authState.user) { showAuth(); return; }
    $('profileName').value = authState.user.name;
    pickRole('profileRoleGrid', authState.user.role, 'profileRole');
    $('profileModal').classList.remove('hidden');
  });
  $('btnCloseProfile').addEventListener('click', () => $('profileModal').classList.add('hidden'));
  $('btnSaveProfile').addEventListener('click', async () => {
    try {
      const r = await apiFetch('/api/auth/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('profileName').value, role: authState.profileRole }) });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Could not save profile');
      setUser(data.user);
      $('profileModal').classList.add('hidden');
      burstStamps(3);
      refreshProfileOnCurrentAnalysis();
    } catch (ex) { const err = $('profileError'); err.textContent = friendlyError(ex, 'Something went wrong. Please try again.'); err.classList.remove('hidden'); }
  });
  $('navMyBriefs').addEventListener('click', async () => {
    $('briefsModal').classList.remove('hidden');
    const list = $('briefsList');
    list.innerHTML = '<p class="muted small">Loading your briefs…</p>';
    try {
      const r = await apiFetch('/api/briefs');
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Could not load briefs');
      if (!data.briefs.length) { list.innerHTML = '<p class="muted small">No briefs yet. Analyse a request and it will be saved here.</p>'; return; }
      list.innerHTML = data.briefs.map(b => `
        <button type="button" class="brief-row" data-id="${escapeHtml(b.id)}">
          <span class="badge ${b.status === 'approved' ? 'Confirmed' : 'Unclear'}">${escapeHtml(b.status)}</span>
          <span class="brief-preview">${escapeHtml(b.preview || '(no text)')}…</span>
          <span class="muted small">${new Date(b.createdAt).toLocaleDateString()}</span>
        </button>`).join('');
      list.querySelectorAll('.brief-row').forEach(row => row.addEventListener('click', async () => {
        const rr = await apiFetch('/api/brief/' + row.dataset.id);
        const dd = await rr.json();
        if (!dd.ok) { showError(dd.error || 'Could not open brief'); return; }
        state.briefId = dd.brief.id; state.brief = dd.brief; state.result = dd.brief;
        sourceText.value = dd.brief.source || '';
        updateAnalyzeState();
        $('briefsModal').classList.add('hidden');
        renderAll();
        showView('workspace');
      }));
    } catch (ex) { list.innerHTML = '<p class="muted small">' + escapeHtml(friendlyError(ex, 'Something went wrong. Please try again.')) + '</p>'; }
  });
  $('btnCloseBriefs').addEventListener('click', () => $('briefsModal').classList.add('hidden'));
  async function initAuth() {
    const params = new URLSearchParams(window.location.search);
    const googleStatus = params.get('google');
    // Always show login first on load/refresh. Do not auto-enter from a stored session.
    if (params.get('token') || googleStatus) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    if (authState.token) {
      try {
        const r = await apiFetch('/api/auth/me');
        const data = await r.json().catch(() => null);
        if (r.ok && data && data.ok && data.user) {
          setUser(data.user);
          hideAuthSilent();
          restoreDraft();
        } else { setUser(null, ''); showAuth(); }
      } catch { setUser(null, ''); showAuth(); }
    } else showAuth();
    if (googleStatus) {
      const messages = {
        not_configured: 'Google login is not set up yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server (see README).',
        cancelled: 'Google sign-in was cancelled.',
        expired: 'Google sign-in expired. Please try again.',
        failed: 'Google sign-in failed. Please try again or use email.',
      };
      setTimeout(() => { const err = $('authError'); if (!err) return; err.textContent = messages[googleStatus] || messages.failed; err.classList.remove('hidden'); }, 400);
    }
  }
  function hideAuthSilent() { $('authOverlay').classList.add('hidden'); document.body.classList.remove('auth-open'); }

  /* ---------- Motion & interaction ---------- */
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function burstStamps(n = 14) {
    if (reducedMotion) return;
    const words = ['CONFIRMED', 'UNCLEAR', 'MISSING', 'EVIDENCE ✓', 'TBC'];
    for (let i = 0; i < n; i++) {
      const el = document.createElement('span');
      el.className = 'burst-stamp';
      el.textContent = words[i % words.length];
      el.style.left = (15 + Math.random() * 70) + 'vw';
      el.style.top = (55 + Math.random() * 30) + 'vh';
      el.style.setProperty('--dx', (Math.random() * 260 - 130) + 'px');
      el.style.setProperty('--dy', (-(140 + Math.random() * 220)) + 'px');
      el.style.setProperty('--rot', (Math.random() * 50 - 25) + 'deg');
      el.style.animationDelay = (Math.random() * 0.25) + 's';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 1900);
    }
  }
  /* Success celebration: button morph + stamp slam on panel + burst */
  function celebrate(btn, doneLabel, panelEl, stampText, stampClass) {
    if (btn) {
      const original = btn.dataset.label || btn.textContent;
      btn.dataset.label = original;
      btn.textContent = doneLabel;
      btn.classList.add('success-morph');
      setTimeout(() => { btn.textContent = original; btn.classList.remove('success-morph'); }, 2600);
    }
    if (panelEl) {
      panelEl.querySelectorAll('.success-stamp').forEach(el => el.remove());
      const stamp = document.createElement('div');
      stamp.className = 'success-stamp ' + (stampClass || 'green');
      stamp.textContent = stampText;
      panelEl.appendChild(stamp);
      panelEl.classList.add('beam-on');
      setTimeout(() => panelEl.classList.remove('beam-on'), 4200);
      setTimeout(() => stamp.classList.add('fade-out'), 3200);
      setTimeout(() => stamp.remove(), 3900);
    }
    burstStamps(10);
  }

  /* ---------- Pages: Home / Workspace ---------- */
  function showView(name) {
    ['home', 'workspace'].forEach(v => {
      const el = $('view-' + v);
      if (el) el.classList.toggle('hidden', v !== name);
    });
    document.querySelectorAll('.nav-link[data-view]').forEach(link => {
      const on = link.dataset.view === name;
      link.classList.toggle('active', on);
      if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
    if (window.location.hash !== '#' + name) history.replaceState({}, '', '#' + name);
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    document.querySelectorAll('#view-' + name + ' .reveal').forEach(el => el.classList.add('revealed'));
    if (window.gsap) window.gsap.set('#view-' + name + ' .panel', { clearProps: 'opacity,transform' });
    if (window.ScrollTrigger) setTimeout(() => window.ScrollTrigger.refresh(), 80);
    showAnalyzeHint();
  }
  window.showView = showView;
  document.querySelectorAll('.nav-link[data-view]').forEach(link =>
    link.addEventListener('click', () => showView(link.dataset.view)));
  const brandEl = document.querySelector('.brand');
  if (brandEl) { brandEl.style.cursor = 'pointer'; brandEl.addEventListener('click', () => showView('home')); }

  function initMotion() {
    // ticker
    const track = $('tickerTrack');
    if (track) {
      const chunk = 'NEVER GUESS ✦ ALWAYS CLARIFY ✦ CONFIRMED · UNCLEAR · MISSING ✦ EVIDENCE OR IT DIDN’T HAPPEN ✦ ';
      track.textContent = chunk.repeat(6);
    }
    // cursor spotlight
    if (!reducedMotion) {
      window.addEventListener('pointermove', (e) => {
        document.documentElement.style.setProperty('--mx', e.clientX + 'px');
        document.documentElement.style.setProperty('--my', e.clientY + 'px');
      }, { passive: true });
      // verdict card tilt
      const card = document.querySelector('.verdict-card');
      if (card) {
        card.addEventListener('pointermove', (e) => {
          const r = card.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width - 0.5;
          const y = (e.clientY - r.top) / r.height - 0.5;
          card.style.transform = `rotate(1.2deg) perspective(900px) rotateY(${x * 4}deg) rotateX(${-y * 4}deg)`;
        });
        card.addEventListener('pointerleave', () => { card.style.transform = ''; });
      }
      // magnetic primary buttons
      document.querySelectorAll('.btn.primary.magnetic-none').forEach(btn => {
        btn.addEventListener('pointermove', (e) => {
          const r = btn.getBoundingClientRect();
          btn.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.12}px, ${(e.clientY - r.top - r.height / 2) * 0.18}px)`;
        });
        btn.addEventListener('pointerleave', () => { btn.style.transform = ''; });
      });
    }
    // verdict stamps act as filters
    document.querySelectorAll('.verdict-row').forEach((row, i) => {
      row.style.cursor = 'pointer';
      row.title = 'Click to filter the analysis';
      row.addEventListener('click', () => {
        const tabs = ['Confirmed', 'Unclear', 'Missing'];
        const tab = document.querySelector(`#statusTabs .tab[data-tab="${tabs[i]}"]`);
        showView('workspace'); if (tab) setTimeout(() => tab.click(), 120);
      });
    });
    // scroll reveal
    const io = new IntersectionObserver((entries) => {
      entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('revealed'); io.unobserve(en.target); } });
    }, { threshold: 0.08 });
    document.querySelectorAll('.panel, .strip').forEach(el => { el.classList.add('reveal'); io.observe(el); });
  }


  const sourceText = $('sourceText');
  const fileInput = $('fileInput');
  const fileName = $('fileName');
  const btnAnalyze = $('btnAnalyze');
  const btnClear = $('btnClear');
  const inputError = $('inputError');
  const domainSelect = $('domainSelect');
  const domainSearch = $('domainSearch');
  const giveUsList = $('giveUsList');

  function getProfile(){ return { role: state.role || 'general', domain: (domainSelect && domainSelect.value) || 'general' }; }

  function filterSelect(selectEl, query){
    const q = String(query||'').toLowerCase().trim();
    let firstVisible = null;
    Array.from(selectEl.options).forEach(opt => {
      const match = !q || opt.text.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q);
      opt.hidden = !match;
      opt.style.display = match ? '' : 'none';
      if (match && !firstVisible) firstVisible = opt;
    });
    // if current selection hidden, move to first visible
    if (selectEl.selectedOptions[0] && selectEl.selectedOptions[0].hidden && firstVisible) selectEl.value = firstVisible.value;
  }
  if (domainSearch) domainSearch.addEventListener('input', ()=> filterSelect(domainSelect, domainSearch.value));

  function renderGiveUs(items){
    const list = items || [];
    if (!giveUsList) return;
    if (!list.length) { giveUsList.innerHTML = '<span class="muted">No extra prompts for this type.</span>'; return; }
    giveUsList.innerHTML = list.map(g => `
      <button type="button" class="giveus-item ${g.present?'present':'missing'}" data-insert="${escapeHtml(g.insert||'')}" data-present="${g.present?'1':'0'}">
        <span class="giveus-tick">${g.present ? '✓' : '+'}</span>
        <span class="giveus-label">${escapeHtml(g.label)}</span>
        <span class="giveus-hint">${g.present ? 'found in analysis' : 'click to add'}</span>
      </button>`).join('');
    giveUsList.querySelectorAll('.giveus-item').forEach(btn => btn.addEventListener('click', () => {
      if (btn.dataset.present === '1') return;
      const ins = btn.dataset.insert || '';
      if (!ins) return;
      const cur = sourceText.value;
      const needsNl = cur.length && !cur.endsWith('\n');
      sourceText.value = cur + (needsNl ? '\n' : '') + ins;
      updateAnalyzeState();
      sourceText.focus();
      // Insert starter label only; tick appears only after re-analysis finds a real value.
    }));
  }

  function localGiveUs(){
    // Before analysis, keep items missing/click-to-add. Ticks come from analysis results.
    const domain = (domainSelect && domainSelect.value) || 'general';
    const common = [
      {label:'Number of pages', key:'pages', insert:'Number of pages: ', present:false},
      {label:'Domain name (website address)', key:'domain', insert:'Domain name: ', present:false},
      {label:'Business address', key:'address', insert:'Business address: ', present:false},
      {label:'Phone number', key:'phone', insert:'Phone: ', present:false},
      {label:'Social media links', key:'social', insert:'Social links: ', present:false},
      {label:'Logo ready?', key:'logo', insert:'Logo: (ready / need help)\n', present:false},
      {label:'Photos ready?', key:'photos', insert:'Photos: (ready / need help)\n', present:false}
    ];
    const byDomain = {
      restaurant: [{label:'Reservation/booking needed?', key:'booking', insert:'Booking needed: (yes/no)\n', present:false}, {label:'Menu items and prices', key:'menu', insert:'Menu and prices: ', present:false}],
      clinic: [{label:'Appointment booking needed?', key:'booking', insert:'Appointment booking: (yes/no)\n', present:false}],
      ecommerce: [{label:'Number of products', key:'products', insert:'Number of products: ', present:false}, {label:'Payment method', key:'payment', insert:'Payment method: ', present:false}],
      salon: [{label:'Services and prices', key:'services', insert:'Services and prices: ', present:false}],
      gym: [{label:'Membership plans', key:'plans', insert:'Membership plans: ', present:false}],
      real_estate: [{label:'Property listings count', key:'listings', insert:'Number of properties: ', present:false}],
      education: [{label:'Courses list', key:'courses', insert:'Courses: ', present:false}],
      portfolio: [{label:'Work samples ready?', key:'samples', insert:'Work samples: (ready / need help)\n', present:false}],
      general: [], other: []
    };
    return [...common, ...(byDomain[domain]||[])];
  }

  async function refreshProfileOnCurrentAnalysis(){
    if (!state.briefId) { renderGiveUs(localGiveUs()); return; }
    const p = getProfile();
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/profile`, {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(p)});
      const data = await r.json();
      if (!data.ok) throw new Error(data.error||'Could not update profile');
      state.brief = data.brief; state.result = data.brief;
      renderAll();
    } catch(e) { showError(friendlyError(e, 'Something went wrong. Please try again.')); }
  }
  if (domainSelect) domainSelect.addEventListener('change', () => { state.domain = domainSelect.value; renderGiveUs(localGiveUs()); refreshProfileOnCurrentAnalysis(); });
  // initial
  renderGiveUs(localGiveUs());

  function showError(msg){ const text = msg ? friendlyError(msg, 'Something went wrong. Please try again.') : ''; inputError.textContent = text; inputError.classList.toggle('hidden', !text); }
  function setLoading(on){
    $('analysisEmpty').classList.toggle('hidden', on || !!state.result);
    $('analysisLoading').classList.toggle('hidden', !on);
    $('analysisResults').classList.toggle('hidden', on || !state.result);
  }
  function escapeHtml(s){ return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function friendlyError(ex, fallback){
    const fallbackMsg = fallback || 'Something went wrong. Please try again.';
    const raw = (ex && typeof ex === 'object' && 'message' in ex) ? ex.message : ex;
    const msg = String(raw == null ? '' : raw).trim();
    if (!msg) return fallbackMsg;
    if (/Cannot\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/i.test(msg)) return fallbackMsg;
    if (/\bTypeError\b|\bReferenceError\b|\bSyntaxError\b|\bRangeError\b|\bURIError\b|\bat\s+\S+|Failed to fetch|NetworkError|Load failed|ECONN|ENOTFOUND|EAI_AGAIN/i.test(msg)) return fallbackMsg;
    if (/^<!doctype|^<html/i.test(msg) || msg.length > 180) return fallbackMsg;
    return msg;
  }
  function showAnalyzeHint(){
    try {
      const el = $('inputHint');
      if (!el) return;
      const hasUser = !!(authState && authState.user);
      const textEl = (typeof sourceText !== 'undefined' && sourceText) ? sourceText : $('sourceText');
      const fileEl = (typeof fileInput !== 'undefined' && fileInput) ? fileInput : $('fileInput');
      const hasText = !!(textEl && String(textEl.value || '').trim());
      const hasFile = !!(fileEl && fileEl.files && fileEl.files[0]);
      el.classList.toggle('hidden', !(hasUser && !hasText && !hasFile));
    } catch (_) { /* hint is non-critical */ }
  }

  function updateAnalyzeState(){ btnAnalyze.disabled = !sourceText.value.trim() && !fileInput.files[0]; showAnalyzeHint(); }
  sourceText.addEventListener('input', () => { updateAnalyzeState(); showError(''); saveDraft(); });
  fileInput.addEventListener('change', async () => {
    showError('');
    const f = fileInput.files[0];
    fileName.textContent = f ? f.name : 'No file chosen';
    if (!f) { updateAnalyzeState(); return; }
    // parse file immediately to extract text
    try {
      btnAnalyze.disabled = true;
      fileName.textContent = f.name + ' (reading…)';
      const fd = new FormData(); fd.append('file', f);
      const r = await apiFetch('/api/parse', { method:'POST', body: fd });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Could not read file.');
      sourceText.value = data.text;
      fileName.textContent = `${f.name} (${data.meta.type.toUpperCase()}${data.meta.pages?`, ${data.meta.pages} page(s)`:''})`;
      showError('');
    } catch(e) {
      fileInput.value = '';
      fileName.textContent = 'No file chosen';
      showError(friendlyError(e, 'Something went wrong. Please try again.'));
    }
    updateAnalyzeState();
  });

  btnClear.addEventListener('click', () => {
    sourceText.value=''; fileInput.value=''; fileName.textContent='No file chosen'; showError(''); updateAnalyzeState();
  });

  $('btnNew').addEventListener('click', () => {
    state.briefId = null; state.brief = null; state.result = null; state.selectedItemId = null; state.snapshotLoaded = null;
    sourceText.value = ''; fileInput.value = ''; fileName.textContent = 'No file chosen';
    showError(''); updateAnalyzeState(); renderGiveUs(localGiveUs());
    const rt=$('replyText'); if(rt) rt.value='';
    depMap = emptyDepMap(); depLoadedFor = null; silenceReport = null; silenceLoadedFor = null;
    $('analysisEmpty').classList.remove('hidden');
    $('analysisLoading').classList.add('hidden');
    $('analysisResults').classList.add('hidden');
    showView('workspace');
    setTimeout(() => sourceText.focus(), 350);
  });

  // Samples
  const samples = {
    priya: `Hi, I need a website for my restaurant. Maybe 5 pages. I want online ordering and a menu. No online payments for now. Can you make it look modern and simple? Launch next month. Budget is flexible. Thanks, Priya`,
    contradiction: `Hi, I need a website for my business. We need 5 pages. Launch is next month. Actually we need it in 10 days. Budget is $2000. Also budget is $500. We want it on WordPress. Actually make it custom React. Thanks.`,
    vague: `Need a cool modern app, simple and fast. Make it professional and user-friendly. ASAP. Cheap if possible.`
  };
  document.querySelectorAll('[data-sample]').forEach(btn => btn.addEventListener('click', () => {
    sourceText.value = samples[btn.dataset.sample] || '';
    updateAnalyzeState(); showError('');
  }));

  async function analyze() {
    const text = sourceText.value.trim();
    if (!text) { showError('Please paste or upload a client request before analysing.'); return; }
    showError(''); setLoading(true);
    try {
      const profile = getProfile();
      const r = await apiFetch('/api/analyze', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ text, meta:{type: fileInput.files[0] ? 'upload':'paste', name: fileInput.files[0]?.name || 'pasted text', role: profile.role, domain: profile.domain} }) });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Analysis failed.');
      state.briefId = data.id;
      state.brief = data.result;
      state.result = data.result;
      renderAll();
      celebrate(btnAnalyze, '✓ Analysed', document.querySelectorAll('.grid .panel')[1], 'ANALYSED ✓', 'amber');
    } catch(e) {
      showError(friendlyError(e, 'Something went wrong. Please try again.'));
      state.result = null; state.briefId = null; state.brief = null;
      $('analysisEmpty').classList.remove('hidden');
      $('analysisResults').classList.add('hidden');
    } finally {
      setLoading(false);
    }
  }
  btnAnalyze.addEventListener('click', analyze);

  function renderAll(){
    const r = state.result; if (!r) return;
    $('analysisEmpty').classList.add('hidden');
    $('analysisResults').classList.remove('hidden');
    renderSummary(r);
    renderItems(r);
    renderContradictions(r);
    renderVague(r);
    renderQuestions(r);
    renderGate(r);
    renderReply(r);
    renderDependencyMap();
    renderSilence();
    renderSource(r);
    renderGiveUs(r.profile && Array.isArray(r.profile.giveUs) ? r.profile.giveUs : localGiveUs());
    $('btnParseReply').disabled = !state.briefId;
    $('btnRunGate').disabled = false;
    $('btnApprove').disabled = false;
    $('btnCopyMsg').disabled = !(r.message);
    const approved = r.status === 'approved';
    $('btnExportMd').disabled = !approved;
    $('btnExportPdf').disabled = !approved;
    $('btnExportDocx').disabled = !approved;
    if ($('btnExportSnapshot')) $('btnExportSnapshot').disabled = !approved;
    $('btnScopeCheck').disabled = false;
    $('approveStatus').textContent = r.status === 'approved' ? `Approved ${r.approvedAt? new Date(r.approvedAt).toLocaleString():''}` : 'Not approved yet.';
  }

  function renderSummary(r){
    const s = r.summary || {};
    $('cAll').textContent = s.total ?? r.items.length;
    $('cConfirmed').textContent = s.confirmed ?? r.items.filter(i=>i.status==='Confirmed').length;
    $('cUnclear').textContent = s.unclear ?? r.items.filter(i=>i.status==='Unclear').length;
    $('cMissing').textContent = s.missing ?? r.items.filter(i=>i.status==='Missing').length;
    $('cContra').textContent = s.contradictions ?? (r.contradictions||[]).length;
    $('summaryPills').innerHTML = `
      <span class="pill"><span style="color:var(--green2)">${s.confirmed||0}</span> confirmed</span>
      <span class="pill"><span style="color:var(--amber)">${s.unclear||0}</span> unclear</span>
      <span class="pill"><span style="color:var(--red)">${s.missing||0}</span> missing</span>`;
  }

  function renderItems(r){
    const tab = state.activeTab;
    const list = $('itemsList');
    const items = (r.items||[]).filter(it => tab==='all' ? true : it.status===tab);
    if (tab === 'contradictions') { list.innerHTML = '<div class="muted small">See conflicts below.</div>'; return; }
    if (!items.length) { list.innerHTML = '<div class="muted small" style="padding:10px 0">No items in this view.</div>'; return; }
    list.innerHTML = items.map(it => {
      const ev = it.evidence || {};
      const evText = ev.verified ? (ev.source === 'reply'
        ? `Evidence from client reply: "${escapeHtml(ev.quote)}" (verified)`
        : `Evidence: "${escapeHtml(ev.quote)}" (${escapeHtml(ev.match)}, ${Number(ev.start)||0}-${Number(ev.end)||0})`) : (it.status==='Missing' ? 'No source value to verify (missing).' : `Evidence unverified: ${escapeHtml(ev.reason||'not found')}`);
      return `<div class="item-card ${state.selectedItemId===it.id?'selected':''}" data-id="${escapeHtml(it.id)}">
        <div class="item-top">
          <div>
            <div class="item-label">${escapeHtml(it.label)}</div>
            <div style="margin-top:6px"><span class="cat">${escapeHtml(it.category)}</span></div>
          </div>
          <span class="badge ${escapeHtml(it.status)}">${escapeHtml(it.status)}</span>
        </div>
        <div class="item-val">${escapeHtml(it.value)}</div>
        <div class="item-meta">
          <div>${escapeHtml(it.reason||'')}</div>
          <div class="${ev.verified?'ev':'unverified'}">${evText}</div>
        </div>
        <div class="item-actions">
          <button class="btn tiny ghost" data-action="locate" data-id="${escapeHtml(it.id)}">Show in source</button>
          <button class="btn tiny ghost" data-action="edit" data-id="${escapeHtml(it.id)}">Edit</button>
          <button class="btn tiny ghost" data-action="toggle" data-id="${escapeHtml(it.id)}">${it.status==='Confirmed'?'Mark unclear':'Mark confirmed'}</button>
        </div>
      </div>`;
    }).join('');

    list.querySelectorAll('[data-action="locate"]').forEach(b=>b.addEventListener('click',(e)=>{ e.stopPropagation(); selectItem(b.dataset.id, true); }));
    list.querySelectorAll('[data-action="edit"]').forEach(b=>b.addEventListener('click',(e)=>{ e.stopPropagation(); editItem(b.dataset.id); }));
    list.querySelectorAll('[data-action="toggle"]').forEach(b=>b.addEventListener('click',(e)=>{ e.stopPropagation(); toggleItem(b.dataset.id); }));
    list.querySelectorAll('.item-card').forEach(card=>card.addEventListener('click',()=> selectItem(card.dataset.id, true)));
  }

  function selectItem(id, scroll){
    state.selectedItemId = id;
    renderItems(state.result);
    renderSource(state.result, id);
    if (scroll) $('evidencePanel').scrollIntoView({behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block:'nearest'});
  }

  function editItem(id){
    const it = state.result.items.find(x=>x.id===id); if (!it) return;
    const val = prompt(`Edit value for "${it.label}" (status: ${it.status}):`, it.value);
    if (val === null) return;
    it.value = val.trim() || 'To Be Confirmed';
    const reason = prompt('Edit reason/note (optional):', it.reason || '');
    if (reason !== null) it.reason = reason;
    // if user edited, keep evidence but mark as human-edited
    it.reason = (it.reason||'') + (it.reason.includes('[edited]')?'':' [edited]');
    persistBrief();
    renderAll();
  }
  function toggleItem(id){
    const it = state.result.items.find(x=>x.id===id); if (!it) return;
    if (it.status === 'Confirmed') { it.status='Unclear'; it.reason = (it.reason?it.reason+'; ':'') + 'Manually marked Unclear.'; }
    else {
      // only allow confirm if evidence verified
      if (!it.evidence || !it.evidence.verified) { alert('Cannot mark Confirmed without verified evidence. Edit the value and re-analyse, or keep as Unclear/To Be Confirmed.'); return; }
      it.status='Confirmed'; it.reason = (it.reason?it.reason+'; ':'') + 'Manually confirmed (evidence verified).';
    }
    persistBrief(); renderAll();
  }

  async function persistBrief(){
    if (!state.briefId) return;
    try {
      const res = await apiFetch(`/api/brief/${state.briefId}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ items: state.result.items }) });
      const data = await res.json().catch(()=>null);
      // Editing an approved brief re-locks export server-side; mirror that locally
      if (data && data.brief && data.brief.status !== 'approved' && state.result.status === 'approved') {
        state.result.status = 'draft';
        state.result.approvedSnapshot = null;
        state.result.approvedAt = null;
      }
    } catch(e) { showError('Your edit could not be saved. Please check your connection and try again.'); }
  }

  function renderContradictions(r){
    const block = $('contradictionsBlock');
    const list = r.contradictions || [];
    if (!list.length) { block.classList.add('hidden'); block.innerHTML=''; return; }
    block.classList.remove('hidden');
    block.innerHTML = `<h4 style="margin:14px 0 10px;font-size:13px;color:var(--red)">Conflicts (unresolved — human decision required)</h4>` + list.map(c => `
      <div class="contra-card">
        <div class="contra-title">${escapeHtml(c.type)} conflict — ${escapeHtml(c.status||'Unresolved')}</div>
        <div class="contra-quotes">
          <div class="contra-q"><span class="lbl">Statement A</span>"${escapeHtml(c.statementA?.quote||c.statementA?.value||'')}"</div>
          <div class="contra-q"><span class="lbl">Statement B</span>"${escapeHtml(c.statementB?.quote||c.statementB?.value||'')}"</div>
        </div>
        <div class="item-meta" style="margin-top:8px">${escapeHtml(c.reason||'')}</div>
      </div>`).join('');
  }

  function renderVague(r){
    const block = $('vagueBlock');
    const list = r.vagueFlags || [];
    if (!list.length) { block.classList.add('hidden'); block.innerHTML=''; return; }
    block.classList.remove('hidden');
    block.innerHTML = `<h4>Vague words flagged (S2)</h4><div>${list.map(v=>`<span class="vague-pill" title="${escapeHtml(v.question||'')}">${escapeHtml(v.word)}</span>`).join('')}</div>
      <div class="muted small" style="margin-top:8px">These words need measurable meaning. See questions below.</div>`;
  }

  function renderQuestions(r){
    const qs = r.questions || [];
    $('messageBox').value = r.message || '';
    if (!qs.length) { $('questionsList').innerHTML = '<span class="muted">No clarification questions needed.</span>'; return; }
    $('questionsList').innerHTML = qs.map((q,i)=>`
      <div class="q-item">
        <div><span class="q-pri">Q${i+1}</span>${escapeHtml(q.text)}</div>
        <span class="q-because">Because: ${escapeHtml(q.because || q.reason || '')}</span>
      </div>`).join('');
  }

  function renderReply(r){
    const replies = r.replies || [];
    const proposals = r.proposals || [];
    const clarifications = r.replyClarifications || [];
    const last = replies.length ? replies[replies.length-1] : null;
    $('replyOriginal').innerHTML = last
      ? `<details class="message-details"><summary>Original client reply (preserved verbatim)</summary><div class="reply-raw">${escapeHtml(last.rawText)}</div></details>`
      : '';
    if (!proposals.length) {
      $('replyProposals').innerHTML = '';
    } else {
      $('replyProposals').innerHTML = `<div class="proposals-head">Proposed changes (${proposals.filter(p=>p.status==='pending').length} pending)</div>` + proposals.map(p => {
        const badge = p.status === 'pending' ? '<span class="badge Unclear">Pending</span>' :
          (p.status === 'approved' ? '<span class="badge Confirmed">Approved</span>' : '<span class="badge Missing">Rejected</span>');
        const warnings = (p.warnings||[]).length ? `<div class="muted small">Note: ${escapeHtml(p.warnings.join('; '))}</div>` : '';
        const actions = p.status === 'pending'
          ? `<div class="btn-row"><button class="btn tiny secondary" data-decision="approve" data-pid="${escapeHtml(p.id)}">Approve</button><button class="btn tiny ghost" data-decision="reject" data-pid="${escapeHtml(p.id)}">Reject</button></div>`
          : '';
        return `<div class="proposal-card ${p.status}">
          <div class="proposal-top"><strong>${escapeHtml(p.topicLabel || p.topic)}</strong>${badge}</div>
          <div class="proposal-diff">
            <div class="diff-col"><span class="muted small">Previous value</span><div>${escapeHtml(p.previousValue ?? 'To Be Confirmed')}</div></div>
            <div class="diff-col"><span class="muted small">Proposed new value</span><div><strong>${escapeHtml(p.proposedValue)}</strong></div></div>
          </div>
          <div class="q">Exact supporting sentence: "${escapeHtml(p.supportingSentence)}"</div>
          ${warnings}
          ${actions}
        </div>`;
      }).join('');
      $('replyProposals').querySelectorAll('[data-decision]').forEach(btn => btn.addEventListener('click', () => decideReplyProposal(btn.dataset.pid, btn.dataset.decision, btn)));
    }
    if (!clarifications.length) {
      $('replyClarifications').innerHTML = '';
    } else {
      $('replyClarifications').innerHTML = `<div class="proposals-head">Clarification needed (no changes applied)</div>` + clarifications.map(c => `
        <div class="proposal-card clarification">
          <div class="proposal-top"><strong>${escapeHtml(c.topicLabel || c.type)}</strong><span class="badge Unclear">Clarify</span></div>
          <div>${escapeHtml(c.message || c.reason || '')}</div>
          <div class="q">Reply sentence: "${escapeHtml(c.supportingSentence || '')}"</div>
        </div>`).join('');
    }
  }

  async function decideReplyProposal(pid, decision, btn){
    if (!state.briefId) return;
    document.querySelectorAll('#replyProposals [data-decision]').forEach(b => b.disabled = true);
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/reply/${encodeURIComponent(pid)}/decision`, {
        method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({decision, expectedStatus:'pending'})
      });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Could not apply decision');
      state.result = data.brief; state.brief = data.brief;
      $('replyStatus').textContent = decision === 'approve' ? 'Approved change applied to the brief.' : 'Proposed change rejected; brief unchanged.';
      renderAll();
    } catch(e){
      $('replyStatus').textContent = friendlyError(e, 'Something went wrong. Please try again.');
      renderReply(state.result);
    }
  }

  $('btnParseReply').addEventListener('click', async () => {
    if (!state.briefId) return;
    const text = $('replyText').value.trim();
    if (!text) { $('replyStatus').textContent = 'Paste the client reply first.'; return; }
    const btn = $('btnParseReply');
    btn.disabled = true;
    $('replyStatus').textContent = 'Parsing reply...';
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/reply`, {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({text})});
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Could not parse the reply');
      state.result = data.brief; state.brief = data.brief;
      const n = (data.proposals||[]).length;
      const cl = (data.clarifications||[]).length;
      $('replyStatus').textContent = data.duplicate
        ? 'This reply was already parsed. Showing its existing proposals; no duplicates created.'
        : `Found ${n} proposed change${n===1?'':'s'} (all Pending)${cl ? ` and ${cl} clarification${cl===1?'':'s'}` : ''}. No brief values changed automatically.`;
      renderAll();
    } catch(e){ $('replyStatus').textContent = friendlyError(e, 'Something went wrong. Please try again.'); }
    finally { btn.disabled = !state.briefId; }
  });

  function renderGate(r){
    const items = (r.items||[]).filter(i=> (i.category==='deliverable'||i.category==='feature'||i.category==='pages') && i.status==='Confirmed');
    const prices = (state.brief && state.brief.prices) || {};
    if (!items.length) {
      $('gatePrices').innerHTML = '<div class="muted small">No confirmed deliverables to price yet.</div>';
    } else {
      $('gatePrices').innerHTML = items.map(it=>`
        <div class="price-row"><label title="${escapeHtml(it.label)}">${escapeHtml(it.label)} <span class="muted">(${escapeHtml(it.category)})</span></label>
        <input type="number" min="0" step="any" aria-label="Price for ${escapeHtml(it.label)}" data-price-id="${escapeHtml(it.id)}" placeholder="Price" value="${escapeHtml(prices[it.id] ?? '')}"></div>`).join('');
    }
    renderGateResult(r.gate);
  }
  function renderGateResult(gate){
    const el = $('gateResult');
    if (!gate) { el.className='gate-result muted'; el.textContent='Not evaluated yet.'; return; }
    el.className = 'gate-result ' + (gate.status==='Ready' ? 'ready':'blocked');
    const lines = [];
    lines.push(`<div style="margin-bottom:6px"><strong>Status: ${escapeHtml(gate.status)}</strong> ${gate.status==='Ready'?'— safe to quote.':'— resolve failed rules before quoting.'}</div>`);
    for (const f of (gate.failed||[])) lines.push(`<div class="gate-line fail">${escapeHtml(f.rule)}: ${escapeHtml(f.reason)}</div>`);
    for (const p of (gate.passed||[])) lines.push(`<div class="gate-line pass">${escapeHtml(p.rule)}: ${escapeHtml(p.reason||'')}</div>`);
    el.innerHTML = lines.join('');
    el.classList.remove('shake','gate-pop'); void el.offsetWidth;
    el.classList.add(gate.status==='Ready' ? 'gate-pop' : 'shake');
    if (gate.status==='Ready') burstStamps(5);
  }

  $('btnRunGate').addEventListener('click', async () => {
    if (!state.briefId) return;
    const prices = {};
    document.querySelectorAll('[data-price-id]').forEach(inp => { if (inp.value !== '') prices[inp.dataset.priceId] = Number(inp.value); });
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/gate`, {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({prices})});
      const data = await r.json();
      if (!data.ok) throw new Error(data.error||'Gate check failed');
      state.result.gate = data.gate;
      state.brief = data.brief;
      renderGateResult(data.gate);
      $('approveStatus').textContent = state.brief.status === 'approved' ? `Approved ${state.brief.approvedAt?new Date(state.brief.approvedAt).toLocaleString():''}` : 'Not approved yet.';
    } catch(e){ alert(friendlyError(e, 'Something went wrong. Please try again.')); }
  });

  $('btnApprove').addEventListener('click', async () => { if (window.briefWaveFrom) window.briefWaveFrom($('btnApprove'), [[29,92,58],[255,229,138],[184,134,47]]);
    if (!state.briefId) return;
    // Approval floor (mirrors server): nothing confirmed -> warn, do not approve.
    const _items = (state.result && state.result.items) || [];
    const _confirmed = _items.filter(i => i.status === 'Confirmed' && i.category !== 'existing_asset' && !/^Excluded:/i.test(String(i.value||'')));
    if (!_confirmed.some(i => i.category === 'deliverable') && _confirmed.length < 2) {
      $('approveStatus').textContent = 'Cannot approve yet: nothing is confirmed. Confirm at least the deliverable from the client request first.';
      return;
    }
    if (!confirm('Approve this brief? This saves a Baseline Snapshot for scope checks. You can still edit, but exports should be regenerated.')) return;
    try {
      // persist edits first
      await persistBrief();
      const r = await apiFetch(`/api/brief/${state.briefId}/approve`, {method:'POST'});
      const data = await r.json();
      if (!data.ok) throw new Error(data.error||'Approve failed');
      state.brief = data.brief; state.result.status='approved'; state.result.approvedAt=data.brief.approvedAt; state.result.approvedSnapshot=data.snapshot;
      $('approveStatus').textContent = `Approved ${new Date(data.brief.approvedAt).toLocaleString()}. Baseline snapshot saved.`; renderAll();
      celebrate($('btnApprove'), '✓ Approved', document.querySelectorAll('.grid .panel')[2], 'APPROVED ✓', 'green');
    } catch(e){ $('approveStatus').textContent = friendlyError(e, 'Something went wrong. Please try again.'); }
  });

  async function downloadExport(format){
    if (!state.briefId) { showError('Please analyse a request first, then export.'); return; }
    // persist latest edits before export; export is a file download (no broken window)
    try {
      await persistBrief();
      const url = `/api/export/${state.briefId}?format=${encodeURIComponent(format)}`;
      const res = await apiFetch(url);
      if (!res.ok) {
        let msg = 'Could not export the brief.';
        try { const j = await res.json(); msg = j.error || msg; } catch {}
        throw new Error(msg);
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const m = cd.match(/filename="?([^";]+)"?/i);
      const name = m ? m[1] : `briefready-${state.briefId}.${format}`;
      const a = document.createElement('a');
      const href = URL.createObjectURL(blob);
      a.href = href; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(href), 1000);
    } catch(e) {
      showError(friendlyError(e, 'Something went wrong. Please try again.'));
    }
  }
  $('btnExportMd').addEventListener('click', ()=>downloadExport('md'));
  $('btnExportPdf').addEventListener('click', ()=>downloadExport('pdf'));
  $('btnExportDocx').addEventListener('click', ()=>downloadExport('docx'));
  if ($('btnExportSnapshot')) $('btnExportSnapshot').addEventListener('click', ()=>downloadExport('json'));

  $('btnCopyMsg').addEventListener('click', async () => {
    const msg = $('messageBox').value;
    if (!msg) return;
    try { await navigator.clipboard.writeText(msg); $('btnCopyMsg').textContent='Copied'; setTimeout(()=>$('btnCopyMsg').textContent='Copy message',1200); }
    catch { $('messageBox').select(); document.execCommand('copy'); }
  });

  // Tabs
  document.querySelectorAll('#statusTabs .tab').forEach(tab => tab.addEventListener('click', () => {
    document.querySelectorAll('#statusTabs .tab').forEach(t=>{t.classList.remove('active');t.setAttribute('aria-selected','false');}); tab.setAttribute('aria-selected','true');
    tab.classList.add('active');
    state.activeTab = tab.dataset.tab;
    renderItems(state.result);
    if (state.activeTab === 'contradictions') {
      $('contradictionsBlock').scrollIntoView({behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block:'nearest'});
    }
  }));

  // Scope creep
  $('snapshotFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const txt = await f.text();
      const json = JSON.parse(txt);
      state.snapshotLoaded = json.snapshot ? json.snapshot : json;
      $('scopeStatus').textContent = `Snapshot loaded (${(state.snapshotLoaded.items||[]).length} items).`;
    } catch(err){ $('scopeStatus').textContent = friendlyError(err, 'Could not read the snapshot file. Please try again.'); }
  });

  $('btnScopeCheck').addEventListener('click', async () => {
    const text = $('scopeNewText').value.trim();
    if (!text) { $('scopeStatus').textContent = 'Paste the new client request to compare.'; return; }
    $('scopeStatus').textContent = 'Checking scope...';
    $('scopeResult').innerHTML = '';
    try {
      let data;
      if (state.snapshotLoaded) {
        const r = await apiFetch('/api/scope-check', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({snapshot: state.snapshotLoaded, text})});
        data = await r.json();
      } else if (state.briefId) {
        const r = await apiFetch(`/api/scope-check/${state.briefId}`, {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({text})});
        data = await r.json();
      } else {
        $('scopeStatus').textContent = 'No baseline available. Approve a brief first or load a snapshot JSON.'; return;
      }
      if (!data.ok) throw new Error(data.error || 'Scope check failed');
      const adds = (data.creep && data.creep.additions) || [];
      $('scopeStatus').textContent = adds.length ? `Found ${adds.length} addition(s) outside the approved scope.` : 'No out-of-scope additions detected against the approved baseline.';
      $('scopeResult').innerHTML = adds.length ? adds.map(a=>`
        <div class="scope-add">
          <div><strong>${escapeHtml(a.label||a.value||'Addition')}</strong> <span class="badge Missing" style="margin-left:6px">Outside scope</span></div>
          <div>${escapeHtml(a.value||'')}</div>
          <div class="q">Evidence: "${escapeHtml(a.quote||a.evidenceQuote||'')}"</div>
          <div class="q">${escapeHtml(a.reason||'')}</div>
        </div>`).join('') : '<div class="scope-add" style="border-color:#446a56;background:rgba(127,176,149,.05)"><strong>No scope creep detected.</strong><div class="q">The new request does not add items outside the approved baseline.</div></div>';
    } catch(e){ $('scopeStatus').textContent = friendlyError(e, 'Something went wrong. Please try again.'); }
  });

  function renderSource(r, highlightId){
    const src = r.source || '';
    $('evidenceMeta').textContent = r.meta ? `Engine: ${r.meta.engine||'rule-based'} · ${r.meta.analyzedAt?new Date(r.meta.analyzedAt).toLocaleString():''}` : '';
    if (!src) { $('sourcePreview').textContent = 'Original request will appear here after analysis.'; $('sourcePreview').classList.add('muted'); return; }
    $('sourcePreview').classList.remove('muted');
    let ranges = [];
    for (const it of (r.items||[])) {
      const ev = it.evidence||{};
      if (ev.verified && ev.source !== 'reply' && typeof ev.start==='number' && ev.end>ev.start) {
        ranges.push({start:ev.start, end:ev.end, status:it.status, id:it.id});
      }
    }
    // pick highlight
    let html = '';
    if (highlightId) {
      const it = (r.items||[]).find(x=>x.id===highlightId);
      const ev = it && it.evidence;
      if (ev && ev.source === 'reply') {
        $('sourcePreview').innerHTML = '<div class="muted small">This value was confirmed from a client reply. See the exact supporting sentence in the <strong>Client reply</strong> panel above.</div>';
        return;
      }
      if (ev && ev.verified && ev.end>ev.start) {
        html = escapeHtml(src.slice(0,ev.start)) + `<mark class="mark-${escapeHtml(it.status)}">` + escapeHtml(src.slice(ev.start,ev.end)) + `</mark>` + escapeHtml(src.slice(ev.end));
        $('sourcePreview').innerHTML = html;
        // scroll mark into view
        const mark = $('sourcePreview').querySelector('mark');
        if (mark) mark.scrollIntoView({block:'center'});
        return;
      }
    }
    // default: highlight all verified, but avoid messy overlaps by showing plain text
    // Simple non-overlapping highlight: sort and merge by first
    ranges.sort((a,b)=>a.start-b.start || b.end-a.end);
    const merged = [];
    for (const rg of ranges){
      if (!merged.length || rg.start >= merged[merged.length-1].end) merged.push({...rg});
      // skip overlaps for display simplicity
    }
    let pos=0; let out='';
    for (const rg of merged){
      if (rg.start < pos) continue;
      out += escapeHtml(src.slice(pos, rg.start));
      out += `<mark class="mark-${escapeHtml(rg.status)}">` + escapeHtml(src.slice(rg.start, rg.end)) + '</mark>';
      pos = rg.end;
    }
    out += escapeHtml(src.slice(pos));
    $('sourcePreview').innerHTML = out;
  }

  function depRnd(prefix){ return prefix + '_' + Math.random().toString(36).slice(2,9); }
  function depOptValue(v){ return escapeHtml(v ?? 'Not specified'); }
  function fillDepSelect(el, opts, placeholder){
    if (!el) return;
    const prev = el.value;
    el.innerHTML = placeholder + opts.map(o => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`).join('');
    if (prev && Array.from(el.options).some(o => o.value === prev)) el.value = prev;
  }
  async function loadDependencyMap(){
    if (!state.briefId) { depMap = emptyDepMap(); depLoadedFor = null; renderDependencyMap(); return; }
    depLoadedFor = state.briefId;
    depMap = emptyDepMap();
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/dependencies`);
      const data = await r.json();
      if (data.ok && depLoadedFor === state.briefId) depMap = data.dependencyMap || emptyDepMap();
      if (depLoadedFor === state.briefId && !depMap.tasks.length && state.result) {
        const dels = (state.result.items||[]).filter(i=>i.category==='deliverable' && i.status!=='Missing');
        depMap.tasks = (dels.length?dels:[{value:'Project delivery'}]).map((d,i)=>({id:'tsk_default_'+i,label:d.value||'Project delivery',kind:'task',declaredStatus:'pending',statusSource:'default',dueDate:null,itemId:d.id||null,owner:null,ownerSource:null,effortHours:null,cost:null,deadlineLinked:true}));
      }
    } catch {}
    if (depLoadedFor === state.briefId) renderDependencyMap();
  }
  function renderDependencyMap(){
    if (state.briefId && depLoadedFor !== state.briefId) { loadDependencyMap(); return; }
    const brief = state.result || {};
    const baseline = (brief.items || []).find(i => i.category === 'date' || /deadline|launch|due date/i.test(i.label || ''));
    const orig = baseline ? `${baseline.label}: ${baseline.value || 'Not specified'} (${/not decided|undecided|to be decided/i.test(baseline.value||'') ? 'Unclear' : (baseline.status || 'unknown')})` : 'Not specified';
    $('depBaseline').innerHTML = `<strong>Recorded project deadline:</strong> ${escapeHtml(orig)} · <strong>Baseline Snapshot:</strong> ${brief.status === 'approved' ? 'Approved — dependency edits and simulations never modify it.' : 'Not approved yet.'}`;
    $('btnSaveDepends').disabled = !state.briefId;
    $('btnSimulate').disabled = !state.briefId;
    $('btnClearSim').disabled = !$('depSimResult').innerHTML;
    const taskOpts = depMap.tasks.map(t => ({ value:t.id, label:t.label }));
    const placeholder = '<option value="">Select a task…</option>';
    fillDepSelect($('depOnTask'), taskOpts, placeholder);
    fillDepSelect($('depPrereqTask'), taskOpts, placeholder);
    fillDepSelect($('depBlockerTarget'), taskOpts, placeholder);
    const type = $('depType').value;
    $('depPrereqTaskWrap').classList.toggle('hidden', type !== 'task');
    $('depExternalWrap').classList.toggle('hidden', type !== 'external');
    $('depExternalStatusWrap').classList.toggle('hidden', type !== 'external');
    const labelOf = id => (depMap.tasks.find(t => t.id === id) || {}).label || 'Not specified';
    const sections = [];
    if (depMap.tasks.length) {
      sections.push('<div class="dep-form-head">Recorded tasks</div>' + depMap.tasks.map(t => `
        <div class="dep-row"><div><strong>${escapeHtml(t.label)}</strong><div class="muted small">Status: ${depOptValue(t.declaredStatus)} · Owner: ${depOptValue(t.owner)} · Effort: ${t.effortHours != null ? depOptValue(t.effortHours + ' h') : 'Unavailable'} · Cost: ${t.cost != null ? depOptValue(t.cost) : 'Unavailable'}${t.deadlineLinked ? ' · Deadline-linked' : ''}</div></div><button class="btn tiny ghost" data-dep-remove="task" data-dep-id="${escapeHtml(t.id)}" type="button">Remove</button></div>`).join(''));
    }
    if (depMap.dependencies.length) {
      sections.push('<div class="dep-form-head">Recorded dependencies</div>' + depMap.dependencies.map(d => `
        <div class="dep-row"><div><strong>${escapeHtml(labelOf(d.dependentId))}</strong> depends on <strong>${escapeHtml(d.dependsOnId ? labelOf(d.dependsOnId) : (d.externalLabel || 'Not specified'))}</strong><div class="muted small">Prerequisite status: ${depOptValue(d.dependsOnId ? 'Recorded task' : (d.externalStatus || 'Not specified'))}</div></div><button class="btn tiny ghost" data-dep-remove="dep" data-dep-id="${escapeHtml(d.id)}" type="button">Remove</button></div>`).join(''));
    }
    if (depMap.blockers.length) {
      sections.push('<div class="dep-form-head">Recorded blockers</div>' + depMap.blockers.map(b => `
        <div class="dep-row"><div><strong>${escapeHtml(labelOf(b.targetId))}</strong> — ${escapeHtml(b.reason)}<div class="muted small">Owner: ${depOptValue(b.owner)} · Status: ${depOptValue(b.status)}</div></div><button class="btn tiny ghost" data-dep-remove="blocker" data-dep-id="${escapeHtml(b.id)}" type="button">Remove</button></div>`).join(''));
    }
    if (!sections.length) sections.push('<div class="muted small">No tasks, dependencies, or blockers recorded yet. Add them explicitly above.</div>');
    if ((depMap.warnings || []).length) sections.push('<div class="muted small">Validation notes: ' + escapeHtml(depMap.warnings.join('; ')) + '</div>');
    $('depRows').innerHTML = sections.join('');
    $('depRows').querySelectorAll('[data-dep-remove]').forEach(btn => btn.addEventListener('click', () => {
      const kind = btn.dataset.depRemove, id = btn.dataset.depId;
      if (kind === 'task') {
        const edgeIds = new Set(depMap.dependencies.filter(d => d.dependentId === id || d.dependsOnId === id).map(d => d.id));
        depMap.tasks = depMap.tasks.filter(t => t.id !== id);
        depMap.dependencies = depMap.dependencies.filter(d => !edgeIds.has(d.id));
        depMap.blockers = depMap.blockers.filter(b => b.targetId !== id && !edgeIds.has(b.targetId));
      } else if (kind === 'dep') {
        depMap.dependencies = depMap.dependencies.filter(d => d.id !== id);
        depMap.blockers = depMap.blockers.filter(b => b.targetId !== id);
      } else depMap.blockers = depMap.blockers.filter(b => b.id !== id);
      renderDependencyMap();
    }));
  }
  function renderDepSimulation(sim){
    const el = $('depSimResult');
    if(sim.error){el.innerHTML='<div class="dep-warnings">'+escapeHtml(sim.error)+'</div>';return;}
    const parts = [];
    parts.push(`<div class="dep-banner">${escapeHtml(sim.simulatedBanner)}</div>`);
    parts.push(`<div class="dep-sim-head"><strong>Original deadline:</strong> ${escapeHtml(sim.originalDeadline.value)} (${escapeHtml(sim.originalDeadline.status)}) · <strong>Proposed deadline:</strong> ${escapeHtml(sim.proposedDeadline)} (${escapeHtml(sim.direction)}) · <strong>Snapshot digest:</strong> ${escapeHtml(sim.snapshotDigest)}</div>`);
    parts.push(`<div class="muted small">${escapeHtml(sim.scopeNote)}</div>`);
    parts.push('<div class="proposals-head">Affected tasks &amp; dependency chains</div>');
    if (!sim.affected.length) parts.push('<div class="muted small">No recorded non-completed tasks with a determinable status.</div>');
    else parts.push(sim.affected.map(a => `
      <div class="dep-result-card">
        <div class="proposal-top"><strong>${escapeHtml(a.label)}</strong><span class="badge Unclear">${escapeHtml(a.status)}</span></div>
        <div>${escapeHtml(a.explanation)}</div>
        <div class="q">Declared status: ${escapeHtml(a.declaredStatus)} · Effort/cost: ${escapeHtml(a.effortCostText)}</div>
        ${a.contributingBlockers.length ? `<div class="q">Contributing blockers: ${a.contributingBlockers.map(b => `${escapeHtml(b.label)} (blocker owner: ${escapeHtml(b.ownerText)})`).join('; ')}</div>` : '<div class="q">Known blocker(s): Not specified.</div>'}
      </div>`).join(''));
    if (sim.unknownImpact.length) {
      parts.push('<div class="proposals-head">Impact not determinable</div>' + sim.unknownImpact.map(u => `<div class="dep-result-card"><strong>${escapeHtml(u.label)}</strong><div class="q">${escapeHtml(u.reason)} · Effort/cost: ${escapeHtml(u.effortCostText)}</div></div>`).join(''));
    }
    if (sim.knownNotAffected.length) {
      parts.push('<div class="proposals-head">Explicitly completed</div>' + sim.knownNotAffected.map(u => `<div class="muted small">${escapeHtml(u.label)} — ${escapeHtml(u.reason)}</div>`).join(''));
    }
    parts.push(`<div class="q">Effort/cost availability: ${escapeHtml(sim.effortCostAvailability)}</div>`);
    const warn = [].concat(sim.dataQuality.warnings || [], sim.dataQuality.inconsistentRecords || []);
    if (sim.dataQuality.cycles.length) warn.push('Circular dependency recorded; simulated chains are truncated.');
    if (sim.dataQuality.openDeadlineContradictions) warn.push('Open deadline contradiction(s) exist in the brief; no assumption was made.');
    if (warn.length) parts.push('<div class="dep-warnings">Data quality notes: ' + escapeHtml(warn.join('; ')) + '</div>');
    el.innerHTML = parts.join('');
    $('btnClearSim').disabled = false;
  }

  $('depType').addEventListener('change', renderDependencyMap);
  $('btnAddDepTask').addEventListener('click', () => {
    const label = $('depTaskLabel').value.trim();
    if (!label) { $('depFormStatus').textContent = 'Enter a task label first.'; return; }
    const status = $('depTaskStatus').value || null;
    const hours = $('depTaskHours').value === '' ? null : Number($('depTaskHours').value);
    const cost = $('depTaskCost').value === '' ? null : Number($('depTaskCost').value);
    const owner = $('depTaskOwner').value.trim() || null;
    depMap.tasks.push({ id:depRnd('tsk'), label, kind:'task', declaredStatus:status, statusSource:status?'user':null, dueDate:null, itemId:null, owner, ownerSource:owner?'explicit':null, effortHours:Number.isFinite(hours)&&hours>0?hours:null, cost:Number.isFinite(cost)&&cost>0?cost:null, deadlineLinked:$('depTaskDeadlineLinked').checked });
    ['depTaskLabel','depTaskOwner','depTaskHours','depTaskCost'].forEach(id => $(id).value = '');
    $('depTaskStatus').value = ''; $('depTaskDeadlineLinked').checked = false;
    $('depFormStatus').textContent = 'Task added (not saved yet).';
    renderDependencyMap();
  });
  $('btnAddDepEdge').addEventListener('click', () => {
    const dependentId = $('depOnTask').value;
    if (!dependentId) { $('depFormStatus').textContent = 'Select the dependent task first.'; return; }
    const type = $('depType').value;
    let dependsOnId = null, externalLabel = null, externalStatus = null;
    if (type === 'task') {
      dependsOnId = $('depPrereqTask').value;
      if (!dependsOnId || dependsOnId === dependentId) { $('depFormStatus').textContent = 'Select a different prerequisite task.'; return; }
    } else {
      externalLabel = $('depExternalLabel').value.trim();
      if (!externalLabel) { $('depFormStatus').textContent = 'Enter an external prerequisite label.'; return; }
      externalStatus = $('depExternalStatus').value || null;
    }
    depMap.dependencies.push({ id:depRnd('dep'), dependentId, dependsOnId, externalLabel, externalStatus, statusSource:externalStatus?'user':null, note:null });
    $('depExternalLabel').value = ''; $('depExternalStatus').value = '';
    $('depFormStatus').textContent = 'Dependency added (not saved yet).';
    renderDependencyMap();
  });
  $('btnAddDepBlocker').addEventListener('click', () => {
    const targetId = $('depBlockerTarget').value;
    const reason = $('depBlockerReason').value.trim();
    if (!targetId || !reason) { $('depFormStatus').textContent = 'Select a target task and enter a blocker reason.'; return; }
    const owner = $('depBlockerOwner').value.trim() || null;
    depMap.blockers.push({ id:depRnd('blk'), targetId, reason, owner, ownerSource:owner?'explicit':null, status:$('depBlockerStatus').value === 'resolved' ? 'resolved' : 'active' });
    $('depBlockerReason').value = ''; $('depBlockerOwner').value = '';
    $('depFormStatus').textContent = 'Blocker added (not saved yet).';
    renderDependencyMap();
  });
  $('btnSaveDepends').addEventListener('click', async () => {
    if (!state.briefId) return;
    $('btnSaveDepends').disabled = true;
    $('depFormStatus').textContent = 'Saving dependency map...';
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/dependencies`, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({dependencyMap: depMap}) });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Could not save dependency map');
      depMap = data.dependencyMap;
      $('depFormStatus').textContent = 'Dependency map saved separately; brief items and Baseline Snapshot unchanged.';
      renderDependencyMap();
    } catch(e){ $('depFormStatus').textContent = friendlyError(e, 'Could not save dependency map.'); }
    finally { $('btnSaveDepends').disabled = !state.briefId; }
  });
  $('btnSimulate').addEventListener('click', async () => {
    if (!state.briefId) return;
    const proposedDeadline = $('depWhatIfDate').value;
    if (!proposedDeadline) { $('depSimResult').innerHTML = '<div class="dep-warnings">Select a proposed deadline to simulate.</div>'; return; }
    $('btnSimulate').disabled = true;
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/what-if`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({dependencyMap: depMap, proposedDeadline}) });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Could not run simulation');
      renderDepSimulation(data.simulation);
    } catch(e){ $('depSimResult').innerHTML = `<div class="dep-warnings">${escapeHtml(friendlyError(e, 'Could not run simulation.'))}</div>`; }
    finally { $('btnSimulate').disabled = !state.briefId; }
  });
  $('btnClearSim').addEventListener('click', () => { $('depSimResult').innerHTML = ''; $('btnClearSim').disabled = true; });

  async function loadSilenceReport(){
    if (!state.briefId) { silenceReport = null; silenceLoadedFor = null; renderSilence(); return; }
    silenceLoadedFor = state.briefId;
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/silence`);
      const data = await r.json();
      if (data.ok && silenceLoadedFor === state.briefId) silenceReport = data.silenceReport;
    } catch {}
    if (silenceLoadedFor === state.briefId) renderSilence();
  }
  function renderSilence(){
    $('btnRefreshSilence').disabled = !state.briefId;
    const brief = state.result || {};
    const rep = silenceReport;
    const parts = [];
    if (!briefIdMatches()) { $('silenceResult').innerHTML = ''; return; }
    if (!rep) {
      if (state.briefId && silenceLoadedFor !== state.briefId) { loadSilenceReport(); $('silenceResult').innerHTML = '<div class="muted small">Loading silence report…</div>'; return; }
      $('silenceResult').innerHTML = '<div class="muted small">No silence report yet. Click Refresh to evaluate unanswered questions.</div>';
      return;
    }
    parts.push(`<div class="muted small">Threshold: ${escapeHtml(rep.thresholdDays)} calendar days · ${escapeHtml(rep.unansweredCount)} unanswered · ${escapeHtml(rep.flaggedCount)} flagged · ${escapeHtml(rep.unknownTimestampCount)} with unavailable waiting time · ${escapeHtml(rep.totalQuestions - rep.unansweredCount)} answered or dismissed.</div>`);
    parts.push('<div class="proposals-head">Flagged unanswered questions (3+ calendar days)</div>');
    if (!rep.flagged.length) parts.push('<div class="muted small">None flagged.</div>');
    else parts.push(rep.flagged.map(q => `
      <div class="silence-card flagged">
        <div class="proposal-top"><strong>${escapeHtml(q.text)}</strong><span class="badge Unclear">Unanswered · Flagged</span></div>
        <div class="q">Waiting duration: ${escapeHtml(q.waitingText)} · Timestamp: ${escapeHtml(q.timestampSource || 'unknown')} (${escapeHtml(q.timestamp || 'none')})</div>
      </div>`).join(''));
    const others = (rep.questions || []).filter(q => !q.answered && !q.dismissed && !q.flagged);
    if (others.length) {
      parts.push('<div class="proposals-head">Other unanswered questions</div>' + others.map(q => `
        <div class="silence-card">
          <div><strong>${escapeHtml(q.text)}</strong></div>
          <div class="q">Status: ${escapeHtml(q.status)} · ${escapeHtml(q.waitingText)}${q.timestampSource ? ` · Timestamp: ${escapeHtml(q.timestampSource)}` : ''}</div>
        </div>`).join(''));
    }
    const refs = brief.referenceFlags || [];
    if (refs.length) {
      parts.push('<div class="proposals-head">Vague references detected (kept Unclear)</div>' + refs.map(f => `
        <div class="silence-card ref">
          <div class="proposal-top"><strong>"${escapeHtml(f.quote)}"</strong><span class="badge Unclear">Needs clarification</span></div>
          <div class="q">${escapeHtml(f.reason)}</div>
          <div class="q">Ask: ${escapeHtml((f.suggestedQuestions || []).join(' '))}</div>
          <div class="q">No Confirmed requirement created from this phrase.</div>
        </div>`).join(''));
    }
    $('silenceResult').innerHTML = parts.join('');
    function briefIdMatches(){ return silenceLoadedFor === null || silenceLoadedFor === state.briefId; }
  }
  $('btnRefreshSilence').addEventListener('click', async () => {
    if (!state.briefId) return;
    const btn = $('btnRefreshSilence');
    btn.disabled = true;
    $('silenceStatus').textContent = 'Checking unanswered questions and references...';
    try {
      const r = await apiFetch(`/api/brief/${state.briefId}/silence/refresh`, { method:'POST', headers:{'Content-Type':'application/json'}, body:'{}' });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'Could not refresh');
      state.result = data.brief; state.brief = data.brief;
      silenceReport = data.silenceReport;
      silenceLoadedFor = state.briefId;
      $('silenceStatus').textContent = data.addedQuestions
        ? `Added ${data.addedQuestions} reference clarification question(s); existing timestamps preserved.`
        : 'Refreshed using recorded timestamps only; no waiting duration was invented.';
      renderAll();
    } catch(e){ $('silenceStatus').textContent = friendlyError(e, 'Something went wrong. Please try again.'); }
    finally { btn.disabled = !state.briefId; }
  });

  // init
  updateAnalyzeState();

  const heroSample = $('btnHeroSample');
  if (heroSample) heroSample.addEventListener('click', () => {
    const sample = document.querySelector('[data-sample="priya"]');
    if (sample) sample.click();
    showView('workspace');
    setTimeout(() => { if (!btnAnalyze.disabled) btnAnalyze.click(); }, 450);
  });
  const heroStart = $('btnHeroStart');
  if (heroStart) heroStart.addEventListener('click', () => {
    showView('workspace');
    setTimeout(() => sourceText.focus(), 450);
  });
  initMotion();
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    ['briefsModal','profileModal'].forEach(id => { const m=$(id); if (m && !m.classList.contains('hidden')) m.classList.add('hidden'); });
  });
  showView(window.location.hash === '#workspace' ? 'workspace' : 'home');
  initAuth();
})();
