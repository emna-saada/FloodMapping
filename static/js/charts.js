/* Charts for the Method and Results pages (Chart.js). Data come from the database via window.SUMMARY. */
(function () {
  'use strict';
  const S = window.SUMMARY || {}; if (!window.Chart) return;
  const C = { ink: '#0a1a2f', grid: '#e8eef5', muted: '#66788f', water: '#2a86d0', teal: '#14b0a1', amber: '#ef9a1f', coral: '#e8554e', violet: '#6a1b9a' };
  Chart.defaults.font.family = 'Inter, system-ui, sans-serif'; Chart.defaults.font.size = 12; Chart.defaults.color = C.muted;
  Chart.defaults.plugins.legend.display = false;
  Chart.defaults.plugins.tooltip.backgroundColor = C.ink; Chart.defaults.plugins.tooltip.padding = 10; Chart.defaults.plugins.tooltip.cornerRadius = 8;
  Chart.defaults.plugins.tooltip.titleFont = { weight: '600' };
  const scales = (x, y) => ({ x: Object.assign({ grid: { display: false }, border: { color: C.grid } }, x), y: Object.assign({ grid: { color: C.grid }, border: { display: false }, beginAtZero: true }, y) });
  const grad = (ctx, a, b) => { const g = ctx.createLinearGradient(0, 0, 0, ctx.canvas.height); g.addColorStop(0, a); g.addColorStop(1, b); return g; };
  const make = (id, cfg) => { const el = document.getElementById(id); if (!el) return; 
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { new Chart(el, cfg(el.getContext('2d'))); io.disconnect(); } }, { threshold: .25 }); io.observe(el); };

  const pj = S.project || {}, hr = pj.hecras || {}, hy = S.hydraulic || {}, ex = S.exposure || {};

  make('hydroChart', (ctx) => ({ type: 'line', data: { labels: (hr.hydrograph.hours || []).map((h) => h + ' h'),
    datasets: [{ data: hr.hydrograph.q, borderColor: C.water, borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 5, tension: .35, fill: true, backgroundColor: grad(ctx, 'rgba(42,134,208,.35)', 'rgba(42,134,208,0)') }] },
    options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, scales: scales({ ticks: { maxTicksLimit: 11 } }, { title: { display: true, text: 'Discharge (m³/s)' } }),
      plugins: { tooltip: { callbacks: { label: (c) => ' ' + c.parsed.y.toLocaleString('en-US') + ' m³/s' } } } } }));

  make('ahpChart', () => { const cr = (S.ahp && S.ahp.criteria) || pj.ahp.criteria; return { type: 'bar',
    data: { labels: cr.map((c) => c.name), datasets: [{ data: cr.map((c) => c.weight * 100), backgroundColor: cr.map((c, i) => i < 4 ? C.water : (i < 6 ? '#47a6e3' : '#9ccbec')), borderRadius: 6, barThickness: 16 }] },
    options: { indexAxis: 'y', maintainAspectRatio: false, scales: scales({ grid: { color: C.grid }, ticks: { callback: (v) => v + '%' } }, { grid: { display: false } }),
      plugins: { tooltip: { callbacks: { label: (c) => ' weight ' + c.parsed.x.toFixed(0) + '%' } } } } }; });

  make('manningChart', () => { const m = (hr.manning || []).filter((r) => r.id > 0).sort((a, b) => b.n - a.n); return { type: 'bar',
    data: { labels: m.map((r) => r.class), datasets: [{ data: m.map((r) => r.n), backgroundColor: m.map((r) => r.n >= .1 ? C.violet : r.n >= .05 ? C.teal : '#7dd3c8'), borderRadius: 6, barThickness: 14 }] },
    options: { indexAxis: 'y', maintainAspectRatio: false, scales: scales({ grid: { color: C.grid } }, { grid: { display: false } }),
      plugins: { tooltip: { callbacks: { label: (c) => " Manning's n = " + c.parsed.x.toFixed(3) } } } } }; });

  make('depthChart', () => { const d = hy.depth_classes || []; return { type: 'bar',
    data: { labels: d.map((c) => c.name), datasets: [{ data: d.map((c) => c.area_km2), backgroundColor: d.map((c) => c.color), borderRadius: 8, barPercentage: .7 }] },
    options: { maintainAspectRatio: false, scales: scales({}, { title: { display: true, text: 'km²' } }),
      plugins: { tooltip: { callbacks: { label: (c) => ' ' + c.parsed.y + ' km² (' + (c.parsed.y / hy.flooded_area_km2 * 100).toFixed(1) + '%)' } } } } }; });

  make('hazardChart', () => { const a = ex.share_over_0_5m, b = ex.share_over_1m, c = ex.share_over_2m;
    const vals = [1 - a, a - b, b - c, c].map((v) => +(v * 100).toFixed(1));
    return { type: 'doughnut', data: { labels: ['Low (< 0.5 m)', 'Moderate (0.5 – 1 m)', 'High (1 – 2 m)', 'Very high (> 2 m)'],
      datasets: [{ data: vals, backgroundColor: ['#9fd8c9', '#f5b14c', '#ef7d3c', '#c8312b'], borderWidth: 3, borderColor: '#fff', hoverOffset: 8 }] },
      options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { display: true, position: 'right', labels: { usePointStyle: true, padding: 14 } },
        tooltip: { callbacks: { label: (c) => ' ' + c.parsed + '% of flooded area' } } } } }; });

  make('progressChart', (ctx) => { const f = S.frames || []; return { type: 'line',
    data: { labels: f.map((x) => x.label.replace(' of peak stage', '').replace('Peak stage - maximum extent', 'Peak')), datasets: [
      { label: 'Flooded area (km²)', data: f.map((x) => x.area_km2), borderColor: C.water, backgroundColor: grad(ctx, 'rgba(42,134,208,.3)', 'rgba(42,134,208,0)'), fill: true, tension: .35, borderWidth: 2.5, pointRadius: 3, pointBackgroundColor: '#fff', pointBorderWidth: 2, yAxisID: 'y' },
      { label: 'Stage (% of peak)', data: f.map((x) => x.stage * 100), borderColor: C.amber, borderDash: [5, 4], borderWidth: 2, pointRadius: 0, tension: .2, yAxisID: 'y1' }] },
    options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: true, position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8 } } },
      scales: Object.assign(scales({ ticks: { maxRotation: 50, minRotation: 50, font: { size: 10 } } }, { title: { display: true, text: 'km²' } }),
        { y1: { position: 'right', min: 0, max: 100, grid: { display: false }, border: { display: false }, ticks: { callback: (v) => v + '%' } } }) } }; });

  make('lulcChart', () => { const l = (ex.land_cover || []).filter((r) => r.name !== 'Outside layer');
    const pal = { 'cultures irriguées': '#2fcab9', 'cultures annuelles': '#e9c46a', 'Zones humides': '#47a6e3', 'Forêt': '#386641', 'arboriculture en sec': '#a3a380', 'cultures hétérogènes': '#f4a261', 'Terrains construits': '#c8312b' };
    const nice = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    return { type: 'bar', data: { labels: l.map((r) => nice(r.name)), datasets: [{ data: l.map((r) => r.area_km2), backgroundColor: l.map((r) => pal[r.name] || '#9fb3cc'), borderRadius: 6, barThickness: 16 }] },
      options: { indexAxis: 'y', maintainAspectRatio: false, scales: scales({ grid: { color: C.grid }, title: { display: true, text: 'km² flooded' } }, { grid: { display: false } }),
        plugins: { tooltip: { callbacks: { label: (c) => ' ' + c.parsed.x + ' km² (' + (l[c.dataIndex].share * 100).toFixed(1) + '%)' } } } } }; });
})();
