(() => {
  const $ = (id) => document.getElementById(id);
  const state = { briefId: null, brief: null, result: null, selectedItemId: null, snapshotLoaded: null, activeTab: 'all', role:'general', domain:'general' };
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
    if (params.get('token')) {
      authState.token = params.get('token');
      localStorage.setItem('briefready_token', authState.token);
      const isNew = params.get('new') === '1';
      window.history.replaceState({}, '', window.location.pathname);
      try {
        const r = await apiFetch('/api/auth/me');
        const data = await r.json();
        if (!data.ok) throw new Error('expired');
        setUser(data.user);
        hideAuth();
        if (isNew) setTimeout(() => $('userChip').click(), 900); // pick a role
        return;
      } catch { setUser(null, ''); showAuth(); return; }
    }
    if (googleStatus) {
      window.history.replaceState({}, '', window.location.pathname);
      const messages = {
        not_configured: 'Google login is not set up yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server (see README).',
        cancelled: 'Google sign-in was cancelled.',
        expired: 'Google sign-in expired. Please try again.',
        failed: 'Google sign-in failed. Please try again or use email.',
      };
      setTimeout(() => { const err = $('authError'); err.textContent = messages[googleStatus] || messages.failed; err.classList.remove('hidden'); }, 400);
    }
    if (!authState.token) { setUser(null); showAuth(); return; }
    try {
      const r = await apiFetch('/api/auth/me');
      const data = await r.json();
      if (!data.ok) throw new Error('expired');
      setUser(data.user);
      hideAuthSilent();
    } catch { setUser(null, ''); showAuth(); }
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
      <button type="button" class="giveus-item ${g.present?'present':'missing'}" ${g.present?'disabled':''} data-insert="${escapeHtml(g.insert||'')}" data-present="${g.present?'1':'0'}">
        <span class="giveus-tick">${g.present ? '✓' : '+'}</span>
        <span class="giveus-label">${escapeHtml(g.label)}</span>
        <span class="giveus-hint">${g.present ? 'already mentioned' : 'click to add'}</span>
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
      // update local giveUs ticks
      btn.dataset.present = '1';
      btn.classList.remove('missing'); btn.classList.add('present');
      const tick = btn.querySelector('.giveus-tick'); if (tick) tick.textContent = '✓';
      const hint = btn.querySelector('.giveus-hint'); if (hint) hint.textContent = 'already mentioned';
    }));
  }

  function localGiveUs(){
    // lightweight client-side mirror so giveUs shows before analysis / on domain change
    const domain = (domainSelect && domainSelect.value) || 'general';
    const src = (sourceText.value || '').toLowerCase();
    const has = (pats)=>pats.some(p=>p.test?p.test(src):src.includes(p));
    const common = [
      {label:'Number of pages', key:'pages', insert:'Number of pages: ', present:has([/\b\d+\s*pages?\b/])},
      {label:'Domain name (website address)', key:'domain', insert:'Domain name: ', present:has([/domain/,/\.com|\.in|\.org|\.net/])},
      {label:'Business address', key:'address', insert:'Business address: ', present:has([/address/,/location/])},
      {label:'Phone number', key:'phone', insert:'Phone: ', present:has([/phone/,/mobile/,/\+?\d[\d\s-]{8,}/])},
      {label:'Social media links', key:'social', insert:'Social links: ', present:has([/instagram/,/facebook/,/youtube/,/twitter|x\.com/,/linkedin/,/social/])},
      {label:'Logo ready?', key:'logo', insert:'Logo: (ready / need help)\n', present:has([/logo/])},
      {label:'Photos ready?', key:'photos', insert:'Photos: (ready / need help)\n', present:has([/photo/,/images?/])}
    ];
    const byDomain = {
      restaurant: [{label:'Reservation/booking needed?', key:'booking', insert:'Booking needed: (yes/no)\n', present:has([/booking/,/reservation/])}, {label:'Menu items and prices', key:'menu', insert:'Menu and prices: ', present:has([/menu/])}],
      clinic: [{label:'Appointment booking needed?', key:'booking', insert:'Appointment booking: (yes/no)\n', present:has([/appoint/,/booking/])}],
      ecommerce: [{label:'Number of products', key:'products', insert:'Number of products: ', present:has([/product/])}, {label:'Payment method', key:'payment', insert:'Payment method: ', present:has([/payment/,/cod/,/gateway/])}],
      salon: [{label:'Services and prices', key:'services', insert:'Services and prices: ', present:has([/service/,/price/])}],
      gym: [{label:'Membership plans', key:'plans', insert:'Membership plans: ', present:has([/plan/,/membership/])}],
      real_estate: [{label:'Property listings count', key:'listings', insert:'Number of properties: ', present:has([/property/,/listing/])}],
      education: [{label:'Courses list', key:'courses', insert:'Courses: ', present:has([/course/,/class/])}],
      portfolio: [{label:'Work samples ready?', key:'samples', insert:'Work samples: (ready / need help)\n', present:has([/sample/,/portfolio/])}],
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

  function updateAnalyzeState(){ btnAnalyze.disabled = !sourceText.value.trim() && !fileInput.files[0]; showAnalyzeHint(); }
  sourceText.addEventListener('input', () => { updateAnalyzeState(); showError(''); });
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
      state.result = null;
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
    renderSource(r);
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
      const evText = ev.verified ? `Evidence: "${escapeHtml(ev.quote)}" (${escapeHtml(ev.match)}, ${Number(ev.start)||0}-${Number(ev.end)||0})` : (it.status==='Missing' ? 'No source value to verify (missing).' : `Evidence unverified: ${escapeHtml(ev.reason||'not found')}`);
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
    } catch(e) { /* non-blocking */ }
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
    const _confirmed = _items.filter(i => i.status === 'Confirmed' && !/^Excluded:/i.test(String(i.value||'')));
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
      if (ev.verified && typeof ev.start==='number' && ev.end>ev.start) {
        ranges.push({start:ev.start, end:ev.end, status:it.status, id:it.id});
      }
    }
    // pick highlight
    let html = '';
    if (highlightId) {
      const it = (r.items||[]).find(x=>x.id===highlightId);
      const ev = it && it.evidence;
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
