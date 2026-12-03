/* Homepage teaser map: governorate limit, main rivers and the peak flood extent (public data). */
(async function () {
  'use strict';
  const el = document.getElementById('teaser'); if (!el || !window.L) return;
  const map = L.map(el, { zoomControl: false, scrollWheelZoom: false, attributionControl: true });
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: 'Tiles &copy; Esri' }).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.setView([36.55, 8.6], 9);
  try {
    const d = await (await fetch('/api/public/preview')).json();
    if (d.study_area) L.geoJSON(d.study_area, { style: { color: '#2fcab9', weight: 2, fillColor: '#2fcab9', fillOpacity: .05, dashArray: '6 6' } }).addTo(map);
    if (d.river_network) L.geoJSON(d.river_network, { style: (f) => ({ color: '#7cc4f0', weight: Math.max(1, (f.properties.ORD_STR || 3) - 2), opacity: .8 }) }).addTo(map);
    if (d.flood) {
      L.imageOverlay(d.flood.image, d.flood.bounds, { opacity: .95 }).addTo(map);
      const b = L.latLngBounds(d.flood.bounds).pad(0.35);
      setTimeout(() => map.flyToBounds(b, { duration: 2.2 }), 700);
    }
  } catch (e) { console.warn(e); }
})();
