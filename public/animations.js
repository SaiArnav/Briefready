/**
 * BriefReady motion choreography.
 * Libraries (vendored in public/vendor, disclosed in README):
 *  - GSAP 3.13 + ScrollTrigger + SplitText (free since 2025, gsap.com)
 *  - Lenis smooth scroll (darkroom.engineering)
 * Everything degrades gracefully: if a library fails to load, the CSS
 * motion layer in styles.css still runs.
 */
(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || !window.gsap) return;
  const gsap = window.gsap;
  if (window.ScrollTrigger) gsap.registerPlugin(window.ScrollTrigger);
  if (window.SplitText) gsap.registerPlugin(window.SplitText);

  /* ---------- Lenis buttery scroll, synced to ScrollTrigger ---------- */
  let lenis = null;
  if (window.Lenis) {
    lenis = new window.Lenis({ lerp: 0.12, wheelMultiplier: 1.05 });
    lenis.on('scroll', () => window.ScrollTrigger && window.ScrollTrigger.update());
    gsap.ticker.add((time) => lenis.raf(time * 1000));
    gsap.ticker.lagSmoothing(0);
    // Pause smooth scroll while login/modal is open
    const lock = () => {
      const open = document.body.classList.contains('auth-open') ||
        !document.getElementById('briefsModal').classList.contains('hidden') ||
        !document.getElementById('profileModal').classList.contains('hidden');
      if (open) lenis.stop(); else lenis.start();
    };
    new MutationObserver(lock).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    ['briefsModal', 'profileModal'].forEach(id =>
      new MutationObserver(lock).observe(document.getElementById(id), { attributes: true, attributeFilter: ['class'] }));
  }

  /* ---------- Hero: split headline, stamp slams, verdict entrance ---------- */
  function heroTimeline() {
    const tl = gsap.timeline({ defaults: { ease: 'power4.out' } });
    const h1 = document.querySelector('.intro h1');
    if (h1 && window.SplitText) {
      const split = new window.SplitText(h1, { type: 'words' });
      tl.from(split.words, {
        y: 24, opacity: 0, filter: 'blur(10px)',
        duration: 0.85, stagger: 0.09, ease: 'power3.out',
        onComplete: () => gsap.set(split.words, { clearProps: 'filter' }),
      }, 0.05);
    } else if (h1) {
      tl.from(h1, { y: 60, opacity: 0, duration: 0.9 }, 0.05);
    }
    tl.from('.eyebrow', { y: 14, opacity: 0, duration: 0.6 }, 0)
      .from('.intro .lede', { y: 20, opacity: 0, duration: 0.8 }, 0.45)
      .from('.hero-cta', { y: 22, opacity: 0, duration: 0.7, ease: 'power3.out' }, 0.62)
      .from('.hero-proof', { y: 16, opacity: 0, duration: 0.7 }, 0.78)
      .from('.verdict-card', { y: 40, opacity: 0, duration: 0.95, ease: 'power3.out' }, 0.9)
      .from('.verdict-row .stamp', {
        scale: 1.5, opacity: 0, duration: 0.4,
        stagger: 0.18, ease: 'power2.out',
      }, 1.45)
      .from('.verdict-note', { opacity: 0, y: 12, duration: 0.6 }, 2.0)
      .from('.topbar', { y: -24, opacity: 0, duration: 0.7 }, 0)
      .from('.ticker', { opacity: 0, duration: 0.8 }, 0.25);
    tl.eventCallback('onComplete', () => gsap.set(['.topbar', '.ticker', '.eyebrow', '.intro .lede', '.verdict-note'], { clearProps: 'transform,opacity' }));
    return tl;
  }

  /* ---------- Floating stamp field: drift + mouse parallax ---------- */
  function floatField(scope) {
    const stamps = scope.querySelectorAll('.float-stamp');
    stamps.forEach((el, i) => {
      gsap.fromTo(el,
        { opacity: 0, scale: 2.4, rotate: gsap.utils.random(-24, 24) },
        { opacity: 1, scale: 1, rotate: gsap.utils.random(-14, 14), duration: 0.5, delay: 0.15 + i * 0.13, ease: 'power4.in' });
      gsap.to(el, {
        y: gsap.utils.random(-22, 22), x: gsap.utils.random(-14, 14),
        rotate: '+=8', duration: gsap.utils.random(2.6, 4.6),
        yoyo: true, repeat: -1, ease: 'sine.inOut', delay: i * 0.2,
      });
    });
    const host = scope.closest('section, .auth-overlay') || scope;
    host.addEventListener('pointermove', (e) => {
      const r = host.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5;
      const ny = (e.clientY - r.top) / r.height - 0.5;
      stamps.forEach(el => {
        const depth = Number(el.dataset.depth || 20);
        gsap.to(el, { xPercent: nx * depth, duration: 0.9, ease: 'power3.out', overwrite: 'auto' });
      });
      void ny;
    });
  }
  /* floating stamp field removed: too much */

  /* ---------- Login: card slam-in, title split, fields cascade ---------- */
  let authPlayed = false;
  let authPlaying = false;
  function authTimeline() {
    if (authPlaying) return;
    authPlaying = true;
    const card = document.querySelector('.auth-card');
    if (!card) return;
    const tl = gsap.timeline({ defaults: { ease: 'power4.out' } });
    tl.fromTo(card,
      { y: 36, opacity: 0, scale: 0.98 },
      { y: 0, opacity: 1, scale: 1, duration: 0.7, ease: 'power3.out' });
    const title = document.querySelector('.auth-title');
    if (title && window.SplitText && !authPlayed) {
      const split = new window.SplitText(title, { type: 'words' });
      tl.from(split.words, { y: 16, opacity: 0, filter: 'blur(8px)', duration: 0.6, stagger: 0.08, ease: 'power3.out', onComplete: () => gsap.set(split.words, { clearProps: 'filter' }) }, 0.2);
    }
    tl.from('.auth-stamp', { scale: 1.6, opacity: 0, duration: 0.4, ease: 'power2.out' }, 0.65)
      .from('.auth-sub', { y: 18, opacity: 0, duration: 0.55 }, 0.5)
      .from('.auth-tabs', { y: 18, opacity: 0, duration: 0.55 }, 0.6)
      .from('#authForm > *', { y: 14, opacity: 0, duration: 0.5, stagger: 0.07 }, 0.65)
      .from('.auth-demo', { opacity: 0, duration: 0.5 }, 1.15);
    tl.eventCallback('onComplete', () => {
      authPlaying = false;
      gsap.set(['.auth-card', '.auth-sub', '.auth-tabs', '#authForm > *', '.auth-demo'], { clearProps: 'transform,opacity' });
    });
    authPlayed = true;
  }
  const overlay = document.getElementById('authOverlay');
  if (overlay && !overlay.classList.contains('hidden')) {
    // slight delay so the hero stamps register behind the blur first
    gsap.delayedCall(0.15, authTimeline);
  }
  new MutationObserver(() => {
    if (!overlay.classList.contains('hidden')) authTimeline();
  }).observe(overlay, { attributes: true, attributeFilter: ['class'] });

  /* Role cards cascade in when switching to register / opening profile */
  function cascadeCards(selector) {
    gsap.fromTo(selector,
      { y: 16, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.45, stagger: 0.05, ease: 'power2.out', clearProps: 'transform,opacity' });
  }
  document.getElementById('tabRegister').addEventListener('click', () => cascadeCards('#roleGrid .role-card'));
  document.getElementById('userChip').addEventListener('click', () => cascadeCards('#profileRoleGrid .role-card'));
  document.querySelectorAll('.role-card').forEach(card => {
    card.addEventListener('click', () => {
      gsap.fromTo(card, { scale: 0.97 }, { scale: 1.02, duration: 0.3, ease: 'power2.out' });
    });
  });

  /* ---------- Scroll choreography ---------- */
  if (window.ScrollTrigger) {
    gsap.utils.toArray('.panel').forEach((panel, i) => {
      gsap.from(panel, {
        y: 44, opacity: 0, duration: 0.85, ease: 'power3.out',
        scrollTrigger: { trigger: panel, start: 'top 88%' },
      });
    });
    gsap.to('.verdict-card', {
      y: -18, ease: 'none',
      scrollTrigger: { trigger: '.intro', start: 'top top', end: 'bottom top', scrub: 0.6 },
    });
    gsap.to('.intro h1', {
      y: -12, opacity: 0.55, ease: 'none',
      scrollTrigger: { trigger: '.intro', start: 'top top', end: 'bottom top', scrub: 0.6 },
    });
    gsap.utils.toArray('.strip:not(.intro), .footer').forEach(el => {
      gsap.from(el, {
        y: 36, opacity: 0, duration: 0.8, ease: 'power3.out',
        scrollTrigger: { trigger: el, start: 'top 90%' },
      });
    });
  }

  /* Aceternity card-spotlight hover: glow follows the cursor */
  document.querySelectorAll('.panel, .verdict-card').forEach(el => {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--cx', ((e.clientX - r.left) / r.width * 100) + '%');
      el.style.setProperty('--cy', ((e.clientY - r.top) / r.height * 100) + '%');
    }, { passive: true });
  });
  /* Aceternity tracing beam: scroll progress */
  const beam = document.createElement('div');
  beam.className = 'ace-beam';
  beam.innerHTML = '<div class="ace-beam-fill"></div>';
  document.body.appendChild(beam);
  if (window.ScrollTrigger) {
    gsap.to('.ace-beam-fill', {
      height: '100%', ease: 'none',
      scrollTrigger: { trigger: document.body, start: 'top top', end: 'bottom bottom', scrub: 0.3 },
    });
  }

  /* Replay hero when login closes so the entrance is actually seen */
  let heroPlayed = false;
  const playHero = () => { if (!heroPlayed) { heroPlayed = true; heroTimeline(); } };
  if (overlay.classList.contains('hidden')) playHero();
  new MutationObserver(() => {
    if (overlay.classList.contains('hidden')) gsap.delayedCall(0.1, playHero);
  }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
})();
