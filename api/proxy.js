// Proxy consolidado — reemplaza 9 funciones individuales de 1 sola
// Uso: /api/proxy?src=<key>
const SOURCES = {
  bonds:      'https://data912.com/live/arg_bonds',
  cedears:    'https://data912.com/live/arg_cedears',
  notes:      'https://data912.com/live/arg_notes',
  corp:       'https://data912.com/live/arg_corp',
  dolar:      'https://dolarapi.com/v1/dolares',
  bcra:       'https://rendimientos.co/api/bcra',
  lecaps:     'https://rendimientos.co/api/lecaps',
  soberanos:  'https://rendimientos.co/api/soberanos',
  'cer-precios':  'https://rendimientos.co/api/cer-precios',
};

const BYMA_ON_URL = 'https://open.bymadata.com.ar/vanoms-be-core/rest/api/bymadata/free/negociable-obligations';
// rendimientos.co/api/cer (usado antes para "cer-index") quedó pisado ~13 días desde
// principios de septiembre 2026 pese a etiquetarse "BCRA (T-10)" — se detectó porque el
// gráfico de la curva CER en bonos.html se veía "siempre igual" (índice congelado). Se
// reemplaza por la serie oficial del BCRA (id 30) directo, tomando el último valor publicado.
const BCRA_CER_URL = 'https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/30';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=60');

  const src = req.query.src;

  // Titulares de diarios con enlace — se renuevan cada 10 minutos
  if (src === 'noticias') {
    const d = await noticias();
    res.setHeader('Cache-Control', d.ok ? 's-maxage=600, stale-while-revalidate=600' : 's-maxage=30');
    return res.status(d.ok ? 200 : 502).json(d);
  }

  // CER oficial — BCRA directo (id 30), CER a T-10 hábiles (misma convención de prospecto
  // usada para el CER₀ de emisión de los bonos CER en bonos.html: el CER de la fecha D no
  // se conoce hasta 10 días hábiles después, así que se opera con el valor de D-10 hábiles).
  // No cuenta feriados (solo fin de semana) — mismo criterio ya usado y validado esta sesión.
  if (src === 'cer-index') {
    try {
      let cur = new Date();
      let count = 0;
      while (count < 10) {
        cur = new Date(cur.getTime() - 24 * 3600 * 1000);
        if (cur.getUTCDay() !== 0 && cur.getUTCDay() !== 6) count++;
      }
      const hasta = cur;
      const desde = new Date(hasta.getTime() - 10 * 24 * 3600 * 1000); // margen extra por feriados
      const fmt = d => d.toISOString().slice(0, 10);
      const url = `${BCRA_CER_URL}?desde=${fmt(desde)}&hasta=${fmt(hasta)}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(9000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      const serie = data?.results?.[0]?.detalle || [];
      if (!serie.length) throw new Error('serie BCRA vacía');
      const ultimo = serie[0]; // la API devuelve orden descendente (más reciente primero)
      return res.status(200).json({ cer: ultimo.valor, fecha: ultimo.fecha, fuente: 'BCRA (id 30, T-10, directo)' });
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }

  // Serie CER diaria del BCRA (id 30) desde hace 40 días hasta lo último PUBLICADO, que llega por adelantado
  // hasta el 15 del mes siguiente (el CER de cada período 15→15 se define con el IPC de M-2). La usa el
  // breakeven de bonos.html para separar el CER ya conocido del que depende de IPC todavía no publicado.
  if (src === 'cer-serie') {
    try {
      const fmt = d => d.toISOString().slice(0, 10);
      const now = new Date();
      const desde = new Date(now.getTime() - 40 * 86400000), hasta = new Date(now.getTime() + 70 * 86400000);
      const r = await fetch(`${BCRA_CER_URL}?desde=${fmt(desde)}&hasta=${fmt(hasta)}&limit=1000`, { signal: AbortSignal.timeout(9000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      const serie = (data?.results?.[0]?.detalle || []).map(x => ({ fecha: x.fecha, valor: x.valor })).sort((a, b) => a.fecha < b.fecha ? -1 : 1);
      if (!serie.length) throw new Error('serie BCRA vacía');
      res.setHeader('Cache-Control', 's-maxage=3600');
      return res.status(200).json({ serie, ultimo: serie[serie.length - 1], fuente: 'BCRA (id 30)' });
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }

  // TAMAR bancos privados (BCRA id 136, TNA %), diaria desde abr-2026 — para acumular la pata TAMAR de los duales CER/TAMAR desde su emisión
  if (src === 'tamar-hist') {
    try {
      const fmt = d => d.toISOString().slice(0, 10);
      const r = await fetch(`https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/136?desde=2024-10-01&hasta=${fmt(new Date())}&limit=1000`, { signal: AbortSignal.timeout(9000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      const serie = (d?.results?.[0]?.detalle || []).map(x => ({ f: x.fecha, v: x.valor })).sort((a, b) => a.f.localeCompare(b.f));
      if (!serie.length) throw new Error('serie TAMAR vacía');
      res.setHeader('Cache-Control', 's-maxage=3600');
      return res.status(200).json({ serie, fuente: 'BCRA (id 136, TAMAR bancos privados TNA)' });
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }

  // Bandas cambiarias — BCRA directo (ids 1187 límite inferior / 1188 límite superior). El BCRA publica la serie
  // por adelantado (hasta fin del mes en curso), así el dashboard no depende de constantes hardcodeadas.
  if (src === 'banda') {
    try {
      const fmt = d => d.toISOString().slice(0, 10);
      const hoy = new Date();
      const desde = fmt(new Date(hoy.getTime() - 4 * 24 * 3600 * 1000));
      const hasta = fmt(new Date(hoy.getTime() + 150 * 24 * 3600 * 1000));
      const get = async id => {
        const r = await fetch(`https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/${id}?desde=${desde}&hasta=${hasta}&limit=400`, { signal: AbortSignal.timeout(9000) });
        if (!r.ok) throw new Error(`HTTP ${r.status} (id ${id})`);
        const d = await r.json();
        return Object.fromEntries((d?.results?.[0]?.detalle || []).map(x => [x.fecha, x.valor]));
      };
      const [lo, hi] = await Promise.all([get(1187), get(1188)]);
      const serie = Object.keys(hi).filter(f => f in lo).sort().map(f => ({ f, piso: lo[f], techo: hi[f] }));
      if (!serie.length) throw new Error('serie de bandas vacía');
      res.setHeader('Cache-Control', 's-maxage=3600');
      return res.status(200).json({ serie, fuente: 'BCRA (ids 1187/1188)' });
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }

  // Soberanos USD-MEP en la forma del viejo feed de Netlify (usado por confianza.html):
  // {data:[{symbol, price_usd, bid, ask, volume, pct_change}], source}. Fuente: data912, líneas "XXXD".
  if (src === 'soberanos-usd') {
    try {
      const SYMS = ['AL29','AL30','AL35','AL41','AE38','AO27','AO28','AO29','BPD7','GD29','GD30','GD35','GD38','GD41','GD46'];
      const r = await fetch(SOURCES.bonds, { signal: AbortSignal.timeout(9000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const by = Object.fromEntries((await r.json()).map(x => [x.symbol, x]));
      const data = SYMS.map(sym => {
        const x = by[sym + 'D'];
        return x && x.c ? { symbol: sym, price_usd: x.c, bid: x.px_bid, ask: x.px_ask, volume: x.v, pct_change: x.pct_change } : null;
      }).filter(Boolean);
      if (!data.length) throw new Error('sin datos');
      return res.status(200).json({ data, source: 'data912' });
    } catch (e) {
      return res.status(502).json({ error: e.message, data: [] });
    }
  }

  // Cauciones: BYMA (todos los plazos operados en la rueda, por moneda); si no responde o todavía no hay operaciones,
  // A3 Mercados (última operación de cada plazo en los últimos 10 días). Tasas en % TNA.
  if (src === 'cauciones') {
    const dia = (n) => new Date(Date.now() - 3 * 36e5 - n * 864e5).toISOString().slice(0, 10);   // hora argentina
    try {
      const r = await fetch(BYMA_ON_URL.replace('negociable-obligations', 'cauciones'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': 'https://open.bymadata.com.ar' },
        body: JSON.stringify({ excludeZeroPxAndQty: true, page: 0, pageSize: 300 }),
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const filas = (await r.json()).filter((x) => x.trade > 0 && x.volumeAmount > 0).map((x) => ({
        u: x.denominationCcy === 'ARS' ? '$' : 'US$', cable: x.denominationCcy === 'EXT', d: x.daysToMaturity,
        t: +(x.trade * 100).toFixed(3), p: +(x.vwap * 100).toFixed(3), v: x.volumeAmount, h: (x.tradeHour || '').slice(0, 5),
      })).sort((a, b) => a.d - b.d || a.cable - b.cable);
      if (filas.length) return res.status(200).json({ fuente: 'BYMA', hoy: dia(0), filas });
    } catch (e) { /* sigue con A3 */ }
    try {
      const q = encodeURIComponent(JSON.stringify({ fechaDesde: dia(10), fechaHasta: dia(0) }));
      const r = await fetch('https://api.marketdata.mae.com.ar/api/mercado/titulo/historicocauciones?oTitulo=' + q, { signal: AbortSignal.timeout(9000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const by = {};
      for (const g of await r.json()) for (const x of g.details || []) {
        const k = x.ticker + x.plazo, f = x.fecha.slice(0, 10);
        if (x.ultimaTasa > 0 && (!by[k] || f > by[k].f)) by[k] = { u: x.ticker === 'CAUSD' ? 'US$' : '$', d: +x.plazo, t: x.ultimaTasa, p: x.tasaPP, v: x.montoConcertado, f };
      }
      return res.status(200).json({ fuente: 'A3', hoy: dia(0), filas: Object.values(by).sort((a, b) => a.d - b.d) });
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }

  // BYMA ONs — POST especial
  if (src === 'byma-ons') {
    try {
      const r = await fetch(BYMA_ON_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': 'https://open.bymadata.com.ar' },
        body: JSON.stringify({ page: 0, pageSize: 100 }),
        signal: AbortSignal.timeout(9000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      return res.status(200).json(data);
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }

  const url = SOURCES[src];
  if (!url) return res.status(400).json({ error: `src inválido: ${src}` });
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(9000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    res.status(200).json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
}

// ── NOTICIAS (/api/proxy?src=noticias) — titulares con medio, hora y enlace; nunca el texto de la nota ──
const FEEDS = [
  ['El Cronista', 'a', 'https://www.cronista.com/files/rss/news.xml'],
  ['Infobae', 'a', 'https://www.infobae.com/arc/outboundfeeds/rss/category/economia/'],
  ['La Nación', 'a', 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/category/economia/?outputType=xml'],
  ['Perfil', 'a', 'https://www.perfil.com/feed/economia'],
  ['Bloomberg', 'm', 'https://feeds.bloomberg.com/markets/news.rss', true],
  ['Wall Street Journal', 'm', 'https://feeds.content.dowjones.io/public/rss/RSSMarketsMain', true],
  ['Financial Times', 'm', 'https://www.ft.com/markets?format=rss', true],
  ['MarketWatch', 'm', 'https://feeds.content.dowjones.io/public/rss/mw_topstories'],
  ['Reserva Federal', 'm', 'https://www.federalreserve.gov/feeds/press_monetary.xml'],
];
// Temas de mercado (sin tildes, en minúscula)
const SI_ES = /\b(dolar(es)?|riesgo pais|bonos?|bcra|banco central|reservas|tesoro|licitacion|deuda|fmi|inflacion|ipc|indec|rem|tasas?|encajes?|cepo|brecha|merval|adrs?|acciones|wall street|fed|reserva federal|recaudacion|superavit|deficit|fiscal|presupuesto|pbi|actividad economica|industria|produccion|construccion|exportacion(es)?|importacion(es)?|balanza|comercio exterior|mercosur|aranceles?|soja|trigo|maiz|cosecha|retenciones|petroleo|vaca muerta|gnl|litio|cobre|mineria|rigi|inversion(es)?|credito|mora|morosidad|bancos?|salarios|empleo|desempleo|caputo|bausili|ocde|china|brasil|lula|oro|bitcoin|mercados?|financiamiento|blanqueo|obligaciones negociables)\b/;
const SI_EN = /\b(fed|federal reserve|fomc|rates?|yields?|treasur(y|ies)|bonds?|stocks?|s&p|nasdaq|dow|wall street|futures|inflation|cpi|jobs|payrolls?|unemployment|gdp|econom(y|ic|ies)|recession|dollar|yen|yuan|euro|peso|real|currenc(y|ies)|oil|opec|crude|brent|gas|gold|silver|copper|wheat|soybeans?|corn|commodit(y|ies)|tariffs?|trade|ecb|boj|central banks?|china|brazil|argentina|emerging|bitcoin|crypto|nvidia|openai|anthropic|chips?|earnings|ipos?|equit(y|ies)|markets?|investors?|credit|debt)\b/;
// Consumo, trámites, opinión y notas de servicio
const NO_ES = /\b(anses|pami|aguinaldo|jubilad[oa]s?|jubilacion(es)?|pensiones|auh|asignacion|suaf|credencial|tramite|como (cobrar|tramitar|reclamar|pedir|calcular|hacer)|cuando (cobro|cobran|se cobra)|cuanto (cobra|cobran|cuesta|sale|sera)|quienes (pueden|cobran)|dolar hoy|dolar blue hoy|en vivo|minuto a minuto|horoscopo|receta|quiniela|loto|feriado|descuentos?|promocion(es)?|supermercados?|billetera|plazo fijo hoy|playeros|empleadas domesticas|encargados|departamentos?|alquiler(es)?|0 km|milanesa|rdeco)\b/;
const NO_EN = /\b(market talk|roundup|my (sister|brother|husband|wife|mother|father|son|daughter|parents|ex)|i'm|i am|i was|i have|should i|retire(d|ment|es)?|social security|medicare|newsletter|podcast|video|celebrit(y|ies)|nurse|highlights|brasilia em off|playbook|mortgages?|you|your|don't)\b/;
const VACIAS = new Set('para como desde hasta sobre entre este esta estos estas pero mas tras ante segun cual cuales donde porque todo todos tiene hace anos ano with from that this after before amid over into says will more than what your have their they about could ahead'.split(' '));

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const limpiar = (s) => (s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m))
  .replace(/\s+/g, ' ').trim();
const plano = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'");
const palabras = (s) => new Set(plano(s).split(/[^a-z0-9&]+/).filter((w) => w.length > 3 && !VACIAS.has(w)));

async function leerFeed([medio, zona, url, pago]) {
  const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
  if (!r.ok) throw new Error(`${medio} HTTP ${r.status}`);
  const x = await r.text(), host = new URL(url).hostname.split('.').slice(-2).join('.');
  const out = [];
  for (const [, it] of x.matchAll(/<item[\s>]([\s\S]*?)<\/item>/g)) {
    const campo = (t) => limpiar((it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]);
    const titulo = campo('title'), link = campo('link'), ts = Date.parse(campo('pubDate') || campo('dc:date'));
    if (!titulo || !/^https:\/\//.test(link) || !ts) continue;
    const t = plano(titulo), es = zona === 'a';
    if (medio !== 'Reserva Federal' && (!(es ? SI_ES : SI_EN).test(t) || (es ? NO_ES : NO_EN).test(t) || /\/videos?\//.test(link))) continue;
    // Notas de medios argentinos sobre el exterior van a "Mundo"
    const afuera = es && /\b(ocde|wall street|reserva federal|fed|china|estados unidos|eeuu|ee\.uu|europa|bolivia|chile|economia mundial|global)\b/.test(t) && !/\b(argentin[ao]s?|milei|caputo|bcra|merval|riesgo pais|gobierno)\b/.test(t);
    out.push({ medio, zona: afuera ? 'm' : zona, pago: !!pago, titulo, url: link, ts });
  }
  return out;
}

async function noticias() {
  const rs = await Promise.allSettled(FEEDS.map(leerFeed));
  const faltan = FEEDS.filter((_, i) => rs[i].status !== 'fulfilled').map((f) => f[0]);
  const ahora = Date.now();
  let todas = rs.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).filter((n) => n.ts <= ahora + 6e5);
  const corte = (h) => todas.filter((n) => n.ts > ahora - h * 36e5);
  todas = (corte(20).length >= 12 ? corte(20) : corte(72)).sort((a, b) => b.ts - a.ts);
  // Junta la misma noticia contada por varios medios
  const out = [], porMedio = {};
  for (const n of todas) {
    const p = palabras(n.titulo);
    const igual = out.find((o) => { let c = 0; for (const w of p) if (o._p.has(w)) c++; return c >= 3 && c / Math.min(p.size, o._p.size) >= 0.5; });
    if (igual) {
      if (igual.medio !== n.medio && !igual.otros.some((o) => o.medio === n.medio)) igual.otros.push({ medio: n.medio, url: n.url });
      continue;
    }
    if ((porMedio[n.medio] = (porMedio[n.medio] || 0) + 1) > 8) continue;
    out.push({ ...n, otros: [], _p: p });
  }
  return { ok: out.length > 0, generado: new Date(ahora).toISOString(), faltan, data: out.slice(0, 50).map(({ _p, ...n }) => n) };
}
