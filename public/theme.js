/* BriefReady theme toggle — visual only. Does not touch app state/logic. */
(function () {
  var root = document.documentElement;
  var btn = document.getElementById('themeToggle');
  if (!btn) return;

  function current() {
    return root.dataset.theme === 'dark' ? 'dark' : 'light';
  }
  function sync() {
    var dark = current() === 'dark';
    btn.setAttribute('aria-pressed', String(dark));
    btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  }
  sync();

  btn.addEventListener('click', function () {
    var next = current() === 'dark' ? 'light' : 'dark';
    root.classList.add('theme-transition');
    root.dataset.theme = next;
    try { localStorage.setItem('briefready-theme', next); } catch (e) {}
    btn.classList.remove('squish');
    void btn.offsetWidth; /* restart squish-and-morph animation */
    btn.classList.add('squish');
    sync();
    window.setTimeout(function () {
      root.classList.remove('theme-transition');
      btn.classList.remove('squish');
    }, 650);
  });
})();
