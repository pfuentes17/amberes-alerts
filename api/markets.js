// /api/markets.js — precios de la portada. Ningún precio se carga a mano: si una fuente falla, el dato va vacío ("—").
// Fuentes (todas automáticas):
//   Mayorista: DolarAPI · Riesgo país: ArgentinaDatos · Compras del BCRA: API del BCRA (con unos días de atraso) · ARGT: Finnhub
//   SPY: Finnhub, en vivo
//   VIX: FRED (cierre) · Tasas 2 y 10 años: Tesoro de EE.UU. (cierre; respaldo FRED)
//   WTI y oro: OilPriceAPI (en vivo; respaldo FRED y gold-api) · Cobre: gold-api (en vivo)
//   Monedas: Frankfurter (referencia BCE) · Índice dólar: calculado con la fórmula de ICE · Fear & Greed: CNN
const KEY = process.env.FINNHUB_KEY;
const FRED_KEY = process.env.FRED_API_KEY;

const r2 = (x, n = 2) => (x == null || !isFinite(x) ? null : parseFloat(x.toFixed(n)));
const pct = (a, b) => (a && b ? r2((a / b - 1) * 100) : null);
const dm = (iso) => { const [, m, d] = iso.slice(0, 10).split('-'); return `${+d}/${+m}`; };

async function get(url, type = 'json') {
  const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}`);
  return type === 'json' ? r.json() : r.text();
}

async function finnhub(symbol) {
  const d = await get(`https://finnhub.io/api/v1/quote?symbol=${symbol}&token=${KEY}`);
  if (!d.c || d.dp == null) throw new Error(`Finnhub ${symbol}: sin dato`);
  return { price: d.c, chgPct: r2(d.dp), asof: d.t ? dm(new Date(d.t * 1000 - 3 * 3600e3).toISOString()) : '' };
}

// Últimos dos cierres de una serie de FRED
async function fred(series) {
  const d = await get(`https://api.stlouisfed.org/fred/series/observations?series_id=${series}&api_key=${FRED_KEY}&limit=10&sort_order=desc&file_type=json`);
  const o = (d.observations || []).filter((x) => x.value !== '.');
  if (!o.length) throw new Error(`FRED ${series}: sin dato`);
  const price = parseFloat(o[0].value), prev = o[1] ? parseFloat(o[1].value) : null;
  return { price, prev, chgPct: pct(price, prev), asof: dm(o[0].date) };
}

