/* Admin console: overview, users, activity, layers, notes, database. */
(function () {
  'use strict';
  const csrf = document.querySelector('meta[name=csrf]').content;
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (s) => s ? new Date(s).toLocaleString() : '<span class="muted">never</span>';
  const api = (url, opt = {}) => fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } }, opt)).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; });
  const ev = { login: 'ok', admin_login: 'admin', login_failed: 'off', admin_login_failed: 'off', register: 'warn', simulation_view: '', layer_on: '' };
  const I = (p) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';

  $$('.a-nav[data-sec]').forEach((b) => b.addEventListener('click', () => {
    $$('.a-nav[data-sec]').forEach((x) => x.classList.toggle('on', x === b));
    $$('.a-sec').forEach((s) => s.classList.toggle('on', s.id === 'sec-' + b.dataset.sec));
    loaders[b.dataset.sec] && loaders[b.dataset.sec]();
  }));

  let chart;
  async function overview() {
    const o = await api('/api/admin/overview'), c = o.counts;
    const card = (t, v, s, g, ic) => '<div class="a-card"><div class="top"><span>' + t + '</span><span class="ki" style="background:' + g + '">' + I(ic) + '</span></div><strong>' + v + '</strong><small>' + s + '</small></div>';
    $('#cards').innerHTML =
      card('Users', c.users, c.active_users + ' active', 'linear-gradient(135deg,#47a6e3,#0e4c92)', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.4 3.3-5.5 6.5-5.5s5.9 2.1 6.5 5.5"/>') +
      card('Sign-ins', c.logins, c.failed + ' failed attempts', 'linear-gradient(135deg,#2fcab9,#0d8f84)', '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>') +
      card('Simulation views', c.sim_views, '2D and 3D', 'linear-gradient(135deg,#a26ad1,#6a1b9a)', '<path d="M2 12c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/>') +
      card('Map data', c.layers + ' layers', c.features.toLocaleString() + ' features · ' + c.notes + ' notes', 'linear-gradient(135deg,#f5b14c,#e8554e)', '<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>');
    $('#bUsers').textContent = c.users; $('#bLayers').textContent = c.layers; $('#bNotes').textContent = c.notes;
    $('#dbCards').innerHTML = card('Engine', o.db.dialect, o.db.dialect === 'postgresql' ? 'production database' : 'local fallback', 'linear-gradient(135deg,#47a6e3,#0e4c92)', '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13"/>') +
      card('Database', esc(o.db.database), 'host ' + esc(o.db.server), 'linear-gradient(135deg,#2fcab9,#0d8f84)', '<path d="M4 6h16M4 12h16M4 18h16"/>') +
      card('Tables', o.db.tables.length, 'SQLAlchemy models', 'linear-gradient(135deg,#a26ad1,#6a1b9a)', '<path d="M3 3h18v18H3zM3 9h18M9 3v18"/>') +
      card('Vector features', c.features.toLocaleString(), 'GeoJSON stored as JSONB', 'linear-gradient(135deg,#f5b14c,#e8554e)', '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/>');
    $('#dbTables').innerHTML = o.db.tables.map((t) => '<span>' + esc(t) + '</span>').join('');
    if (window.Chart) {
      if (chart) chart.destroy();
      Chart.defaults.color = '#7f95b1'; Chart.defaults.font.family = 'Inter, sans-serif';
      chart = new Chart($('#actChart'), { type: 'bar', data: { labels: o.days.map((d) => d.slice(5)), datasets: [
        { label: 'Sign-ins', data: o.logins, backgroundColor: '#2fcab9', borderRadius: 5 },
        { label: 'Simulation views', data: o.views, backgroundColor: '#47a6e3', borderRadius: 5 },
        { label: 'Registrations', data: o.registrations, backgroundColor: '#f5b14c', borderRadius: 5 }] },
        options: { maintainAspectRatio: false, plugins: { legend: { position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8 } } },
          scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 }, grid: { color: 'rgba(124,196,240,.08)' } } } } });
    }
    const a = await api('/api/admin/activity?limit=8');
    $('#latest').innerHTML = '<tbody>' + a.events.map((e) => '<tr><td><span class="tag-d ' + (ev[e.event] || '') + '">' + esc(e.event) + '</span></td><td>' + esc(e.username || '-') + '</td><td class="muted mono">' + new Date(e.created_at).toLocaleTimeString() + '</td></tr>').join('') + '</tbody>';
  }

  let allUsers = [];
  async function users() {
    allUsers = (await api('/api/admin/users')).users; renderUsers();
  }
  function renderUsers() {
    const q = ($('#userSearch').value || '').toLowerCase();
    const rows = allUsers.filter((u) => !q || (u.username + u.email + (u.full_name || '') + (u.organisation || '')).toLowerCase().includes(q));
    $('#usersTable').innerHTML = '<thead><tr><th>User</th><th>E-mail</th><th>Organisation</th><th>Role</th><th>Status</th><th>Created</th><th>Last sign-in</th><th></th></tr></thead><tbody>' +
      rows.map((u) => '<tr><td><b>' + esc(u.username) + '</b><br><span class="muted">' + esc(u.full_name || '') + '</span></td><td>' + esc(u.email) + '</td><td class="muted">' + esc(u.organisation || '-') + '</td>' +
        '<td><span class="tag-d ' + (u.role === 'admin' ? 'admin' : '') + '">' + u.role + '</span></td><td><span class="tag-d ' + (u.is_active ? 'ok' : 'off') + '">' + (u.is_active ? 'active' : 'disabled') + '</span></td>' +
        '<td class="muted mono">' + when(u.created_at) + '</td><td class="muted mono">' + when(u.last_login_at) + '</td><td style="white-space:nowrap">' +
        (u.role === 'admin' ? '<span class="muted">protected</span>' : '<button class="mini-btn" data-tog="' + u.id + '">' + (u.is_active ? 'Disable' : 'Enable') + '</button> <button class="mini-btn danger" data-del="' + u.id + '">Delete</button>') + '</td></tr>').join('') + '</tbody>';
    $$('[data-tog]').forEach((b) => b.onclick = async () => { const u = allUsers.find((x) => x.id === +b.dataset.tog); await api('/api/admin/users/' + u.id, { method: 'PATCH', body: JSON.stringify({ is_active: !u.is_active }) }); users(); });
    $$('[data-del]').forEach((b) => b.onclick = async () => { const u = allUsers.find((x) => x.id === +b.dataset.del); if (!confirm('Delete the account "' + u.username + '" and its notes? This cannot be undone.')) return; await api('/api/admin/users/' + u.id, { method: 'DELETE' }); users(); });
  }
  $('#userSearch').addEventListener('input', renderUsers);

  async function activity() {
    const f = $('#evFilter').value, a = await api('/api/admin/activity?limit=300' + (f ? '&event=' + encodeURIComponent(f) : ''));
    $('#actTable').innerHTML = '<thead><tr><th>When</th><th>Event</th><th>User</th><th>Detail</th><th>IP</th></tr></thead><tbody>' +
      (a.events.map((e) => '<tr><td class="muted mono">' + when(e.created_at) + '</td><td><span class="tag-d ' + (ev[e.event] || '') + '">' + esc(e.event) + '</span></td><td>' + esc(e.username || '-') + '</td><td class="muted">' + esc(e.detail || '') + '</td><td class="muted mono">' + esc(e.ip || '') + '</td></tr>').join('') || '<tr><td colspan="5" class="muted">No events.</td></tr>') + '</tbody>';
  }
  $('#evFilter').onchange = activity;

  async function layers() {
    const l = (await api('/api/admin/layers')).layers;
    const sw = (id, k, on) => '<label class="sw" style="margin:0"><input type="checkbox" data-l="' + id + '" data-k="' + k + '" ' + (on ? 'checked' : '') + '><i></i></label>';
    $('#layersTable').innerHTML = '<thead><tr><th>Layer</th><th>Group</th><th>Type</th><th>Features</th><th>Source</th><th>Published</th><th>On at start</th></tr></thead><tbody>' +
      l.map((x) => '<tr><td><b>' + esc(x.title) + '</b><br><span class="muted mono">' + esc(x.id) + '</span></td><td class="muted">' + esc(x.group) + '</td><td><span class="tag-d">' + x.kind + '</span></td><td class="mono">' + (x.feature_count ?? '-') + '</td><td class="muted">' + esc(x.source || '') + '</td><td>' + sw(x.id, 'published', x.published) + '</td><td>' + sw(x.id, 'visible_default', x.visible_default) + '</td></tr>').join('') + '</tbody>';
    $$('[data-l]').forEach((i) => i.onchange = () => api('/api/admin/layers/' + i.dataset.l, { method: 'PATCH', body: JSON.stringify({ [i.dataset.k]: i.checked }) }));
  }

  async function notes() {
    const n = (await api('/api/admin/notes')).notes;
    $('#notesTable').innerHTML = '<thead><tr><th>When</th><th>User</th><th>Note</th><th>Location</th></tr></thead><tbody>' +
      (n.map((x) => '<tr><td class="muted mono">' + when(x.created_at) + '</td><td>' + esc(x.username) + '</td><td>' + esc(x.note) + '</td><td class="muted mono">' + (x.lat !== null ? x.lat.toFixed(4) + ', ' + x.lon.toFixed(4) : '-') + '</td></tr>').join('') || '<tr><td colspan="4" class="muted">No notes yet.</td></tr>') + '</tbody>';
  }

  const loaders = { overview, users, activity, layers, notes, database: overview };
  overview().catch((e) => { $('#cards').innerHTML = '<div class="a-panel">Could not load: ' + esc(e.message) + '</div>'; });
})();
