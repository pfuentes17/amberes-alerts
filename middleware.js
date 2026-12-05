// Contraseña para Cartera y los datos internos (04/12/2026).
// La clave vive en Vercel (variable CARTERA_CLAVE), nunca en el código.
// Si la variable no está cargada, los datos quedan cerrados.

export const config = {
  runtime: 'edge', // liviano: con 'nodejs' cuenta como función y el plan gratis permite 12
  // Corre sólo si la dirección nombra algo interno o trae caracteres codificados (%)
  matcher: ['/(.*(?:cartera|riesgo|gestion|amberes_data|scripts|\\.claude|%).*)'],
};

const INTERNO = [
  /^\/cartera(\.html)?$/,
  /^\/api\/riesgo(\.js)?$/,
  /^\/data\/(gestion|cartera|cartera_history|riesgo|riesgo_history)\.json$/,
  /^\/data\/amberes_data\.xlsx$/,
  /^\/scripts(\/|$)/,
  /^\/\.claude(\/|$)/,
];

const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
async function iguales(a, b) {
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  let dif = 0;
  for (let i = 0; i < x.length; i++) dif |= x[i] ^ y[i];
  return dif === 0;
}

export function esInterno(url) {
  const u = new URL(url);
  let p = u.pathname;
  try { for (let i = 0; i < 3 && p.includes('%'); i++) p = decodeURIComponent(p); } catch { return true; }
  p = new URL(p.replace(/[\\/]+/g, '/'), 'http://x').pathname.toLowerCase();
  if (p.length > 1) p = p.replace(/\/+$/, '');
  // El índice Miedo y Codicia usa la misma función y es público
  if (p === '/api/riesgo' && /^\?indice=fng(&[a-z_]{1,3}=\d+)?$/.test(u.search) && !/[?&](cartera|history)=/.test(u.search)) return false;
  return INTERNO.some((r) => r.test(p));
}

export default async function middleware(request) {
  if (!esInterno(request.url)) return;
  const clave = process.env.CARTERA_CLAVE;
  const [tipo, cred] = (request.headers.get('authorization') || '').split(' ');
  if (clave && tipo === 'Basic' && cred) {
    let txt = '';
    try { txt = new TextDecoder().decode(Uint8Array.from(atob(cred), (c) => c.charCodeAt(0))); } catch { /* credencial mal formada: no entra */ }
    const pass = txt.slice(txt.indexOf(':') + 1); // el usuario puede ser cualquiera
    if (await iguales(pass, clave)) return;
  }
  return new Response('Esta sección necesita contraseña.', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Cartera Amberes", charset="UTF-8"',
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
