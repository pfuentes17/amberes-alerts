/* Amberes · descarga de datos de cada gráfico (Chart.js 4).
   Se registra como plugin global: a cada gráfico de más de 90 px de alto le agrega un botón ⤓ arriba a la derecha con
   «Datos (Excel/CSV)» y «Imagen (PNG)». El CSV sale con ; como separador, coma decimal y BOM UTF-8, para que Excel en
   español lo abra directo. Toma los datos que el gráfico tiene cargados en ese momento (rango y filtros incluidos).
   Se incluye en cada dashboard justo después de la librería Chart.js. */
(function () {
  if (typeof Chart === 'undefined') return;

  var css = document.createElement('style');
  css.textContent =
    '.cdl-b{position:absolute;top:2px;right:2px;z-index:5;width:22px;height:22px;padding:0;border:1px solid rgba(240,244,248,.14);' +
    'background:rgba(12,26,40,.72);color:rgba(240,244,248,.55);font:13px/20px sans-serif;cursor:pointer;opacity:0;transition:opacity .15s;}' +
    '.cdl-w:hover .cdl-b,.cdl-b:focus,.cdl-b.open{opacity:1;}' +
    '@media (hover:none){.cdl-b{opacity:.7;}}' +
    '.cdl-b:hover{color:#f0f4f8;border-color:rgba(240,244,248,.35);}' +
    '.cdl-m{position:absolute;top:26px;right:2px;z-index:6;display:none;min-width:150px;background:#0c1a28;border:1px solid rgba(240,244,248,.16);' +
    'box-shadow:0 6px 18px rgba(0,0,0,.4);}' +
    '.cdl-m.open{display:block;}' +
    '.cdl-m button{display:block;width:100%;text-align:left;background:none;border:0;color:rgba(240,244,248,.85);font:11px/1.2 inherit;' +
    'font-family:inherit;padding:8px 11px;cursor:pointer;letter-spacing:.3px;}' +
    '.cdl-m button:hover{background:rgba(74,159,212,.14);}';
  document.head.appendChild(css);

  function titulo(canvas) {
    var el = canvas, t = '';
    for (var i = 0; i < 6 && el && !t; i++) {
      el = el.parentElement;
      if (!el) break;
      var hs = el.querySelectorAll('.ct, .ctitle, .card-title, .chart-title, .ttl, h3, h4, .st');
      for (var j = hs.length - 1; j >= 0 && !t; j--) {   // el título más cercano antes del gráfico, fuera de tablas
        var h = hs[j];
        if (h.closest('table') || h.contains(canvas)) continue;
        if (!(h.compareDocumentPosition(canvas) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (h.textContent.trim()) t = h.textContent.trim();
      }
    }
    return t || document.title || 'grafico';
  }

  function slug(s) {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 70) || 'grafico';
  }

  function num(v) {
    if (v === null || v === undefined || v === '' || (typeof v === 'number' && !isFinite(v))) return '';
    if (typeof v === 'number') return String(+v.toPrecision(12)).replace('.', ',');
    return String(v);
  }

  function cell(v) {
    var s = num(v);
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function txt(l) { return Array.isArray(l) ? l.join(' ') : (l === undefined || l === null ? '' : String(l)); }

  function csv(chart) {
    var d = chart.data, ds = d.datasets || [];   // todas las series, también las ocultas desde la leyenda
    var rows = [];
    var obj = ds.some(function (x) { return (x.data || []).some(function (p) { return p && typeof p === 'object' && !Array.isArray(p); }); });
    if (obj) {   // dispersión / series con {x, y}: una fila por punto
      rows.push(['Serie', 'X', 'Y', 'Etiqueta']);
      ds.forEach(function (x) {
        (x.data || []).forEach(function (p, j) {
          if (p && typeof p === 'object') rows.push([txt(x.label), p.x, p.y, txt(p.label || p.t || p.n || (d.labels || [])[j])]);
          else rows.push([txt(x.label), txt((d.labels || [])[j]), p, '']);
        });
      });
    } else {
      var L = d.labels || [], n = Math.max(L.length, Math.max.apply(null, ds.map(function (x) { return (x.data || []).length; }).concat([0])));
      rows.push(['Período'].concat(ds.map(function (x, i) { return txt(x.label) || ('Serie ' + (i + 1)); })));
      for (var j = 0; j < n; j++) {
        rows.push([txt(L[j])].concat(ds.map(function (x) {
          var v = (x.data || [])[j];
          return Array.isArray(v) ? v.join(' a ') : v;   // barras flotantes [min,max]
        })));
      }
    }
    return '﻿' + rows.map(function (r) { return r.map(cell).join(';'); }).join('\r\n');
  }

  function bajar(nombre, href) {
    var a = document.createElement('a');
    a.href = href; a.download = nombre;
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); if (href.indexOf('blob:') === 0) URL.revokeObjectURL(href); }, 400);
  }

  function png(chart) {
    var c = chart.canvas, o = document.createElement('canvas');
    o.width = c.width; o.height = c.height;
    var g = o.getContext('2d'), bg = getComputedStyle(document.body).backgroundColor;
    g.fillStyle = (!bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') ? '#0c1a28' : bg;
    g.fillRect(0, 0, o.width, o.height);
    g.drawImage(c, 0, 0);
    return o.toDataURL('image/png');
  }

  function cerrar() { document.querySelectorAll('.cdl-m.open,.cdl-b.open').forEach(function (e) { e.classList.remove('open'); }); }
  document.addEventListener('click', function (e) { if (!e.target.closest || !e.target.closest('.cdl-w')) cerrar(); });

  function montar(chart) {
    var c = chart.canvas, p = c && c.parentElement;
    if (!p || p.querySelector(':scope > .cdl-b')) return;
    if (c.clientHeight < 90 || c.clientWidth < 160) return;          // sparklines y mini-gráficos: sin botón
    if (getComputedStyle(p).position === 'static') p.style.position = 'relative';
    p.classList.add('cdl-w');
    var b = document.createElement('button'), m = document.createElement('div');
    b.className = 'cdl-b'; b.type = 'button'; b.title = 'Descargar datos del gráfico'; b.setAttribute('aria-label', 'Descargar datos del gráfico');
    b.textContent = '⤓';
    m.className = 'cdl-m';
    m.innerHTML = '<button type="button" data-k="csv">Datos (Excel / CSV)</button><button type="button" data-k="png">Imagen (PNG)</button>';
    b.addEventListener('click', function (e) { e.stopPropagation(); var o = !m.classList.contains('open'); cerrar(); if (o) { m.classList.add('open'); b.classList.add('open'); } });
    m.addEventListener('click', function (e) {
      var k = e.target.getAttribute('data-k'); if (!k) return;
      e.stopPropagation(); cerrar();
      var ch = Chart.getChart(c) || chart, nom = 'Amberes_' + slug(titulo(c)) + '_' + new Date().toISOString().slice(0, 10);
      if (k === 'csv') bajar(nom + '.csv', URL.createObjectURL(new Blob([csv(ch)], { type: 'text/csv;charset=utf-8' })));
      else bajar(nom + '.png', png(ch));
    });
    p.appendChild(b); p.appendChild(m);
  }

  // Los gráficos de pestañas ocultas se crean con tamaño 0: se monta el botón cuando el canvas toma tamaño (al abrir la pestaña).
  var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function (es) {
    es.forEach(function (e) {
      var ch = Chart.getChart(e.target);
      if (ch) { try { montar(ch); } catch (x) { /* nunca romper el gráfico */ } }
      if (e.target.parentElement && e.target.parentElement.querySelector(':scope > .cdl-b')) ro.unobserve(e.target);
    });
  }) : null;
  Chart.register({
    id: 'amberesDescarga',
    afterInit: function (chart) { if (ro && chart.canvas) ro.observe(chart.canvas); },
    afterRender: function (chart) { try { montar(chart); } catch (e) { /* nunca romper el gráfico */ } }
  });
})();
