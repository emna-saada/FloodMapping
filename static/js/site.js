/* Public site: header state, mobile nav, scroll reveal, number counters, password helpers, video. */
(function () {
  'use strict';
  const header = document.querySelector('.site-header');
  const onScroll = () => header && header.classList.toggle('scrolled', window.scrollY > 24);
  onScroll(); window.addEventListener('scroll', onScroll, { passive: true });

  const tog = document.querySelector('[data-nav-toggle]');
  if (tog) tog.addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open'); tog.setAttribute('aria-expanded', open);
  });

  // reveal on scroll + counters
  const fmt = (v, dec) => v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  function count(el) {
    const target = parseFloat(el.dataset.count), dec = +(el.dataset.dec || 0);
    if (isNaN(target)) return;
    const small = el.querySelector('small'), suffix = small ? small.outerHTML : '';
    const t0 = performance.now(), dur = 1400;
    (function tick(t) {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 4);
      el.innerHTML = fmt(target * e, dec) + suffix;
      if (k < 1) requestAnimationFrame(tick);
    })(t0);
  }
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((ents) => {
    ents.forEach((en) => {
      if (!en.isIntersecting) return;
      en.target.classList.add('in');
      en.target.querySelectorAll('[data-count]').forEach(count);
      if (en.target.dataset.count) count(en.target);
      io.unobserve(en.target);
    });
  }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' }) : null;
  document.querySelectorAll('.reveal, .stats-strip, [data-count]').forEach((el) => io ? io.observe(el) : el.classList.add('in'));

  // flash auto-dismiss
  document.querySelectorAll('.flash').forEach((f, i) => setTimeout(() => { f.style.transition = 'opacity .4s'; f.style.opacity = 0; setTimeout(() => f.remove(), 400); }, 6000 + i * 600));

  // password show/hide + strength
  document.querySelectorAll('[data-pw-toggle]').forEach((b) => b.addEventListener('click', () => {
    const i = b.parentNode.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password';
  }));
  document.querySelectorAll('[data-pw-meter]').forEach((inp) => {
    const bar = inp.closest('.field').querySelector('.meter-pw i');
    inp.addEventListener('input', () => {
      const v = inp.value; let s = 0;
      if (v.length >= 8) s++; if (v.length >= 12) s++; if (/[A-Z]/.test(v) && /[a-z]/.test(v)) s++; if (/\d/.test(v)) s++; if (/[^A-Za-z0-9]/.test(v)) s++;
      bar.style.width = (s / 5 * 100) + '%';
      bar.style.background = ['#e8554e', '#e8554e', '#ef9a1f', '#f5b14c', '#2fcab9', '#14b0a1'][s];
    });
  });

  // hero video: play when visible, "watch" button scrolls + plays with sound controls
  const vid = document.getElementById('heroVideo');
  if (vid) {
    const vio = new IntersectionObserver((e) => { e[0].isIntersecting ? vid.play().catch(() => {}) : vid.pause(); }, { threshold: .4 });
    vio.observe(vid);
  }
  document.querySelectorAll('[data-play]').forEach((a) => a.addEventListener('click', (e) => {
    if (!vid) return;
    e.preventDefault(); vid.scrollIntoView({ behavior: 'smooth', block: 'center' });
    vid.currentTime = 0; vid.muted = false; vid.play().catch(() => {});
  }));
})();
