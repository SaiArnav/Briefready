/**
 * Distortion-wave transition, recreated in vanilla canvas.
 * Inspired by Libraries.dev "Distortion Waves" (libraries.dev/waves,
 * MIT, React/WebGL2): a colourful wave opens from the element that
 * started it and carries one view into another. This is an original
 * 2D-canvas re-implementation for BriefReady's vanilla stack:
 * a wavy front sweeps up from the pressed button with chromatic
 * edge bands and a few particles, then dissolves.
 */
(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let canvas = null;
  let raf = 0;

  function ensureCanvas() {
    if (canvas) return canvas;
    canvas = document.createElement('canvas');
    canvas.className = 'wave-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    return canvas;
  }

  /**
   * Send a wave up from (x, y) in viewport coordinates.
   * palette: array of [r,g,b] edge colours.
   */
  window.briefWave = function briefWave(x, y, palette) {
    if (reduced) return;
    const colors = palette || [[29, 92, 58], [184, 134, 47], [255, 229, 138]];
    const c = ensureCanvas();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth;
    const H = window.innerHeight;
    c.width = W * dpr;
    c.height = H * dpr;
    c.style.width = W + 'px';
    c.style.height = H + 'px';
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const particles = Array.from({ length: 42 }, () => ({
      x: x + (Math.random() - 0.5) * 220,
      y: y + (Math.random() - 0.5) * 30,
      vx: (Math.random() - 0.5) * 2.4,
      vy: -(1.2 + Math.random() * 3.2),
      r: 1 + Math.random() * 2.6,
      c: colors[Math.floor(Math.random() * colors.length)],
    }));

    const start = performance.now();
    const DURATION = 1050;
    cancelAnimationFrame(raf);

    function frame(now) {
      const t = Math.min((now - start) / DURATION, 1);
      // ease: quick pull, soft swell, settle
      const ease = 1 - Math.pow(1 - t, 3);
      ctx.clearRect(0, 0, W, H);

      const frontY = y - ease * (y + 240); // front travels above the top
      const fade = t < 0.62 ? 1 : 1 - (t - 0.62) / 0.38;
      const amp = 26 * Math.sin(Math.min(t * 1.6, 1) * Math.PI); // swell then calm
      const lean = (x / W - 0.5) * 90; // wave leans toward the press point

      // chromatic edge bands (offset copies of the front)
      const bands = [
        { off: 26, col: colors[2], alpha: 0.5 },
        { off: 14, col: colors[1], alpha: 0.65 },
        { off: 0, col: colors[0], alpha: 0.92 },
      ];
      for (const band of bands) {
        ctx.beginPath();
        const baseY = frontY + band.off;
        ctx.moveTo(-40, H + 40);
        for (let px = -40; px <= W + 40; px += 14) {
          const wave =
            Math.sin((px / W) * Math.PI * 3.2 + t * 9) * amp +
            Math.sin((px / W) * Math.PI * 7.5 - t * 13) * amp * 0.35;
          const slope = ((px - x) / W) * lean * (1 - ease);
          ctx.lineTo(px, baseY + wave + slope);
        }
        ctx.lineTo(W + 40, H + 40);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, baseY - 60, 0, H);
        const [r, g, b] = band.col;
        grad.addColorStop(0, `rgba(${r},${g},${b},${band.alpha * fade})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},${band.alpha * 0.25 * fade})`);
        ctx.fillStyle = grad;
        ctx.fill();
      }

      // particles riding the front
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy -= 0.03;
        const [r, g, b] = p.c;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r},${g},${b},${0.85 * fade})`;
        ctx.fill();
      }

      if (t < 1) raf = requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, W, H);
    }
    raf = requestAnimationFrame(frame);
  };

  /** Wave from an element's centre. */
  window.briefWaveFrom = function briefWaveFrom(el, palette) {
    if (!el) return;
    const r = el.getBoundingClientRect();
    window.briefWave(r.left + r.width / 2, r.top + r.height / 2, palette);
  };
})();
