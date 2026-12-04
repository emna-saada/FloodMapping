/* FloodMapping dashboard: Leaflet 2D map, CesiumJS 3D globe, flood simulation player, analysis, notes.
   All layer catalogue, GeoJSON and results come from the PostgreSQL database through the Flask API. */
(async function () {
  'use strict';
  const csrf = document.querySelector('meta[name=csrf]').content;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d = 0) => Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ICON = {
    drop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3s7 7.5 7 12a7 7 0 0 1-14 0c0-4.5 7-12 7-12z"/></svg>',
    depth: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v14M7 12l5 5 5-5M4 21h16"/></svg>',
    wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/><path d="M2 17c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/></svg>',
    layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>'
  };
  const PAL = ['#2fcab9', '#e9c46a', '#47a6e3', '#386641', '#a3a380', '#f4a261', '#c8312b', '#8c6d31', '#6a4c93', '#e76f51', '#90be6d', '#577590', '#bc4749', '#4a6fa5', '#c49c94', '#6b705c', '#f28482', '#84a59d', '#b5838d'];
  const HAZ = [[0.5, 'Low', '#9fd8c9', '#0b3d35'], [1, 'Moderate', '#f5b14c', '#4a2c00'], [2, 'High', '#ef7d3c', '#fff'], [Infinity, 'Very high', '#c8312b', '#fff']];
  const hazard = (d) => HAZ.find((h) => d < h[0]);
  const hzBadge = (d) => { const h = hazard(d); return '<span class="hz" style="background:' + h[2] + ';color:' + h[3] + '">' + h[1] + ' hazard</span>'; };

  /* ------------------------------------------------------------ config */
  let cfg;
  try {
    const r = await fetch('/api/config');
    if (r.status === 401) { location.href = '/login?next=/dashboard'; return; }
    cfg = await r.json();
  } catch (e) { $('#loader span').textContent = 'Could not load the configuration. Check the server.'; return; }
  const R = cfg.results || {}, PJ = R.project || {}, HY = R.hydraulic || {}, EX = R.exposure || {};
  const CENTER = cfg.layers.center, ZOOM = cfg.layers.zoom;
  let mode = localStorage.getItem('fm.view') === '3d' ? '3d' : '2d';
  let sim = null, idx = 0, timer = null, loop = true, prevIdx = 0;
  let viewer3d = null, cesiumReady = null, simLayers3d = [], simKey3d = null, bldgTileset = null, orbitOn = false, orbitFn = null, fadeRaf = 0;

  const logAct = (event, detail) => fetch('/api/activity', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ event, detail }) }).catch(() => {});
  const api = (url, opt = {}) => fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } }, opt)).then((r) => r.json());

  /* ------------------------------------------------------------ 2D map */
  const map = L.map('map', { zoomControl: false, preferCanvas: true, fadeAnimation: true, zoomSnap: 0.25 }).setView(CENTER, ZOOM);
  const T = (x) => 'https://server.arcgisonline.com/ArcGIS/rest/services/' + x + '/MapServer/tile/{z}/{y}/{x}';
  const BASEMAPS = [
    { id: 'sat', name: 'Satellite', layer: L.tileLayer(T('World_Imagery'), { maxZoom: 18, attribution: 'Imagery &copy; Esri' }), thumb: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/9/200/268' },
    { id: 'dark', name: 'Dark', layer: L.tileLayer(T('Canvas/World_Dark_Gray_Base'), { maxZoom: 16, attribution: 'Tiles &copy; Esri' }), thumb: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/9/200/268' },
    { id: 'light', name: 'Light', layer: L.tileLayer(T('Canvas/World_Light_Gray_Base'), { maxZoom: 16, attribution: 'Tiles &copy; Esri' }), thumb: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/9/200/268' },
    { id: 'topo', name: 'Topo', layer: L.tileLayer(T('World_Topo_Map'), { maxZoom: 18, attribution: 'Tiles &copy; Esri' }), thumb: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/9/200/268' }
  ];
  let basemap = null;
  function setBasemap(id) {
    const b = BASEMAPS.find((x) => x.id === id) || BASEMAPS[0];
    if (basemap) map.removeLayer(basemap.layer);
    basemap = b; b.layer.addTo(map); b.layer.bringToBack();
    $$('.bm').forEach((el) => el.classList.toggle('on', el.dataset.id === b.id));
    localStorage.setItem('fm.base', b.id);
  }
  $('#basemaps').innerHTML = BASEMAPS.map((b) => '<button class="bm" data-id="' + b.id + '" title="' + b.name + '" style="background-image:url(' + b.thumb + ')"><span>' + b.name + '</span></button>').join('');
  $$('.bm').forEach((el) => el.addEventListener('click', () => setBasemap(el.dataset.id)));
  setBasemap(localStorage.getItem('fm.base') || 'sat');
  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
  map.createPane('simPane'); map.getPane('simPane').style.zIndex = 390;
  const notesLayer = L.layerGroup().addTo(map);

  /* ------------------------------------------------------------ raster value lookups (exact values encoded in RGB) */
  async function loadLookup(url, m) {
    const blob = await (await fetch(url)).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bmp, 0, 0);
    const px = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const s = m.bounds[0][0], w = m.bounds[0][1], n = m.bounds[1][0], e = m.bounds[1][1];
    return { at(lat, lng) {
      if (lat < s || lat > n || lng < w || lng > e) return null;
      const x = Math.min(cv.width - 1, Math.floor((lng - w) / (e - w) * cv.width));
      const y = Math.min(cv.height - 1, Math.floor((n - lat) / (n - s) * cv.height));
      const i = (y * cv.width + x) * 4, v = px[i] * 65536 + px[i + 1] * 256 + px[i + 2];
      return v ? (v - 1) / m.value_scale : null;
    } };
  }
  const look = { depth: null, arrival: null, wse: null };

  function pointInfo(lat, lng) {
    const out = {};
    if (sim && look.depth) {
      const mx = look.depth.at(lat, lng);
      if (mx !== null && mx > 0.005) {
        out.max = mx;
        const f = sim.frames[idx], ar = look.arrival ? look.arrival.at(lat, lng) : null;
        out.permanent = ar !== null && ar > 1;
        out.arrival = ar !== null && ar <= 1 ? ar : null;
        out.cur = ar === null ? mx : (ar > 1 ? mx : mx * clamp((f.stage - ar) / (1 - ar), 0, 1));
      }
    }
    if (look.wse) { const w = look.wse.at(lat, lng); if (w !== null && out.max !== undefined) { out.wse = w; out.ground = w - out.max; } }
    return out.max !== undefined ? out : null;
  }
  function pointCard(lat, lng, p) {
    const f = sim.frames[idx], wet = p.cur > 0.005;
    let h = '<div class="pop"><div class="pop-h" style="--c:' + (p.permanent ? '#5d7a8a' : hazard(p.max)[2]) + '"><small>Point analysis · ' + lat.toFixed(4) + ', ' + lng.toFixed(4) + '</small><b>' + (p.permanent ? 'Permanent water body' : (wet ? 'Flooded at this step' : 'Dry at this step')) + '</b></div><div class="pop-b">';
    h += '<div class="bigv"><strong>' + (wet ? p.cur.toFixed(2) : '0.00') + '</strong><span>m deep now</span></div>';
    if (!p.permanent) h += hzBadge(p.max) + ' <span class="small-note">at peak</span>';
    h += '<table style="margin-top:8px">';
    h += '<tr><th>Maximum depth</th><td>' + p.max.toFixed(2) + ' m</td></tr>';
    if (p.wse !== undefined) h += '<tr><th>Max water level</th><td>' + p.wse.toFixed(1) + ' m a.s.l.</td></tr><tr><th>Ground level</th><td>' + p.ground.toFixed(1) + ' m a.s.l.</td></tr>';
    if (p.arrival !== null && p.arrival !== undefined) h += '<tr><th>Floods from</th><td>' + Math.round(p.arrival * 100) + '% of peak stage</td></tr>';
    h += '<tr><th>Current step</th><td>' + esc(shortLabel(f.label)) + '</td></tr></table>';
    h += '<div class="pfoot">Values from the HEC-RAS Plan 01 rasters (about 28 m cells). The hazard level is indicative and based on depth only.</div></div></div>';
    return h;
  }

  /* ------------------------------------------------------------ layers */
  const layers = {};
  const nameOf = (p) => p.LIB_FR || p.LEGEND || p.DES_PET || p.Name || p.TYPE || p.GOUV_FR || '';
  const cap = (s) => { s = String(s); return s.charAt(0).toUpperCase() + s.slice(1); };
  function styleColor(def) { const st = def.style || {}; return st.fillColor || st.color || '#2a86d0'; }

  function featureCard(L_, props) {
    const def = L_.def, fields = def.fields || {}, color = def.category && L_.colors ? L_.colors[props[def.category]] : styleColor(def);
    let rows = '';
    Object.keys(fields).forEach((k) => {
      let v = props[k];
      if (v === null || v === undefined || String(v).trim() === '') return;
      if (typeof v === 'number') v = num(v, v % 1 ? 2 : 0);
      if (k === 'ETAT_TRA') v = v === 'Existant' ? 'Existing' : (v === 'Futur' ? 'Planned' : v);
      let chip = def.category === k && L_.colors ? '<i class="chip" style="background:' + L_.colors[props[k]] + '"></i>' : '';
      rows += '<tr><th>' + esc(fields[k]) + '</th><td>' + chip + esc(typeof v === 'string' ? cap(v) : v) + '</td></tr>';
    });
    let extra = '';
    if (def.id === 'dams' && props.CAPACITE !== undefined && L_.maxCap) extra = '<div class="small-note">Storage capacity</div><div class="meter"><i style="width:' + (props.CAPACITE / L_.maxCap * 100) + '%"></i></div><div class="small-note">' + num(props.CAPACITE, 1) + ' of ' + num(L_.maxCap, 1) + ' Mm³ (largest dam)</div>';
    if (def.id === 'river_network' && props.ORD_STR) extra = '<div class="small-note">Strahler order ' + props.ORD_STR + ' of ' + L_.maxOrd + '</div><div class="meter"><i style="width:' + (props.ORD_STR / L_.maxOrd * 100) + '%"></i></div>';
    if (def.id === 'localities') { const p = (EX.localities || []).find((x) => x.name.toLowerCase() === String(props.LIB_FR || '').toLowerCase()); if (p) extra = '<div class="small-note">Distance to the modelled flood edge</div><div class="bigv"><strong>' + p.km + '</strong><span>km</span></div>'; }
    const nm = nameOf(props);
    return '<div class="pop"><div class="pop-h" style="--c:' + color + '"><small>' + esc(def.popup_title || def.title) + '</small><b>' + esc(nm ? cap(nm) : def.title) + '</b></div><div class="pop-b">' + extra + '<table>' + (rows || '<tr><td>No attributes</td></tr>') + '</table><div class="actions"><button data-zoom>Zoom to feature</button></div></div></div>';
  }

  let lastFeatureClick = 0;
  async function loadVector(L_) {
    const def = L_.def;
    const data = await (await fetch('/api/layers/' + def.id + '.geojson')).json();
    L_.data = data;
    if (def.category) {
      const cats = [...new Set(data.features.map((f) => f.properties[def.category]))].sort();
      L_.colors = {}; cats.forEach((c, i) => { L_.colors[c] = PAL[i % PAL.length]; });
    }
    if (def.id === 'dams') L_.maxCap = Math.max(...data.features.map((f) => f.properties.CAPACITE || 0));
    if (def.id === 'river_network') L_.maxOrd = Math.max(...data.features.map((f) => f.properties.ORD_STR || 0));
    const st = def.style || {};
    const base = (f) => {
      const s = Object.assign({ weight: 1.2, opacity: 1, fillOpacity: 0.35 }, st);
      if (L_.colors) { s.fillColor = L_.colors[f.properties[def.category]]; s.color = 'rgba(255,255,255,.35)'; }
      if (def.id === 'river_network') { s.weight = 0.6 + (f.properties.ORD_STR || 1) * 0.55; s.color = '#58b4f0'; }
      if (st.animate) s.className = 'flow-line';
      return s;
    };
    L_.style = (f) => { const s = base(f); s.opacity *= L_.op; s.fillOpacity *= L_.op; return s; };
    L_.leaflet = L.geoJSON(data, {
      renderer: st.animate ? L.svg() : L.canvas({ padding: 0.3 }),
      style: L_.style,
      pointToLayer: (f, ll) => L.circleMarker(ll, { radius: st.radius || 6, color: '#fff', weight: 2, fillColor: st.color || '#e8554e', fillOpacity: 0.95 }),
      onEachFeature: (f, lyr) => {
        lyr.bindPopup(() => featureCard(L_, f.properties), { maxWidth: 340, minWidth: 260, autoPanPaddingTopLeft: [20, 90], autoPanPaddingBottomRight: [80, 160] });
        lyr.on('click', () => { lastFeatureClick = Date.now(); });
        if (def.geometry !== 'point') {
          lyr.on('mouseover', () => { lyr.setStyle({ weight: (base(f).weight || 1) + 2, fillOpacity: Math.min(0.75, (base(f).fillOpacity || .3) + .2) * L_.op }); });
          lyr.on('mouseout', () => L_.leaflet.resetStyle(lyr));
        }
        const nm = nameOf(f.properties);
        if (nm && (def.geometry === 'point' || def.id === 'dams')) lyr.bindTooltip(cap(nm), { direction: 'top', offset: [0, -6], className: 'tip-d' });
      }
    });
    return L_.leaflet;
  }
  async function loadRaster(L_) {
    const def = L_.def;
    L_.meta = L_.meta || await (await fetch('/data/rasters/' + def.meta)).json();
    L_.leaflet = L.imageOverlay('/data/rasters/' + def.file, L_.meta.bounds, { opacity: (def.opacity || 0.7) * L_.op, interactive: false, className: 'sim-img' });
    return L_.leaflet;
  }
  function applyOpacity(L_) {
    if (!L_.leaflet) return;
    if (L_.def.type === 'raster') L_.leaflet.setOpacity((L_.def.opacity || 0.7) * L_.op); else L_.leaflet.setStyle(L_.style);
    if (L_.img3d) L_.img3d.alpha = (L_.def.opacity || 0.8) * L_.op;
  }
  async function setLayerVisible(L_, on) {
    L_.visible = on; L_.row.classList.toggle('on', on); L_.input.checked = on;
    try {
      if (on && !L_.leaflet) { L_.row.classList.add('busy'); await (L_.def.type === 'raster' ? loadRaster(L_) : loadVector(L_)); L_.row.classList.remove('busy'); renderLegend(L_); }
      if (mode === '2d') { if (on) L_.leaflet.addTo(map); else if (L_.leaflet) map.removeLayer(L_.leaflet); }
      if (mode === '3d') sync3D();
      if (on && L_.def.id !== 'study_area') logAct('layer_on', L_.def.id);
    } catch (e) { console.error(e); L_.row.classList.remove('busy'); L_.row.classList.add('err'); }
    renderKpis();
  }
  function swatch(L_) {
    const def = L_.def, st = def.style || {};
    if (def.type === 'raster') return '<span class="lswatch raster" style="background:linear-gradient(135deg,' + (def.id === 'dem' ? '#333399,#99eb85,#997c76,#fff' : def.id === 'wse_max' ? '#440154,#21918c,#fde725' : '#a8dcf5,#2a86d0,#0a2f7a,#6a1b9a') + ')"></span>';
    if (def.geometry === 'line') return '<span class="lswatch line"><i style="background:' + (st.color || '#58b4f0') + '"></i></span>';
    if (def.geometry === 'point') return '<span class="lswatch point" style="background:rgba(255,255,255,.06)"><i style="background:' + (st.color || '#e8554e') + '"></i></span>';
    if (def.category) return '<span class="lswatch" style="background:conic-gradient(' + PAL.slice(0, 6).join(',') + ')"></span>';
    return '<span class="lswatch" style="background:' + (st.fillColor || st.color) + ';opacity:.9;border:2px solid ' + (st.color || '#fff') + '"></span>';
  }
  function renderLegend(L_) {
    const def = L_.def, el = L_.legendEl; let h = '';
    if (L_.colors) h = '<ul class="legend-list">' + Object.keys(L_.colors).map((k) => '<li><i class="chip" style="background:' + L_.colors[k] + '"></i>' + esc(cap(k)) + '</li>').join('') + '</ul>';
    else if (L_.meta && L_.meta.classes) h = '<ul class="legend-list">' + L_.meta.classes.map((c) => '<li><i class="chip" style="background:' + c.color + '"></i>' + esc(c.label) + '</li>').join('') + '</ul>';
    else if (L_.meta && L_.meta.legend) h = '<div class="gradbar" style="background:linear-gradient(to right,' + L_.meta.legend.join(',') + ')"></div><div class="gradticks"><span>' + Math.round(L_.meta.vmin) + ' m</span><span>' + Math.round(L_.meta.vmax) + ' m</span></div>';
    el.innerHTML = h;
  }

  const list = $('#layerList'); list.innerHTML = '';
  cfg.layers.groups.forEach((g) => {
    const box = document.createElement('div'); box.className = 'lgroup';
    box.innerHTML = '<button class="lgroup-h">' + ICON.chev + '<span>' + esc(g.name) + '</span><span class="cnt">' + g.layers.length + '</span></button><div class="lrows"></div>';
    box.querySelector('.lgroup-h').onclick = () => box.classList.toggle('closed');
    list.appendChild(box);
    g.layers.forEach((def) => {
      const L_ = { def, visible: false, op: 1 }; layers[def.id] = L_;
      const row = document.createElement('div'); row.className = 'lrow'; row.dataset.search = (def.title + ' ' + g.name).toLowerCase(); L_.row = row;
      const sub = def.type === 'raster' ? 'Raster' + (def.three_d === false ? ' · 2D only' : ' · 2D + 3D') : (def.feature_count || 0) + ' feature' + (def.feature_count === 1 ? '' : 's') + (def.three_d === false ? ' · 2D only' : '');
      row.innerHTML = '<div class="lrow-main">' + swatch(L_) + '<div class="ltitle"><b>' + esc(def.title) + '</b><small>' + sub + '</small></div>' +
        '<button class="more" aria-label="Layer details">' + ICON.chev + '</button><label class="sw" title="Show layer"><input type="checkbox" aria-label="Show ' + esc(def.title) + '"><i></i></label></div>' +
        '<div class="lrow-x"><p>' + esc(def.description || '') + (def.source ? '<br><em>Source: ' + esc(def.source) + '</em>' : '') + '</p>' +
        '<div class="row"><span>Opacity</span><input type="range" class="range" min="0.1" max="1" step="0.05" value="1"><button class="zoomto">Zoom to</button></div><div class="lleg"></div></div>';
      L_.input = row.querySelector('input[type=checkbox]'); L_.legendEl = row.querySelector('.lleg');
      L_.input.addEventListener('change', (e) => setLayerVisible(L_, e.target.checked));
      row.querySelector('.more').onclick = () => { row.classList.toggle('open'); if (row.classList.contains('open') && !L_.legendEl.innerHTML && def.type === 'raster') fetch('/data/rasters/' + def.meta).then((r) => r.json()).then((m) => { L_.meta = m; renderLegend(L_); }); };
      row.querySelector('.range').oninput = (e) => { L_.op = +e.target.value; applyOpacity(L_); };
      row.querySelector('.zoomto').onclick = async () => {
        if (!L_.visible) await setLayerVisible(L_, true);
        const b = L_.def.type === 'raster' ? L.latLngBounds(L_.meta.bounds) : L_.leaflet.getBounds();
        if (mode === '2d') map.flyToBounds(b, { duration: 1.2, padding: [40, 40] }); else flyRect3D(b);
      };
      box.querySelector('.lrows').appendChild(row);
    });
  });
  $('#layerSearch').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    $$('.lrow').forEach((r) => { r.style.display = !q || r.dataset.search.includes(q) ? '' : 'none'; });
  });
  map.on('popupopen', (e) => {
    const b = e.popup.getElement().querySelector('[data-zoom]'), src = e.popup._source;
    if (b && src) b.onclick = () => { if (src.getBounds) map.flyToBounds(src.getBounds(), { padding: [60, 60], maxZoom: 14, duration: 1 }); else map.flyTo(src.getLatLng(), 13, { duration: 1 }); };
  });
  const startLayers = Object.values(layers).filter((l) => l.def.visible);
  await Promise.all(startLayers.map((l) => setLayerVisible(l, true)));

  /* ------------------------------------------------------------ KPIs */
  const kpiDefs = [
    ['area', 'Flooded area', 'linear-gradient(135deg,#47a6e3,#0e4c92)', ICON.drop],
    ['depth', 'Max depth', 'linear-gradient(135deg,#a26ad1,#6a1b9a)', ICON.depth],
    ['stage', 'River stage', 'linear-gradient(135deg,#f5b14c,#e8554e)', ICON.wave],
    ['layers', 'Active layers', 'linear-gradient(135deg,#2fcab9,#0d8f84)', ICON.layers]];
  $('#kpis').innerHTML = kpiDefs.map((k) => '<div class="kpi"><span class="ki" style="background:' + k[2] + '">' + k[3] + '</span><div><span>' + k[1] + '</span><strong id="k_' + k[0] + '">-</strong></div></div>').join('');
  function setKpi(id, v) { const el = $('#k_' + id); if (!el) return; if (el.textContent !== v) { el.textContent = v; el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick'); } }
  function renderKpis() {
    const f = sim && sim.frames[idx];
    setKpi('area', f ? num(f.area_km2, 2) + ' km²' : '-');
    setKpi('depth', f ? (f.max_depth > 15 ? '> 15 m' : num(f.max_depth, 1) + ' m') : '-');
    setKpi('stage', f ? Math.round(f.stage * 100) + '% of peak' : '-');
    setKpi('layers', Object.values(layers).filter((l) => l.visible).length + ' / ' + Object.keys(layers).length);
  }

  /* ------------------------------------------------------------ panel tabs + collapse */
  function openTab(t) {
    $$('.rail-btn[data-tab]').forEach((x) => x.classList.toggle('on', x.dataset.tab === t));
    $$('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + t));
    $('#side').classList.remove('collapsed'); setTimeout(() => map.invalidateSize(), 360);
  }
  $$('.rail-btn[data-tab]').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
  const toggleSide = () => { $('#side').classList.toggle('collapsed'); setTimeout(() => { map.invalidateSize(); if (viewer3d) viewer3d.resize(); }, 380); };
  $('#btnCollapse').onclick = toggleSide;

  /* ------------------------------------------------------------ simulation */
  const sel = $('#simSelect'), range = $('#frameRange');
  const simUrl = (f) => '/data/simulations/' + sim.folder + '/' + f.file;
  const shortLabel = (s) => String(s || '').replace(' of peak stage', ' of peak').replace('Peak stage - maximum extent', 'Peak · maximum extent').replace(' - ', ' · ');
  const phaseOf = (s) => /peak/i.test(s) && !/of peak/i.test(s) ? 'peak' : (/reced/i.test(s) ? 'recede' : 'rise');
  let ovA = null, ovB = null, front = null, imgs = [], fadeSeq = 0;
  cfg.simulations.forEach((s, i) => { const o = document.createElement('option'); o.value = i; o.textContent = s.title; sel.appendChild(o); });
  if (!cfg.simulations.length) { sel.innerHTML = '<option>No simulation available</option>'; $('#dock').classList.add('hidden'); }
  const opacity = () => +$('#simOpacity').value;

  function buildSpark() {
    const fr = sim.frames, W = 1000, H = 30, maxA = Math.max(...fr.map((f) => f.area_km2 || 0)) || 1;
    const xs = (i) => 8 / 1000 * W + i / (fr.length - 1) * (W - 16 / 1000 * W);
    const pts = fr.map((f, i) => [xs(i), H - 2 - (f.area_km2 || 0) / maxA * (H - 6)]);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const svg = $('#spark'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = '<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#47a6e3" stop-opacity=".55"/><stop offset="1" stop-color="#47a6e3" stop-opacity="0"/></linearGradient>' +
      '<clipPath id="past"><rect id="pastRect" x="0" y="0" width="0" height="' + H + '"/></clipPath></defs>' +
      '<path d="' + line + ' L' + pts[pts.length - 1][0] + ' ' + H + ' L' + pts[0][0] + ' ' + H + 'Z" fill="url(#sg)" opacity=".45"/>' +
      '<path d="' + line + '" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="1.5" vector-effect="non-scaling-stroke"/>' +
      '<path d="' + line + '" fill="none" stroke="#2fcab9" stroke-width="2.2" clip-path="url(#past)" vector-effect="non-scaling-stroke"/>' +
      '<line class="cursor" id="sparkCur" x1="0" x2="0" y1="0" y2="' + H + '" vector-effect="non-scaling-stroke"/>';
    svg._xs = xs;
    $('#ticks').innerHTML = fr.map((f, i) => '<i style="left:' + (i / (fr.length - 1) * 100) + '%" class="' + (phaseOf(f.label) === 'peak' ? 'peak' : '') + '" data-i="' + i + '" title="' + esc(shortLabel(f.label)) + '"></i>').join('');
    $$('#ticks i').forEach((t) => t.addEventListener('click', () => { stop(); show(+t.dataset.i); }));
  }
  function legendHtml(classes) { return classes.map((c) => '<li><i class="chip" style="background:' + c.color + '"></i>' + esc(c.label) + '</li>').join(''); }

  function selectSim(i) {
    stop(); sim = cfg.simulations[i]; if (!sim) return; idx = 0;
    imgs = sim.frames.map((f) => { const im = new Image(); im.decoding = 'async'; im.src = simUrl(f); return im; });
    [ovA, ovB].forEach((o) => o && map.removeLayer(o));
    ovA = L.imageOverlay(simUrl(sim.frames[0]), sim.bounds, { opacity: opacity(), interactive: false, className: 'sim-img', pane: 'simPane' });
    ovB = L.imageOverlay(simUrl(sim.frames[0]), sim.bounds, { opacity: 0, interactive: false, className: 'sim-img', pane: 'simPane' });
    front = ovA;
    range.max = sim.frames.length - 1; range.value = 0;
    const nt = $('#simNotice'); nt.hidden = !(sim.notice || sim.demo); nt.textContent = sim.notice || '';
    $('#simDesc').textContent = sim.description || '';
    $('#simLegend').innerHTML = legendHtml(sim.classes || []);
    $('#dockLegend').innerHTML = '<span style="font-weight:700;letter-spacing:.06em;text-transform:uppercase">Depth</span>' + (sim.classes || []).map((c) => '<span><i style="background:' + c.color + '"></i>' + esc(c.label) + '</span>').join('');
    look.depth = look.arrival = null;
    if (sim.values) loadLookup('/data/simulations/' + sim.folder + '/' + sim.values, sim).then((lk) => { look.depth = lk; }).catch(() => {});
    if (sim.arrival) loadLookup('/data/simulations/' + sim.folder + '/' + sim.arrival, Object.assign({}, sim, { value_scale: sim.arrival_scale })).then((lk) => { look.arrival = lk; }).catch(() => {});
    buildSpark(); simKey3d = null;
    applyMode().then(() => show(0, true));
    logAct('simulation_view', sim.id + ':' + mode);
  }

  function show(i, instant) {
    if (!sim) return;
    const n = sim.frames.length;
    prevIdx = idx; idx = ((i % n) + n) % n;
    const f = sim.frames[idx], ph = phaseOf(f.label);
    if (document.activeElement !== range) range.value = idx;
    $('#frameLabel').textContent = shortLabel(f.label); $('#frameCount').textContent = (idx + 1) + ' / ' + n;
    const pe = $('#phase'); pe.className = 'phase ' + (ph === 'peak' ? 'peak' : ph === 'recede' ? 'recede' : ''); pe.textContent = ph === 'peak' ? 'Peak' : ph === 'recede' ? 'Receding' : 'Rising';
    $('#sNowLabel').textContent = shortLabel(f.label); $('#sNowArea').textContent = num(f.area_km2, 2) + ' km²';
    $('#sNowDepth').textContent = f.max_depth > 15 ? '> 15 m' : num(f.max_depth, 1) + ' m'; $('#sNowStage').textContent = Math.round(f.stage * 100) + '%';
    const svg = $('#spark'); if (svg._xs) { const x = svg._xs(idx); $('#sparkCur').setAttribute('x1', x); $('#sparkCur').setAttribute('x2', x); $('#pastRect').setAttribute('width', x); }
    $$('#ticks i').forEach((t, k) => t.classList.toggle('past', k <= idx && !t.classList.contains('peak')));
    // 2D cross-fade between two stacked overlays
    if (ovA && mode === '2d') {
      const back = front === ovA ? ovB : ovA, url = simUrl(f), token = ++fadeSeq;
      ovA.off('load'); ovB.off('load');                       // drop swaps queued by earlier, faster clicks
      if (instant) { front.setUrl(url); front.setOpacity(opacity()); back.setOpacity(0); }
      else {
        const go = () => { if (token !== fadeSeq) return; back.setOpacity(opacity()); front.setOpacity(0); front = back; };
        if (back._url === url && back._image && back._image.complete) go();
        else { back.once('load', go); back.setUrl(url); }
      }
    }
    if (viewer3d && simLayers3d.length) fade3D(idx, instant);
    renderKpis(); refreshHover();
  }
  function play() {
    if (!sim) return; $('#btnPlay').classList.add('playing');
    const step = () => { if (!loop && idx === sim.frames.length - 1) { stop(); return; } show(idx + 1); timer = setTimeout(step, +$('#speed').value); };
    timer = setTimeout(step, 250);
  }
  function stop() { clearTimeout(timer); timer = null; $('#btnPlay').classList.remove('playing'); }
  const toggle = () => (timer ? stop() : play());
  $('#btnPlay').onclick = toggle;
  $('#btnNext').onclick = () => { stop(); show(idx + 1); };
  $('#btnPrev').onclick = () => { stop(); show(idx - 1); };
  $('#btnLoop').onclick = (e) => { loop = !loop; e.currentTarget.classList.toggle('on', loop); };
  range.oninput = () => { stop(); const k = Math.round(+range.value); if (k !== idx) show(k); };
  range.onchange = () => { range.value = idx; };
  $('#speed').onchange = () => { if (timer) { stop(); play(); } };
  $('#simOpacity').oninput = (e) => {
    $('#opOut').textContent = Math.round(e.target.value * 100) + '%';
    if (front) front.setOpacity(+e.target.value);
    if (simLayers3d[idx]) simLayers3d[idx].alpha = +e.target.value;
  };
  sel.onchange = () => selectSim(+sel.value);

  /* hover readout (2D) */
  let hoverLL = null, hoverPt = null, hoverRaf = 0;
  function refreshHover() {
    const tip = $('#hoverTip');
    if (!hoverLL || mode !== '2d' || !$('#hoverRead').checked) { tip.hidden = true; return; }
    const p = pointInfo(hoverLL.lat, hoverLL.lng);
    if (!p) { tip.hidden = true; return; }
    const wet = p.cur > 0.005, h = hazard(p.max);
    tip.innerHTML = p.permanent ? '<i style="background:#8fa7b3"></i>Permanent water' : '<i style="background:' + (wet ? h[2] : '#4a5d73') + '"></i>' + (wet ? '<b>' + p.cur.toFixed(2) + ' m</b> now · ' : 'Dry now · ') + 'max ' + p.max.toFixed(2) + ' m';
    tip.style.left = hoverPt.x + 'px'; tip.style.top = hoverPt.y + 'px'; tip.hidden = false;
  }
  map.on('mousemove', (e) => {
    $('#coords').textContent = e.latlng.lat.toFixed(5) + ', ' + e.latlng.lng.toFixed(5);
    hoverLL = e.latlng; hoverPt = e.containerPoint;
    cancelAnimationFrame(hoverRaf); hoverRaf = requestAnimationFrame(refreshHover);
  });
  map.on('mouseout', () => { hoverLL = null; $('#hoverTip').hidden = true; });

  /* click: point analysis (or note placement) */
  let picking = false, pickLL = null, pickMarker = null;
  map.on('click', (e) => {
    if (picking) { setPick(e.latlng); return; }
    if (Date.now() - lastFeatureClick < 80) return;
    const p = pointInfo(e.latlng.lat, e.latlng.lng);
    if (p) L.popup({ maxWidth: 320, minWidth: 270, className: 'pt-pop', autoPanPaddingTopLeft: [20, 90], autoPanPaddingBottomRight: [80, 160] }).setLatLng(e.latlng).setContent(pointCard(e.latlng.lat, e.latlng.lng, p)).openOn(map);
  });

  /* ------------------------------------------------------------ view mode */
  $$('#viewSeg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  async function setMode(m) { if (m === mode) return; mode = m; localStorage.setItem('fm.view', m); await applyMode(); if (sim) { show(idx, true); logAct('simulation_view', sim.id + ':' + mode); } }
  async function applyMode() {
    $$('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    document.body.classList.toggle('mode-3d', mode === '3d'); document.body.classList.toggle('mode-2d', mode === '2d');
    $('#map').hidden = mode !== '2d'; $('#cesium').hidden = mode !== '3d'; $('#coords').hidden = mode !== '2d';
    if (mode === '2d') {
      banner(''); map.invalidateSize();
      Object.values(layers).forEach((l) => { if (l.visible && l.leaflet && !map.hasLayer(l.leaflet)) l.leaflet.addTo(map); });
      if (ovA && sim) { ovA.addTo(map); ovB.addTo(map); }
      if (orbitOn) setOrbit(false);
    } else {
      [ovA, ovB].forEach((o) => o && map.removeLayer(o));
      await ensure3D();
    }
  }
  $('#btnHome').onclick = () => { if (mode === '2d') map.flyTo(CENTER, ZOOM, { duration: 1.4 }); else fly3D('home'); };
  const fitFlood = () => { if (!sim) return; if (mode === '2d') map.flyToBounds(sim.bounds, { duration: 1.4, padding: [60, 60] }); else fly3D('sim'); };
  $('#btnFit').onclick = fitFlood;
  $('#zIn').onclick = () => (mode === '2d' ? map.zoomIn() : zoom3D(1));
  $('#zOut').onclick = () => (mode === '2d' ? map.zoomOut() : zoom3D(-1));
  $('#btnFull').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); };

  /* ------------------------------------------------------------ 3D (CesiumJS) */
  const banner = (msg) => { const b = $('#banner'); b.textContent = msg || ''; b.hidden = !msg; };
  let toastTimer;
  const toast = (html) => { const t = $('#toast'); t.innerHTML = '<div class="toast-card">' + html + '</div>'; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 9000); };
  $('#toast').addEventListener('click', () => { $('#toast').hidden = true; });
  const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  const CESIUM = 'https://cdn.jsdelivr.net/npm/cesium@1.124.0/Build/Cesium/';

  async function ensure3D() {
    try {
      if (!cesiumReady) {
        banner('Loading the 3D engine...');
        cesiumReady = (async () => {
          const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = CESIUM + 'Widgets/widgets.css'; document.head.appendChild(css);
          await loadScript(CESIUM + 'Cesium.js');
          const hasToken = !!cfg.cesium_token;
          if (hasToken) Cesium.Ion.defaultAccessToken = cfg.cesium_token;
          viewer3d = new Cesium.Viewer('cesium', {
            baseLayer: Cesium.ImageryLayer.fromProviderAsync(Cesium.ArcGisMapServerImageryProvider.fromUrl('https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer')),
            baseLayerPicker: false, geocoder: false, timeline: false, animation: false, sceneModePicker: false,
            navigationHelpButton: false, homeButton: false, fullscreenButton: false, infoBox: true, selectionIndicator: true,
            requestRenderMode: false, msaaSamples: 4
          });
          const sc = viewer3d.scene;
          sc.globe.depthTestAgainstTerrain = true; sc.globe.enableLighting = false;
          sc.skyAtmosphere.hueShift = -0.02; sc.fog.density = 0.00018;
          sc.verticalExaggeration = +$('#exagg').value;
          if (hasToken) sc.setTerrain(Cesium.Terrain.fromWorldTerrain({ requestVertexNormals: true }));
          viewer3d.screenSpaceEventHandler.setInputAction((mv) => {
            const picked = sc.pick(mv.position); if (Cesium.defined(picked) && picked.id) return;
            const c = sc.globe.pick(viewer3d.camera.getPickRay(mv.position), sc); if (!c) return;
            const g = Cesium.Cartographic.fromCartesian(c), la = Cesium.Math.toDegrees(g.latitude), lo = Cesium.Math.toDegrees(g.longitude);
            const p = pointInfo(la, lo); if (p) toast(pointCard(la, lo, p));
          }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
          viewer3d.screenSpaceEventHandler.setInputAction(() => { if (orbitOn) { setOrbit(false); $('#orbit').checked = false; } }, Cesium.ScreenSpaceEventType.LEFT_DOWN);
          return hasToken;
        })();
      }
      const hasToken = await cesiumReady;
      banner(hasToken ? '' : 'No Cesium ion token: the 3D view has no terrain relief. Set CESIUM_ION_TOKEN in .env to enable world terrain and 3D buildings.');
      await build3DSim(); await sync3D(); fly3D('sim'); viewer3d.resize();
      if ($('#bldg').checked) setBuildings(true);
    } catch (e) {
      console.error(e); banner('The 3D view could not be loaded (internet connection needed). Back to 2D.');
      mode = '2d'; applyMode();
    }
  }
  function fly3D(target) {
    if (!viewer3d) return;
    if (target === 'home' || !sim) {
      viewer3d.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(CENTER[1], CENTER[0] - 0.55, 52000), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-38), roll: 0 }, duration: 2.2 });
      return;
    }
    const b = sim.bounds, cLat = (b[0][0] + b[1][0]) / 2, cLon = (b[0][1] + b[1][1]) / 2;
    // look east-north-east along the Medjerda valley so the whole flood band is in view
    viewer3d.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(b[0][1] - 0.07, cLat - 0.075, 9500), orientation: { heading: Cesium.Math.toRadians(72), pitch: Cesium.Math.toRadians(-24), roll: 0 }, duration: 2.8, easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT });
  }
  function flyRect3D(llb) {
    if (!viewer3d) return;
    viewer3d.camera.flyTo({ destination: Cesium.Rectangle.fromDegrees(llb.getWest(), llb.getSouth(), llb.getEast(), llb.getNorth()), duration: 1.8 });
  }
  async function build3DSim() {
    if (!sim || !viewer3d || simKey3d === sim.id) return;
    simLayers3d.forEach((l) => viewer3d.imageryLayers.remove(l, true)); simLayers3d = [];
    const rect = Cesium.Rectangle.fromDegrees(sim.bounds[0][1], sim.bounds[0][0], sim.bounds[1][1], sim.bounds[1][0]);
    for (let k = 0; k < sim.frames.length; k++) {
      const p = await Cesium.SingleTileImageryProvider.fromUrl(simUrl(sim.frames[k]), { rectangle: rect });
      const l = viewer3d.imageryLayers.addImageryProvider(p);
      l.alpha = k === idx ? opacity() : 0; l.show = k === idx; l.nearestSampling = true; simLayers3d.push(l);
    }
    simKey3d = sim.id;
  }
  function fade3D(k, instant) {
    cancelAnimationFrame(fadeRaf);
    const target = simLayers3d[k], op = opacity(), others = simLayers3d.filter((l, j) => j !== k && l.show);
    target.show = true; viewer3d.imageryLayers.raiseToTop(target);
    if (instant) { target.alpha = op; others.forEach((l) => { l.alpha = 0; l.show = false; }); return; }
    const t0 = performance.now(), a0 = target.alpha, starts = others.map((l) => l.alpha);
    (function step(t) {
      const e = Math.min(1, (t - t0) / 450);
      target.alpha = a0 + (op - a0) * e;
      others.forEach((l, j) => { l.alpha = starts[j] * (1 - e); if (e === 1) l.show = false; });
      if (e < 1) fadeRaf = requestAnimationFrame(step);
    })(t0);
  }
  async function sync3D() {
    if (!viewer3d) return;
    for (const id in layers) {
      const L_ = layers[id], def = L_.def;
      if (def.three_d === false) continue;
      if (def.type === 'raster') {
        if (L_.visible && !L_.img3d) {
          L_.meta = L_.meta || await (await fetch('/data/rasters/' + def.meta)).json();
          const bb = L_.meta.bounds, rc = Cesium.Rectangle.fromDegrees(bb[0][1], bb[0][0], bb[1][1], bb[1][0]);
          L_.img3d = viewer3d.imageryLayers.addImageryProvider(await Cesium.SingleTileImageryProvider.fromUrl('/data/rasters/' + def.file, { rectangle: rc }));
          L_.img3d.alpha = (def.opacity || 0.8) * L_.op;
        }
        if (L_.img3d) L_.img3d.show = L_.visible;
        continue;
      }
      if (L_.visible && !L_.ds3d) {
        if (!L_.data) await loadVector(L_);
        const st = def.style || {}, css = (c, a) => Cesium.Color.fromCssColorString(c || '#2a86d0').withAlpha(a === undefined ? 1 : a);
        L_.ds3d = await Cesium.GeoJsonDataSource.load(L_.data, { clampToGround: true, stroke: css(def.id === 'river_network' ? '#58b4f0' : st.color), fill: css(st.fillColor || st.color, Math.max(st.fillOpacity ?? 0.3, 0.2)), strokeWidth: Math.max(2, st.weight || 1.5), markerColor: css(st.color || '#e8554e'), markerSize: 30, markerSymbol: def.geometry === 'point' ? 'town-hall' : undefined });
        const outlineOnly = def.geometry === 'polygon' && (st.fillOpacity ?? 0.3) < 0.1;
        L_.ds3d.entities.values.forEach((en) => {
          if (outlineOnly && en.polygon) {
            const pos = en.polygon.hierarchy.getValue(Cesium.JulianDate.now()).positions;
            en.polyline = new Cesium.PolylineGraphics({ positions: pos.concat([pos[0]]), clampToGround: true, width: 3, material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.fromCssColorString('#2fcab9'), dashLength: 24 }) });
            en.polygon = undefined;
          }
          const props = {}; if (en.properties) en.properties.propertyNames.forEach((n) => { props[n] = en.properties[n].getValue(); });
          en.name = cap(nameOf(props) || def.title);
          en.description = featureCard(L_, props).replace('<div class="actions"><button data-zoom>Zoom to feature</button></div>', '');
          if (def.geometry === 'point') {
            en.label = new Cesium.LabelGraphics({ text: cap(nameOf(props)), font: '600 13px Inter, sans-serif', fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.fromCssColorString('#061223'), outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cesium.Cartesian2(0, -36), heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 120000) });
            if (en.billboard) { en.billboard.heightReference = Cesium.HeightReference.CLAMP_TO_GROUND; en.billboard.disableDepthTestDistance = Number.POSITIVE_INFINITY; }
          }
        });
        viewer3d.dataSources.add(L_.ds3d);
      }
      if (L_.ds3d) L_.ds3d.show = L_.visible;
    }
  }
  // OSM buildings sit at their true height: with terrain exaggerated they end up under the ground,
  // so the exaggeration is held at 1x while buildings are shown and restored afterwards.
  let exaggBeforeBldg = null;
  function setExagg(v) { $('#exagg').value = v; $('#exOut').textContent = v + '×'; if (viewer3d) viewer3d.scene.verticalExaggeration = +v; }
  async function setBuildings(on) {
    if (!viewer3d) return;
    try {
      if (on && !cfg.cesium_token) { banner('3D buildings need a Cesium ion token (CESIUM_ION_TOKEN).'); $('#bldg').checked = false; return; }
      if (on && !bldgTileset) {
        bldgTileset = await Cesium.createOsmBuildingsAsync({ style: new Cesium.Cesium3DTileStyle({
          color: { conditions: [["${feature['cesium#estimatedHeight']} > 15", "color('#6fa6dc')"], ['true', "color('#cfe2f5')"]] } }) });
        viewer3d.scene.primitives.add(bldgTileset);
      }
      if (bldgTileset) bldgTileset.show = on;
      if (on) {
        if (+$('#exagg').value !== 1) { exaggBeforeBldg = $('#exagg').value; setExagg(1); }
        if (viewer3d.camera.positionCartographic.height > 6000) {
          toast('Buildings appear when you zoom in on a town. Flying to Jendouba...');
          viewer3d.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(8.776, 36.484, 1400), orientation: { heading: Cesium.Math.toRadians(10), pitch: Cesium.Math.toRadians(-35), roll: 0 }, duration: 2.5 });
        }
      } else if (exaggBeforeBldg !== null) { setExagg(exaggBeforeBldg); exaggBeforeBldg = null; }
    } catch (e) { console.error(e); banner('3D buildings could not be loaded.'); $('#bldg').checked = false; }
  }
  function setOrbit(on) {
    orbitOn = on; if (!viewer3d) return;
    if (orbitFn) { viewer3d.clock.onTick.removeEventListener(orbitFn); orbitFn = null; }
    if (on && sim) {
      const b = sim.bounds, c = Cesium.Cartesian3.fromDegrees((b[0][1] + b[1][1]) / 2, (b[0][0] + b[1][0]) / 2, 150);
      viewer3d.camera.lookAt(c, new Cesium.HeadingPitchRange(viewer3d.camera.heading, Cesium.Math.toRadians(-32), 26000));
      orbitFn = () => viewer3d.camera.rotateRight(0.0016); viewer3d.clock.onTick.addEventListener(orbitFn);
    } else viewer3d.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
  }
  function zoom3D(dir) { if (!viewer3d) return; const h = Math.max(viewer3d.camera.positionCartographic.height, 200); dir > 0 ? viewer3d.camera.zoomIn(h * 0.35) : viewer3d.camera.zoomOut(h * 0.35); }
  $('#bldg').onchange = (e) => setBuildings(e.target.checked);
  $('#orbit').onchange = (e) => setOrbit(e.target.checked);
  $('#exagg').oninput = (e) => {
    $('#exOut').textContent = e.target.value + '×'; if (viewer3d) viewer3d.scene.verticalExaggeration = +e.target.value;
    if ($('#bldg').checked && +e.target.value > 1) { exaggBeforeBldg = null; banner('Above 1× the 3D buildings sink under the raised terrain; set 1× to see them.'); } else banner('');
  };

  /* ------------------------------------------------------------ analysis panel */
  (function renderAnalysis() {
    const box = $('#analysisBox'); let h = '';
    const hb = (label, val, pct, color, suffix) => '<div class="hbar"><span class="lbl">' + (color ? '<i class="chip" style="background:' + color + ';width:10px;height:10px;border-radius:3px;flex:none"></i>' : '') + '<span>' + esc(label) + '</span></span><span class="val">' + val + (suffix || '') + '</span><div class="trk"><i style="width:' + clamp(pct, 1, 100) + '%;background:' + (color || 'linear-gradient(90deg,#2fcab9,#2a86d0)') + '"></i></div></div>';
    if (HY.flooded_area_km2) {
      h += '<div class="a-block"><h3>Hydraulic indices · Plan 01</h3><div class="a-stats"><div><strong>' + HY.flooded_area_km2 + '</strong><span>km² flooded</span></div><div><strong>' + HY.mean_depth_m + '</strong><span>m mean depth</span></div><div><strong>' + (EX.depth_percentiles_m ? EX.depth_percentiles_m['50'] : '-') + '</strong><span>m median</span></div>' +
        '<div><strong>' + (EX.depth_percentiles_m ? EX.depth_percentiles_m['90'] : '-') + '</strong><span>m P90</span></div><div><strong>' + (EX.permanent_water_km2 ?? '-') + '</strong><span>km² perm. water</span></div><div><strong>' + HY.max_depth_m + '</strong><span>m max (outlier)</span></div></div></div>';
      const tot = (HY.depth_classes || []).reduce((a, c) => a + c.area_km2, 0) || 1;
      h += '<div class="a-block"><h3>Area per depth class</h3>' + (HY.depth_classes || []).map((c) => hb(c.name, c.area_km2, c.area_km2 / tot * 100 * 2.4, c.color, ' km²')).join('') + '</div>';
    }
    if (EX.share_over_0_5m !== undefined) {
      const a = EX.share_over_0_5m, b = EX.share_over_1m, c = EX.share_over_2m, segs = [[1 - a, '#9fd8c9', 'Low'], [a - b, '#f5b14c', 'Moderate'], [b - c, '#ef7d3c', 'High'], [c, '#c8312b', 'Very high']];
      h += '<div class="a-block"><h3>Indicative hazard (depth-based)</h3><div class="hazard">' + segs.map((s) => '<i style="width:' + s[0] * 100 + '%;background:' + s[1] + '" title="' + s[2] + '"></i>').join('') + '</div><ul class="legend-list">' + segs.map((s) => '<li><i class="chip" style="background:' + s[1] + '"></i>' + s[2] + '<span style="margin-left:auto;font-family:var(--mono)">' + (s[0] * 100).toFixed(1) + '%</span></li>').join('') + '</ul><p class="small-note" style="margin-top:8px">Thresholds 0.5 / 1 / 2 m. ' + Math.round(b * 100) + '% of the flooded area is deeper than 1 m.</p></div>';
    }
    if (EX.land_cover) {
      const lc = EX.land_cover.filter((r) => r.name !== 'Outside layer').slice(0, 7);
      h += '<div class="a-block"><h3>Land cover under water</h3>' + lc.map((r, i) => hb(cap(r.name), r.area_km2, r.share * 100 / lc[0].share, PAL[i], ' km²')).join('') + '</div>';
    }
    if (EX.localities) {
      h += '<div class="a-block"><h3>Localities · distance to flood edge</h3>' + EX.localities.map((p, i) => '<button class="place" data-i="' + i + '">' + ICON.pin + '<span>' + esc(p.name) + '</span><span class="km ' + (p.km < 1 ? 'hot' : p.km < 5 ? 'warm' : '') + '">' + p.km + ' km</span></button>').join('') + '</div>';
    }
    const ahp = (R.ahp && R.ahp.criteria) || [];
    if (ahp.length) h += '<div class="a-block"><h3>AHP susceptibility weights</h3>' + ahp.map((c) => hb(c.name, Math.round(c.weight * 100), c.weight / 0.15 * 100, null, '%')).join('') + '</div>';
    const hr = PJ.hecras;
    if (hr) h += '<div class="a-block"><h3>Model</h3><div class="a-stats"><div><strong>' + num(hr.mesh.cells) + '</strong><span>cells</span></div><div><strong>' + hr.mesh.dx_m + ' m</strong><span>mesh</span></div><div><strong>' + hr.time_step_s + ' s</strong><span>time step</span></div><div><strong>' + num(hr.hydrograph.peak_q) + '</strong><span>m³/s peak</span></div><div><strong>' + hr.mass_balance.error_pct + '%</strong><span>volume error</span></div><div><strong>' + (hr.hydrograph.hours.length - 1) + ' h</strong><span>event</span></div></div><p class="small-note" style="margin-top:10px">' + esc(hr.software) + ' · ' + esc(hr.solver) + '</p></div>';
    box.innerHTML = h || '<p class="small-note">No results loaded yet.</p>';
    let pulse = null;
    $$('.place', box).forEach((b) => b.addEventListener('click', () => {
      const p = EX.localities[+b.dataset.i];
      if (mode === '3d' && viewer3d) { viewer3d.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(p.lon, p.lat - 0.06, 7000), orientation: { pitch: Cesium.Math.toRadians(-35) }, duration: 1.8 }); return; }
      map.flyTo([p.lat, p.lon], 13, { duration: 1.4 });
      if (pulse) map.removeLayer(pulse);
      pulse = L.marker([p.lat, p.lon], { icon: L.divIcon({ className: '', html: '<div class="pulse-marker"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(map).bindTooltip(p.name + ' · ' + p.km + ' km from flood', { className: 'tip-d', permanent: true, direction: 'top', offset: [0, -10] });
    }));
  })();

  /* ------------------------------------------------------------ notes */
  function setPick(ll) {
    pickLL = ll; picking = false; document.body.classList.remove('picking'); $('#notePick').classList.remove('on');
    if (pickMarker) map.removeLayer(pickMarker);
    pickMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="pulse-marker"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(map);
    $('#notePos').textContent = 'Location: ' + ll.lat.toFixed(4) + ', ' + ll.lng.toFixed(4);
  }
  $('#notePick').onclick = () => {
    if (mode !== '2d') setMode('2d');
    picking = !picking; document.body.classList.toggle('picking', picking); $('#notePick').classList.toggle('on', picking);
    $('#notePos').textContent = picking ? 'Click on the map to place the note...' : 'Location: map centre';
  };
  function renderNotes(notes) {
    notesLayer.clearLayers();
    $('#noteList').innerHTML = notes.length ? notes.map((n) => '<li><small><span>' + new Date(n.created_at).toLocaleString() + '</span>' + (n.lat !== null ? '<span>' + n.lat.toFixed(3) + ', ' + n.lon.toFixed(3) + '</span>' : '') + '</small>' + esc(n.note) +
      '<div class="acts">' + (n.lat !== null ? '<button data-go="' + n.id + '">Show on map</button>' : '') + '<button class="del" data-del="' + n.id + '">Delete</button></div></li>').join('') : '<li class="empty">No notes yet.</li>';
    notes.forEach((n) => { if (n.lat !== null) L.marker([n.lat, n.lon], { icon: L.divIcon({ className: '', html: '<div class="note-marker"></div>', iconSize: [26, 26], iconAnchor: [13, 26] }) }).bindPopup('<div class="pop"><div class="pop-h" style="--c:#ef9a1f"><small>My note</small><b>' + esc(new Date(n.created_at).toLocaleDateString()) + '</b></div><div class="pop-b">' + esc(n.note) + '</div></div>').addTo(notesLayer); });
    $$('[data-go]').forEach((b) => b.onclick = () => { const n = notes.find((x) => x.id === +b.dataset.go); if (mode !== '2d') setMode('2d'); map.flyTo([n.lat, n.lon], 13, { duration: 1.2 }); });
    $$('[data-del]').forEach((b) => b.onclick = async () => { await api('/api/notes/' + b.dataset.del, { method: 'DELETE' }); loadNotes(); });
  }
  async function loadNotes(post) {
    const r = await api('/api/notes', post ? { method: 'POST', body: JSON.stringify(post) } : { method: 'GET' });
    renderNotes(r.notes || []);
  }
  $('#noteSave').onclick = async () => {
    const t = $('#noteText').value.trim(); if (!t) { $('#noteText').focus(); return; }
    const c = pickLL || map.getCenter(); await loadNotes({ note: t, lat: c.lat, lon: c.lng });
    $('#noteText').value = ''; pickLL = null; if (pickMarker) { map.removeLayer(pickMarker); pickMarker = null; } $('#notePos').textContent = 'Location: map centre';
  };
  loadNotes();

  /* ------------------------------------------------------------ keyboard + help */
  const help = $('#helpModal');
  $('#btnHelp').onclick = () => { help.hidden = false; };
  help.addEventListener('click', (e) => { if (e.target === help || e.target.matches('[data-close]')) help.hidden = true; });
  document.addEventListener('keyup', (e) => { if (e.key === ' ' && e.target.tagName === 'BUTTON') e.preventDefault(); });
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input[type=text], input:not([type]), textarea, select')) return;
    if (e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight') { stop(); show(idx + 1); }
    else if (e.key === 'ArrowLeft') { stop(); show(idx - 1); }
    else if (e.key === '2') setMode('2d');
    else if (e.key === '3') setMode('3d');
    else if (e.key.toLowerCase() === 'f') fitFlood();
    else if (e.key === '[') toggleSide();
    else if (e.key === '?') help.hidden = !help.hidden;
    else if (e.key === 'Escape') { help.hidden = true; if (picking) $('#notePick').click(); }
  });

  /* ------------------------------------------------------------ start */
  const wse = Object.values(layers).find((l) => l.def.id === 'wse_max');
  if (wse) fetch('/data/rasters/' + wse.def.meta).then((r) => r.json()).then((m) => { wse.meta = m; if (m.values) return loadLookup('/data/rasters/' + m.values, m).then((lk) => { look.wse = lk; }); }).catch(() => {});
  renderKpis();
  if (cfg.simulations.length) selectSim(0); else applyMode();
  setTimeout(() => { $('#loader').classList.add('done'); if (sim && mode === '2d') map.flyToBounds(L.latLngBounds(sim.bounds).pad(0.15), { duration: 2 }); }, 350);
})();