async function tesoro() {
  const y = new Date().getUTCFullYear();
  const t = await get(`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`, 'text');
  const [h, a, b] = t.trim().split('\n').map((l) => l.replace(/"/g, '').split(','));
  const col = (n) => { const i = h.indexOf(n); if (i < 0 || !a || !(parseFloat(a[i]) > 0)) throw new Error('Tesoro: sin dato'); return i; };
  const [m, d] = a[0].split('/');
  const one = (n) => { const i = col(n), price = parseFloat(a[i]), prev = b ? parseFloat(b[i]) : null; return { price, prev, asof: `${+d}/${+m}` }; };
  return { ust10y: one('10 Yr'), ust2y: one('2 Yr') };
}

async function tasas() {
  let t;
  try { t = await tesoro(); } catch (e) { const [a, b] = await Promise.all([fred('DGS10'), fred('DGS2')]); t = { ust10y: a, ust2y: b }; }
  for (const k of ['ust10y', 'ust2y']) {
    const x = t[k];
    t[k] = { price: x.price, chgBp: x.prev ? Math.round((x.price - x.prev) * 100) : null, asof: x.asof };
  }
  return t;
}

// Petróleo y oro con su variación de 24 h. El cobre va sin variación: no hay fuente del mismo momento.
const spot = (d, code) => {
  const p = d.data.prices.find((x) => x.code === code);
  if (!p || p.stale || !(p.price > 0)) throw new Error(`${code}: sin dato`);
  return { price: p.price, chgPct: r2(p.change_24h), asof: 'ahora' };
};
const metal = async (sym) => {
  const d = await get(`https://api.gold-api.com/price/${sym}`);
  if (!(d.price > 0)) throw new Error(`${sym}: sin dato`);
  return { price: r2(d.price, 3), chgPct: null, asof: 'ahora' };
};
const wti = async (op) => { try { return spot(await op, 'WTI_USD'); } catch (e) { const { prev, ...f } = await fred('DCOILWTICO'); return f; } };
const oro = async (op) => { try { return spot(await op, 'GOLD_USD'); } catch (e) { return metal('XAU'); } };

async function monedas() {
  const desde = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10);
  const { rates } = await get(`https://api.frankfurter.dev/v1/${desde}..?base=USD&symbols=EUR,JPY,GBP,CAD,SEK,CHF,CNY`);
  const f = Object.keys(rates).sort().slice(-2), b = rates[f[f.length - 1]], a = f.length > 1 ? rates[f[0]] : null, asof = dm(f[f.length - 1]);
  const dxy = (r) => 50.14348112 * r.EUR ** 0.576 * r.JPY ** 0.136 * r.GBP ** 0.119 * r.CAD ** 0.091 * r.SEK ** 0.042 * r.CHF ** 0.036;
  const x = (fn, n) => ({ price: r2(fn(b), n), chgPct: a ? pct(fn(b), fn(a)) : null, asof });
  return { eurusd: x((r) => 1 / r.EUR, 4), usdjpy: x((r) => r.JPY, 2), cnhusd: x((r) => r.CNY, 4), dxy: x(dxy, 1) };
}

// ── Argentina ──
async function mayorista() {
  const d = await get('https://dolarapi.com/v1/dolares/mayorista');
  if (!(d.venta > 0)) throw new Error('mayorista: sin dato');
  const f = d.fechaActualizacion.slice(0, 10);
  let prev = null;
  try {
    const h = await get('https://api.argentinadatos.com/v1/cotizaciones/dolares/mayorista');
    prev = h.filter((x) => x.fecha < f).pop()?.venta ?? null;
  } catch (e) { /* sin variación */ }
  return { price: d.venta, chgPct: pct(d.venta, prev), asof: dm(f) };
}
async function riesgoPais() {
  const [a, b] = (await get('https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais')).slice(-2);
  if (!(b?.valor > 0)) throw new Error('riesgo país: sin dato');
  return { price: b.valor, chgBp: b.valor - a.valor, asof: dm(b.fecha) };
}
async function comprasBcra() {
  const d = await get('https://api.bcra.gob.ar/estadisticas/v4.0/Monetarias/78?limit=1');
  const x = d.results[0].detalle[0];
  return { price: x.valor, asof: dm(x.fecha) };
}

async function fetchFearGreed() {
  const r = await fetch('https://production.dataviz.cnn.io/index/fearandgreed/graphdata', {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Referer': 'https://edition.cnn.com/markets/fear-and-greed',
      'Origin': 'https://edition.cnn.com',
    },
    signal: AbortSignal.timeout(5000)
  });
  if (!r.ok) throw new Error(`F&G HTTP ${r.status}`);
  const fg = (await r.json()).fear_and_greed;
  if (!fg) throw new Error('No F&G data');
  return {
    score:      parseFloat(fg.score.toFixed(1)),
    rating:     fg.rating,
    prev_close: parseFloat((fg.previous_close || fg.score).toFixed(1)),
    prev_week:  parseFloat((fg.previous_1_week || fg.score).toFixed(1)),
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=600');
  const op = get('https://api.oilpriceapi.com/v1/demo/prices');
  const tareas = {
    spy: finnhub('SPY'), vix: fred('VIXCLS'), wti: wti(op), gold: oro(op), copper: metal('HG'),
    mayorista: mayorista(), riesgopais: riesgoPais(), argt: finnhub('ARGT'), comprasbcra: comprasBcra(),
    feargreed: fetchFearGreed(), _tasas: tasas(), _fx: monedas(),
  };
  const k = Object.keys(tareas), rs = await Promise.allSettled(Object.values(tareas));
  const data = {}, errores = [];
  rs.forEach((r, i) => {
    if (r.status !== 'fulfilled') { errores.push(k[i].replace('_', '')); return; }
    if (k[i][0] === '_') Object.assign(data, r.value); else data[k[i]] = r.value;
  });
  if (data.ust10y && data.ust2y) data.spread2y10y = Math.round((data.ust10y.price - data.ust2y.price) * 100);
  res.status(200).json({ ok: true, data: { ...data, _faltan: errores } });
}
