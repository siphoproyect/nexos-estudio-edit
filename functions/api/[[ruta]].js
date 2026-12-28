// Llavero de Nexos: cuentas, equipos autorizados y entrega de la llave que abre la app.
// Aquí nunca llegan las contraseñas guardadas ni la contraseña maestra: solo una prueba derivada de ella.
// Cobro automático: Flow avisa que hubo un pago, el servidor le pregunta a Flow si es cierto y la cuenta queda autorizada en el momento.
const TE = new TextEncoder();
const DIA = 86400000;
const CAMBIO_CADA = 30 * DIA;
const ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const json = (o, s = 200) => new Response(JSON.stringify(o), {
  status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});
class Falla extends Error {
  constructor(tipo, mensaje, estado = 400, extra) { super(mensaje); this.tipo = tipo; this.estado = estado; this.extra = extra || {}; }
}
const azar = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
const sha = async (t) => b64(await crypto.subtle.digest('SHA-256', TE.encode(t)));
const id = () => b64(azar(12)).replace(/[+/=]/g, 'x');
function igual(a, b) {
  a = String(a || ''); b = String(b || ''); let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  return d === 0;
}
function codigoNuevo() {
  let s = '';
  while (s.length < 12) { const n = azar(1)[0]; if (n < 248) s += ABC[n % 31]; }
  return s;
}
const verCodigo = (c) => c ? c.replace(/(.{4})(.{4})(.{4})/, '$1-$2-$3') : null;
const limpiaCodigo = (c) => String(c || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const limpiaCorreo = (c) => String(c || '').trim().toLowerCase();
const corta = (t, n) => { t = String(t || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n); return t || null; };
function exigeCorreo(c) {
  const v = limpiaCorreo(c);
  if (v.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) throw new Falla('correo', 'Revisa el correo: no está bien escrito.');
  return v;
}
function exigePrueba(p) {
  if (typeof p !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(p)) throw new Falla('datos', 'Faltan datos para entrar.');
  return p;
}

/* ---------- freno contra quien prueba claves al azar ---------- */
async function freno(DB, correo, ip) {
  const desde = Date.now() - 15 * 60000;
  const r = await DB.prepare('SELECT quien, COUNT(*) AS n FROM intentos WHERE quien IN (?1, ?2) AND cuando > ?3 GROUP BY quien')
    .bind('c:' + correo, 'ip:' + ip, desde).all();
  for (const f of r.results) {
    if (f.n >= (f.quien[0] === 'c' ? 8 : 40)) throw new Falla('espera', 'Fueron muchos intentos seguidos. Espera 15 minutos y prueba de nuevo.', 429);
  }
}
async function anota(DB, correo, ip) {
  const t = Date.now();
  await DB.batch([
    DB.prepare('INSERT INTO intentos (quien, cuando) VALUES (?1, ?2)').bind('c:' + correo, t),
    DB.prepare('INSERT INTO intentos (quien, cuando) VALUES (?1, ?2)').bind('ip:' + ip, t),
    DB.prepare('DELETE FROM intentos WHERE cuando < ?1').bind(t - DIA)
  ]);
}
async function pimienta(DB) {
  let r = await DB.prepare("SELECT v FROM config WHERE k = 'pimienta'").first();
  if (!r) {
    await DB.prepare("INSERT OR IGNORE INTO config (k, v) VALUES ('pimienta', ?1)").bind(b64(azar(32))).run();
    r = await DB.prepare("SELECT v FROM config WHERE k = 'pimienta'").first();
  }
  return r.v;
}
const resumen = async (DB, sal, prueba) => sha((await pimienta(DB)) + '|' + sal + '|' + prueba);

/* ---------- sobre: solo lo abre la llave privada de ese equipo ---------- */
async function versiones(DB) {
  const r = await DB.prepare('SELECT nombre, version, llave FROM versiones ORDER BY creado ASC').all();
  const o = {}; for (const f of r.results) o[f.nombre] = { v: f.version, k: f.llave };
  if (!o.app) throw new Falla('servidor', 'La app no está publicada todavía.', 503);
  return o;
}
async function sobre(vs, pubJwk, ficha) {
  const llaves = { app: vs.app };
  const curva = { name: 'ECDH', namedCurve: 'P-256' };
  const mia = await crypto.subtle.generateKey(curva, true, ['deriveBits']);
  const suya = await crypto.subtle.importKey('jwk', JSON.parse(pubJwk), curva, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: suya }, mia.privateKey, 256);
  const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const k = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: TE.encode('sobre-llavero') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = azar(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, TE.encode(JSON.stringify({ ficha, llaves })));
  const e = await crypto.subtle.exportKey('jwk', mia.publicKey);
  return { epk: { kty: 'EC', crv: 'P-256', x: e.x, y: e.y }, iv: b64(iv), ct: b64(ct), v: vs.app.v };
}

/* ---------- equipos ---------- */
async function leePub(p) {
  if (!p || p.kty !== 'EC' || p.crv !== 'P-256' || typeof p.x !== 'string' || typeof p.y !== 'string') throw new Falla('datos', 'Este navegador no pudo crear su llave.');
  const limpio = { kty: 'EC', crv: 'P-256', x: p.x, y: p.y };
  try { await crypto.subtle.importKey('jwk', limpio, { name: 'ECDH', namedCurve: 'P-256' }, false, []); }
  catch (e) { throw new Falla('datos', 'Este navegador no pudo crear su llave.'); }
  return JSON.stringify(limpio);
}
const activosDe = async (DB, cuenta) => (await DB.prepare(
  'SELECT id, nombre, pub, creado, visto FROM equipos WHERE cuenta = ?1 AND quitado IS NULL ORDER BY visto DESC').bind(cuenta).all()).results;

// Revisa el cupo ANTES de gastar el código o dar la entrada. Devuelve qué hacer con este equipo.
async function cupo(DB, c, equipo, reemplaza) {
  const pub = await leePub(equipo && equipo.pub);
  const nombre = corta(equipo.nombre, 60) || 'Equipo';
  const act = await activosDe(DB, c.id);
  const mismo = act.find((e) => e.pub === pub);
  if (mismo) return { pub, nombre, mismo: mismo.id };
  if (act.length < c.max_equipos) return { pub, nombre };
  const lista = act.map((e) => ({ id: e.id, nombre: e.nombre, visto: e.visto }));
  const u = await DB.prepare("SELECT MAX(quitado) AS q FROM equipos WHERE cuenta = ?1 AND quitado_por = 'cliente'").bind(c.id).first();
  const puede = !(u && u.q && Date.now() - u.q < CAMBIO_CADA);
  if (reemplaza && puede && act.some((e) => e.id === reemplaza)) return { pub, nombre, fuera: reemplaza };
  await DB.prepare('UPDATE cuentas SET rebotes = rebotes + 1, ultimo_rebote = ?2 WHERE id = ?1').bind(c.id, Date.now()).run();
  throw new Falla('equipos', puede
    ? 'Tu cuenta ya está en ' + c.max_equipos + ' equipos, que es el máximo.'
    : 'Tu cuenta ya está en ' + c.max_equipos + ' equipos y ya cambiaste uno este mes. Escríbenos a contacto@nexosestudio.cl y te ayudamos.', 409, { equipos: lista, puede });
}
async function inscribe(DB, c, q) {
  const ficha = b64(azar(32)), h = await sha(ficha), t = Date.now();
  let eq = q.mismo;
  const pasos = [];
  if (q.fuera) pasos.push(DB.prepare("UPDATE equipos SET quitado = ?2, quitado_por = 'cliente' WHERE id = ?1").bind(q.fuera, t));
  if (eq) pasos.push(DB.prepare('UPDATE equipos SET ficha_hash = ?2, visto = ?3, nombre = ?4 WHERE id = ?1').bind(eq, h, t, q.nombre));
  else {
    eq = id();
    pasos.push(DB.prepare('INSERT INTO equipos (id, cuenta, nombre, pub, ficha_hash, creado, visto) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)').bind(eq, c.id, q.nombre, q.pub, h, t));
  }
  await DB.batch(pasos);
  const s = await sobre(await versiones(DB), q.pub, ficha);
  return { ok: true, equipo: eq, sobre: s, cuenta: { correo: c.correo, nombre: c.nombre, estado: 'activa' } };
}
async function quien(DB, b) {
  if (typeof b.equipo !== 'string' || typeof b.ficha !== 'string') throw new Falla('sesion', 'Entra de nuevo.', 401);
  const r = await DB.prepare(`SELECT e.id AS equipo, e.pub, e.ficha_hash, e.quitado, e.visto,
      c.id, c.correo, c.nombre, c.rol, c.estado, c.max_equipos FROM equipos e JOIN cuentas c ON c.id = e.cuenta WHERE e.id = ?1`).bind(b.equipo).first();
  if (!r || !igual(r.ficha_hash, await sha(b.ficha))) throw new Falla('sesion', 'Entra de nuevo.', 401);
  if (r.quitado) throw new Falla('quitado', 'Este equipo ya no está en tu cuenta. Entra de nuevo.', 401);
  return r;
}


/* ---------- cobro automático con Flow ---------- */
const lee = async (DB, k) => { const r = await DB.prepare('SELECT v FROM config WHERE k = ?1').bind(k).first(); return r ? JSON.parse(r.v) : null; };
const pon = (DB, k, v) => DB.prepare('INSERT INTO config (k, v) VALUES (?1, ?2) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, JSON.stringify(v)).run();

// Cada pedido va firmado: HMAC-SHA256 de los parámetros en orden alfabético (nombre y valor pegados) con la Secret Key.
// Los errores van con 503 y no 502: Cloudflare cambia los 502 por una página suya y el cliente no vería el mensaje.
async function flow(env, f, metodo, ruta, datos, tope = 12000) {
  const p = { apiKey: f.llave, ...datos }, orden = Object.keys(p).sort();
  const k = await crypto.subtle.importKey('raw', TE.encode(f.secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const firma = [...new Uint8Array(await crypto.subtle.sign('HMAC', k, TE.encode(orden.map((x) => x + p[x]).join(''))))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const q = new URLSearchParams(orden.map((x) => [x, String(p[x])])); q.append('s', firma);
  let r;
  try { r = await fetch((env.FLOW_API || 'https://www.flow.cl/api') + ruta + (metodo === 'GET' ? '?' + q : ''), { method: metodo, body: metodo === 'GET' ? undefined : q, signal: AbortSignal.timeout(tope) }); }
  catch (e) { throw new Falla('flow', 'Flow no responde. Prueba de nuevo en un momento.', 503); }
  const o = await r.json().catch(() => null);
  if (r.ok && o) return o;
  if (r.status >= 500 && !o) throw new Falla('flow', 'Flow no responde. Prueba de nuevo en un momento.', 503, { codigo: r.status });
  const m = o && o.message ? String(o.message).slice(0, 180) : '';
  if (/e-?mail/i.test(m) && /valid/i.test(m)) throw new Falla('correo', 'No reconocemos ese correo. Revisa que esté bien escrito.', 400);   // Flow comprueba que el correo exista
  throw new Falla('flow', /signature|firma|parameter s\b|\bs param/i.test(m) ? 'La Secret Key no corresponde a esa API Key. Cópiala completa y pégala de nuevo.' : r.status === 401 || /credential|api ?key/i.test(m) ? 'Flow no reconoce esas llaves. Cópialas completas y pégalas de nuevo.'
    : 'Flow no aceptó la operación' + (m ? ' (' + m + ')' : '') + '.', 503, { codigo: r.status });
}
// Flow da la hora de Chile sin decir la zona.
function horaChile(s) {
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)/.exec(String(s || '')); if (!m) return null;
  for (const z of ['-03:00', '-04:00']) { const t = Date.parse(m[1] + 'T' + m[2] + z); if (new Date(t).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour12: false }) === m[2]) return t; }
  return Date.parse(m[1] + 'T' + m[2] + '-03:00');
}
// Lo que queda de una venta: lo que deposita Flow menos el 19% de IVA que va incluido en el precio.
function queda(p) {
  const d = p.paymentData || {}, total = Number(p.amount), dep = Number(d.balance) > 0 ? Number(d.balance) : total - Number(d.fee || 0) - Number(d.taxes || 0);
  return Math.round(dep - (total - total / 1.19));
}

// Le pregunta a Flow cómo está ese pago y, si está pagado, da el acceso. Nunca se cree solo en el aviso.
async function revisa(DB, env, c, luego, tope) {
  const f = await lee(DB, 'flow'); if (!f) return 'esperando';
  const p = await flow(env, f, 'GET', '/payment/getStatus', { token: c.checkout }, tope), st = Number(p.status);
  if (String(p.commerceOrder) !== c.id) return 'esperando';
  if (st === 3 || st === 4) return 'rechazada';
  if (st !== 2) return 'esperando';
  if (!(Number(p.amount) >= Number(c.monto)) || String(p.currency || 'CLP').toUpperCase() !== 'CLP') { console.error('monto distinto', c.id, p.amount, p.currency); return 'esperando'; }
  await acredita(DB, c, p, luego); return 'pagada';
}
// Da el acceso. Se puede llamar las veces que sea por el mismo pago: solo la primera cuenta.
async function acredita(DB, c, p, luego) {
  const t = Date.now(), n = { id: id(), codigo: codigoNuevo() };
  await DB.prepare("INSERT OR IGNORE INTO cuentas (id, correo, codigo, origen, creado) VALUES (?1, ?2, ?3, 'flow', ?4)").bind(n.id, c.correo, n.codigo, t).run();
  const cta = await DB.prepare('SELECT * FROM cuentas WHERE correo = ?1').bind(c.correo).first();
  if (!cta.clave_hash && !cta.codigo) await DB.prepare('UPDATE cuentas SET codigo = ?2 WHERE id = ?1 AND codigo IS NULL AND clave_hash IS NULL').bind(cta.id, n.codigo).run();
  const r = await DB.prepare(`UPDATE compras SET estado = ?2, cuenta = ?3, pago = ?4, monto = ?5, neto = ?6, cobrado = ?7, listo = ?8 WHERE id = ?1 AND estado = 'esperando'`)
    .bind(c.id, cta.id !== n.id && cta.estado === 'activa' ? 'repetida' : 'pagada', cta.id, String(p.flowOrder), String(p.amount), queda(p), horaChile(p.paymentData && p.paymentData.date) || t, Date.now()).run();
  if (r.meta.changes) luego(avisa(DB, c.id));
}
// Correo al cliente y aviso al dueño, por n8n. Si n8n está apagado, el acceso ya quedó dado igual; esto se reintenta después.
async function avisa(DB, idCompra) {
  const a = await lee(DB, 'aviso'); if (!a) return;
  const c = await DB.prepare('SELECT c.*, u.codigo, u.estado AS cuenta_estado, u.clave_hash IS NOT NULL AS tiene_clave FROM compras c LEFT JOIN cuentas u ON u.id = c.cuenta WHERE c.id = ?1').bind(idCompra).first();
  if (!c) return;
  try {
    const r = await fetch(a.url, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'content-type': 'application/json', 'x-llavero': a.token },
      body: JSON.stringify({ tipo: c.estado, correo: c.correo, codigo: c.tiene_clave ? null : verCodigo(c.codigo), enPausa: c.cuenta_estado === 'pausada', monto: c.monto, neto: c.neto, pago: c.pago, segundos: c.listo && c.cobrado ? Math.max(0, Math.round((c.listo - c.cobrado) / 1000)) : null, sitio: a.sitio }) });
    const o = await r.json().catch(() => ({}));   // n8n contesta 200 aunque no corra el flujo: solo vale si dice que salió
    if (r.ok && o.enviado === true) await DB.prepare('UPDATE compras SET avisado = ?2 WHERE id = ?1').bind(c.id, Date.now()).run();
  } catch (e) { console.error('aviso', e && e.message); }
}
async function reintentaAvisos(DB) {
  const t = Date.now();
  const r = await DB.prepare("SELECT id FROM compras WHERE avisado IS NULL AND estado != 'esperando' AND listo BETWEEN ?1 AND ?2 ORDER BY listo LIMIT 5").bind(t - 3 * DIA, t - 60000).all();
  for (const x of r.results) await avisa(DB, x.id);
}
// Flow avisa con un token y sin firma: solo se atiende si es de una compra nuestra, y la respuesta buena la da Flow.
async function cobroFlow(DB, env, texto, luego) {
  const token = String(new URLSearchParams(texto).get('token') || '');
  const c = token && token.length < 200 ? await DB.prepare('SELECT * FROM compras WHERE checkout = ?1').bind(token).first() : null;
  if (c && c.estado === 'esperando') await revisa(DB, env, c, luego, 9000);
  luego(reintentaAvisos(DB));
  return { ok: true };
}

/* ---------- lo que puede hacer el cliente ---------- */
const publico = {
  async tienda(DB) {
    const [f, p] = await Promise.all([lee(DB, 'flow'), lee(DB, 'precio')]);
    return { ok: true, abierta: !!(f && p), precio: f && p ? p : null };
  },
  async comprar(DB, b, ip, x) {
    const correo = exigeCorreo(b.correo), [f, p] = await Promise.all([lee(DB, 'flow'), lee(DB, 'precio')]);
    if (!f || !p) throw new Falla('cerrada', 'La venta no está abierta en este momento.', 503);
    const t = Date.now(), v = await DB.prepare('SELECT COUNT(*) AS n FROM intentos WHERE quien = ?1 AND cuando > ?2').bind('b:' + ip, t - 15 * 60000).first();
    if (v.n >= 30) throw new Falla('espera', 'Fueron muchos intentos seguidos. Espera 15 minutos y prueba de nuevo.', 429);
    await DB.batch([DB.prepare('INSERT INTO intentos (quien, cuando) VALUES (?1, ?2)').bind('b:' + ip, t),
      DB.prepare('DELETE FROM intentos WHERE cuando < ?1').bind(t - DIA),
      DB.prepare("DELETE FROM compras WHERE estado = 'esperando' AND creado < ?1").bind(t - 30 * DIA)]);
    const u = await DB.prepare('SELECT estado FROM cuentas WHERE correo = ?1').bind(correo).first();
    if (u && u.estado === 'pausada') throw new Falla('pausada', 'Tu acceso está en pausa. Escríbenos a contacto@nexosestudio.cl y lo vemos.', 403);
    if (u) throw new Falla('ya', 'Ese correo ya tiene acceso. Entra con tu contraseña o usa el código que te mandamos.', 409);
    const c = { id: id(), ficha: b64(azar(24)).replace(/[+/=]/g, 'x') };
    const orden = { commerceOrder: c.id, subject: 'Llavero de Nexos', currency: 'CLP', amount: p.monto, email: correo, timeout: 86400,
      urlConfirmation: x.origen + '/api/cobro/flow', urlReturn: x.origen + '/api/vuelta?c=' + c.id + '.' + c.ficha };
    let o;
    try {
      try { o = await flow(x.env, f, 'POST', '/payment/create', { ...orden, paymentMethod: 1 }); }            // directo a Webpay
      catch (e) { if (e.tipo === 'correo' || !e.extra || !(e.extra.codigo < 500)) throw e; o = await flow(x.env, f, 'POST', '/payment/create', { ...orden, paymentMethod: 9 }); }   // si no lo tiene activo, que elija
      if (!o.url || !o.token) throw new Error('sin dirección de pago');
    } catch (e) { console.error('comprar', e.message); if (e.tipo === 'correo') throw e; throw new Falla('flow', 'No se pudo abrir el pago. Prueba de nuevo en un momento.', 503); }
    const url = o.url + '?token=' + encodeURIComponent(o.token);
    await DB.prepare("INSERT INTO compras (id, ficha_hash, correo, checkout, url, monto, moneda, creado) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'clp', ?7)").bind(c.id, await sha(c.ficha), correo, o.token, url, String(p.monto), t).run();
    return { ok: true, compra: c.id, ficha: c.ficha, url };
  },
  async compra(DB, b, ip, x) {
    const busca = () => DB.prepare('SELECT * FROM compras WHERE id = ?1').bind(String(b.id || '')).first();
    let c = await busca(), como = null;
    if (!c || !c.ficha_hash || !igual(c.ficha_hash, await sha(String(b.ficha || '')))) throw new Falla('compra', 'No encontramos esa compra.', 404);
    const t = Date.now();
    // no se espera solo el aviso: también se le pregunta a Flow si ya entró el pago
    if (c.estado === 'esperando' && t - (c.revisado || 0) > 3000 && (await DB.prepare('UPDATE compras SET revisado = ?2 WHERE id = ?1 AND COALESCE(revisado, 0) = ?3').bind(c.id, t, c.revisado || 0).run()).meta.changes) {
      try { como = await revisa(DB, x.env, c, x.luego); if (como === 'pagada') c = await busca(); } catch (e) { console.error('compra', e.message); }
    }
    if (c.estado === 'pagada' || c.estado === 'repetida') {
      const u = await DB.prepare('SELECT correo, codigo, estado, clave_hash IS NOT NULL AS tiene FROM cuentas WHERE id = ?1').bind(c.cuenta).first();
      if (!u || u.estado === 'pausada') throw new Falla('pausada', 'Tu pago llegó, pero tu acceso está en pausa. Escríbenos a contacto@nexosestudio.cl y lo vemos.', 403);
      return { ok: true, estado: 'lista', correo: u.correo, creada: !!u.tiene, codigo: u.tiene ? null : verCodigo(u.codigo) };
    }
    return { ok: true, estado: como === 'rechazada' ? 'rechazada' : 'esperando', correo: c.correo, url: c.url };
  },
  // Con un código bueno en la mano se muestra a qué correo pertenece, para no tener que escribirlo.
  async codigo(DB, b, ip) {
    const k = limpiaCodigo(b.codigo); if (k.length !== 12) throw new Falla('codigo', 'El código tiene 12 letras y números. Revísalo.');
    await freno(DB, '-', ip);
    const c = await DB.prepare("SELECT correo FROM cuentas WHERE codigo = ?1 AND estado != 'pausada'").bind(k).first();
    if (!c) { await DB.prepare('INSERT INTO intentos (quien, cuando) VALUES (?1, ?2)').bind('ip:' + ip, Date.now()).run(); throw new Falla('codigo', 'Ese código ya se usó o no existe. Si ya creaste tu cuenta, entra con tu correo y tu contraseña.', 403); }
    return { ok: true, correo: c.correo };
  },

  async crear(DB, b, ip) {
    const correo = exigeCorreo(b.correo), prueba = exigePrueba(b.prueba), codigo = limpiaCodigo(b.codigo);
    if (codigo.length !== 12) throw new Falla('codigo', 'El código tiene 12 letras y números. Revísalo.');
    await freno(DB, correo, ip);
    const c = await DB.prepare('SELECT * FROM cuentas WHERE correo = ?1').bind(correo).first();
    if (!c || !c.codigo || !igual(c.codigo, codigo)) {
      await anota(DB, correo, ip);
      throw new Falla('codigo', 'Ese correo y ese código no calzan. Usa el mismo correo con el que compraste.', 403);
    }
    if (c.estado === 'pausada') throw new Falla('pausada', 'Tu acceso está en pausa. Escríbenos a contacto@nexosestudio.cl y lo vemos.', 403);
    const q = await cupo(DB, c, b.equipo, b.reemplaza);
    const sal = b64(azar(16));
    const r = await DB.prepare("UPDATE cuentas SET clave_sal = ?2, clave_hash = ?3, codigo = NULL, estado = 'activa', activado = COALESCE(activado, ?4) WHERE id = ?1 AND codigo = ?5")
      .bind(c.id, sal, await resumen(DB, sal, prueba), Date.now(), c.codigo).run();
    if (!r.meta.changes) throw new Falla('codigo', 'Ese código ya se usó. Entra con tu correo y tu contraseña.', 403);
    if (c.rol === 'dueno') await DB.prepare('DELETE FROM sesiones WHERE cuenta = ?1').bind(c.id).run();
    return inscribe(DB, c, q);
  },
  async entrar(DB, b, ip) {
    const correo = exigeCorreo(b.correo), prueba = exigePrueba(b.prueba);
    await freno(DB, correo, ip);
    const c = await DB.prepare('SELECT * FROM cuentas WHERE correo = ?1').bind(correo).first();
    const h = await resumen(DB, (c && c.clave_sal) || 'nadie', prueba);
    if (!c || !c.clave_hash || !igual(c.clave_hash, h)) {
      await anota(DB, correo, ip);
      throw new Falla('entrar', 'El correo o la contraseña no son correctos.', 403);
    }
    if (c.estado !== 'activa') throw new Falla('pausada', 'Tu acceso está en pausa. Escríbenos a contacto@nexosestudio.cl y lo vemos.', 403);
    return inscribe(DB, c, await cupo(DB, c, b.equipo, b.reemplaza));
  },
  async latido(DB, b) {
    const y = await quien(DB, b), t = Date.now();
    if (t - y.visto > 6 * 3600000) await DB.prepare('UPDATE equipos SET visto = ?2 WHERE id = ?1').bind(y.equipo, t).run();
    const vs = await versiones(DB);
    const falta = vs.app.v !== b.v || !!b.vp;   // vp: quedó de cuando el panel se abría desde la app
    return { ok: true, cuenta: { correo: y.correo, nombre: y.nombre, estado: y.estado },
      sobre: falta ? await sobre(vs, y.pub, b.ficha) : undefined };
  },
  async equipos(DB, b) {
    const y = await quien(DB, b);
    return { ok: true, max: y.max_equipos, equipos: (await activosDe(DB, y.id)).map((e) => ({ id: e.id, nombre: e.nombre, visto: e.visto, este: e.id === y.equipo })) };
  },
  async quitar(DB, b) {
    const y = await quien(DB, b);
    if (b.id !== y.equipo) {
      const u = await DB.prepare("SELECT MAX(quitado) AS q FROM equipos WHERE cuenta = ?1 AND quitado_por = 'cliente'").bind(y.id).first();
      if (y.rol !== 'dueno' && u && u.q && Date.now() - u.q < CAMBIO_CADA) throw new Falla('cambio', 'Solo se puede quitar un equipo al mes. Escríbenos a contacto@nexosestudio.cl y te ayudamos.', 403);
    }
    await DB.prepare('UPDATE equipos SET quitado = ?3, quitado_por = ?4 WHERE id = ?1 AND cuenta = ?2 AND quitado IS NULL')
      .bind(String(b.id), y.id, Date.now(), b.id === y.equipo ? 'salida' : 'cliente').run();
    return { ok: true };
  }
};

/* ---------- administración (solo en ADMIN_HOST) ---------- */
const ventas = async (DB, desde, hasta) => { const r = await DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(neto), 0) AS neto, COALESCE(SUM(CAST(monto AS INTEGER)), 0) AS bruto FROM compras WHERE estado = 'pagada' AND COALESCE(cobrado, listo) >= ?1 AND COALESCE(cobrado, listo) < ?2").bind(desde, hasta).first(); return { n: r.n, neto: r.neto, bruto: r.bruto }; };
const cuantos = async (DB) => { const o = { activa: 0, pendiente: 0, pausada: 0 }; for (const x of (await DB.prepare("SELECT estado, COUNT(*) AS n FROM cuentas WHERE rol != 'dueno' GROUP BY estado").all()).results) o[x.estado] = x.n; return o; };
const esCasa = async (DB, i) => { const r = await DB.prepare('SELECT rol FROM cuentas WHERE id = ?1').bind(String(i)).first(); return !!r && r.rol === 'dueno'; };   // la cuenta de Luis no es un cliente
const panel = {
  async lista(DB) {
    const r = await DB.prepare(`SELECT c.id, c.correo, c.nombre, c.telefono, c.rol, c.estado, c.codigo, c.max_equipos, c.rebotes, c.ultimo_rebote, c.creado, c.activado,
        (SELECT COUNT(*) FROM equipos e WHERE e.cuenta = c.id AND e.quitado IS NULL) AS equipos,
        (SELECT MAX(e.visto) FROM equipos e WHERE e.cuenta = c.id) AS visto,
        (SELECT p.monto || ' ' || p.cobrado FROM compras p WHERE p.cuenta = c.id AND p.estado = 'pagada' ORDER BY p.cobrado DESC LIMIT 1) AS pago
      FROM cuentas c WHERE c.rol != 'dueno' ORDER BY c.creado DESC LIMIT 5000`).all();
    return { ok: true, cuentas: r.results.map((c) => ({ ...c, codigo: verCodigo(c.codigo) })) };
  },
  async agregar(DB, b) {
    const correo = exigeCorreo(b.correo);
    const ya = await DB.prepare('SELECT id FROM cuentas WHERE correo = ?1').bind(correo).first();
    if (ya) throw new Falla('ya', 'Ese correo ya está en tu lista.', 409, { id: ya.id });
    const c = { id: id(), codigo: codigoNuevo() };
    await DB.prepare('INSERT INTO cuentas (id, correo, nombre, telefono, codigo, creado) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(c.id, correo, corta(b.nombre, 80), (String(b.telefono || '').replace(/[^0-9+]/g, '').slice(0, 20)) || null, c.codigo, Date.now()).run();
    return { ok: true, id: c.id, correo, codigo: verCodigo(c.codigo) };
  },
  async codigo(DB, b) {
    const n = codigoNuevo(); if (await esCasa(DB, b.id)) throw new Falla('no', 'Esa cuenta no es de un cliente.');
    const r = await DB.prepare('UPDATE cuentas SET codigo = ?2 WHERE id = ?1').bind(String(b.id), n).run();
    if (!r.meta.changes) throw new Falla('no', 'No encontré esa cuenta.', 404);
    return { ok: true, codigo: verCodigo(n) };
  },
  async estado(DB, b) {
    if (await esCasa(DB, b.id)) throw new Falla('no', 'Esa cuenta no es de un cliente.');
    if (b.estado !== 'activa' && b.estado !== 'pausada') throw new Falla('datos', 'Estado no válido.');
    // si nunca creó su cuenta, al reactivar vuelve a quedar por activar
    await DB.prepare("UPDATE cuentas SET estado = CASE WHEN ?2 = 'activa' AND clave_hash IS NULL THEN 'pendiente' ELSE ?2 END WHERE id = ?1").bind(String(b.id), b.estado).run();
    return { ok: true };
  },
  async equipos(DB, b) {
    return { ok: true, equipos: (await activosDe(DB, String(b.id))).map((e) => ({ id: e.id, nombre: e.nombre, visto: e.visto, creado: e.creado })) };
  },
  async liberar(DB, b) {
    await DB.prepare("UPDATE equipos SET quitado = ?3, quitado_por = 'dueno' WHERE id = ?1 AND cuenta = ?2 AND quitado IS NULL").bind(String(b.equipoId), String(b.id), Date.now()).run();
    return { ok: true };
  },
  async borrar(DB, b) {
    if (await esCasa(DB, b.id)) throw new Falla('no', 'Esa cuenta no es de un cliente.');
    const r = await DB.prepare("DELETE FROM cuentas WHERE id = ?1 AND clave_hash IS NULL").bind(String(b.id)).run();
    if (!r.meta.changes) throw new Falla('no', 'Ese cliente ya creó su cuenta: puedes pausarlo, pero no borrarlo.');
    return { ok: true };
  },
  async cobros(DB, b, x) {
    const [f, p, a] = await Promise.all([lee(DB, 'flow'), lee(DB, 'precio'), lee(DB, 'aviso')]);
    const v = await DB.prepare("SELECT correo, estado, monto, neto, cobrado, listo FROM compras WHERE estado != 'esperando' ORDER BY listo DESC LIMIT 40").all();
    let falla = null;
    if (f) { try { await pruebaFlow(x.env, f); } catch (e) { falla = e.message; } }
    x.luego(reintentaAvisos(DB));
    const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' }), mes = await ventas(DB, horaChile(hoy.slice(0, 8) + '01 00:00:00') || 0, Date.now() + DIA);
    return { ok: true, mes, flow: f ? { fin: f.llave.slice(-4), falla } : null, precio: p, correos: !!a, ventas: v.results, enlace: x.sitio + '/#comprar' };
  },
  async precio(DB, b) {
    const monto = Number(String(b.monto || '').replace(/[^0-9]/g, ''));
    if (!(monto >= 350 && monto <= 2000000)) throw new Falla('precio', 'Escribe un precio desde $350, que es lo mínimo que cobra Flow.');
    const p = { monto, moneda: 'clp' }; await pon(DB, 'precio', p); return { ok: true, precio: p };
  },
  async conectar(DB, b, x) {
    const f = { llave: String(b.llave || '').trim(), secreto: String(b.secreto || '').trim() };
    if (!/^[\w-]{20,100}$/.test(f.llave)) throw new Falla('llave', 'Esa API Key no se ve completa. Cópiala de nuevo en Flow y pégala aquí.');
    if (!/^[\w-]{20,200}$/.test(f.secreto)) throw new Falla('llave', 'Esa Secret Key no se ve completa. Cópiala de nuevo en Flow y pégala aquí.');
    await pruebaFlow(x.env, f);
    await pon(DB, 'flow', { ...f, desde: Date.now() }); return { ok: true };
  },
  async desconectar(DB) { await DB.prepare("DELETE FROM config WHERE k = 'flow'").run(); return { ok: true }; }
};
const SESION = 90 * DIA, galleta = (url) => url.protocol === 'https:' ? '__Host-adm' : 'adm';   // en pruebas locales no hay https
const ponGalleta = (url, v, dura) => galleta(url) + '=' + v + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + dura + (url.protocol === 'https:' ? '; Secure' : '');
async function quienAdmin(DB, request, url) {
  const m = new RegExp('(?:^|;\\s*)' + galleta(url) + '=(\\w{16})\\.(\\w{43,44})(?:;|$)').exec(request.headers.get('Cookie') || ''); if (!m) return null;
  const r = await DB.prepare(`SELECT s.id AS sesion, s.ficha_hash, s.visto, c.id, c.correo, c.rol, c.estado
    FROM sesiones s JOIN cuentas c ON c.id = s.cuenta WHERE s.id = ?1`).bind(m[1]).first();
  return r && igual(r.ficha_hash, await sha(m[2])) && r.rol === 'dueno' && r.estado === 'activa' && Date.now() - r.visto < SESION ? r : null;
}
const admin = {
  async entrar(DB, b, ip, url) {
    const correo = exigeCorreo(b.correo), prueba = exigePrueba(b.prueba);
    await freno(DB, correo, ip);
    const c = await DB.prepare('SELECT * FROM cuentas WHERE correo = ?1').bind(correo).first();
    const h = await resumen(DB, (c && c.clave_sal) || 'nadie', prueba);
    if (!c || !c.clave_hash || !igual(c.clave_hash, h) || c.rol !== 'dueno' || c.estado !== 'activa') {   // a un cliente se le contesta lo mismo que a un extraño
      await anota(DB, correo, ip);
      throw new Falla('entrar', 'El correo o la contraseña no son correctos.', 403);
    }
    const s = id(), ficha = b64(azar(32)).replace(/[+/=]/g, 'x'), t = Date.now();
    await DB.batch([DB.prepare('DELETE FROM sesiones WHERE visto < ?1').bind(t - SESION),
      DB.prepare('INSERT INTO sesiones (id, cuenta, nombre, ficha_hash, creado, visto) VALUES (?1, ?2, ?3, ?4, ?5, ?5)').bind(s, c.id, corta(b.nombre, 60), await sha(ficha), t)]);
    return ponGalleta(url, s + '.' + ficha, SESION / 1000);
  }
};
async function panelHTML(env, url) {
  const v = await env.DB.prepare("SELECT version, llave FROM versiones WHERE nombre = 'panel' ORDER BY creado DESC LIMIT 1").first();
  if (!v) throw new Error('falta la versión del panel');
  const r = await env.ASSETS.fetch(new URL('/interno/panel-' + v.version + '.cif', url)); if (!r.ok) throw new Error('falta el archivo del panel');
  const p = await r.json(), de = (t) => Uint8Array.from(atob(t), (x) => x.charCodeAt(0));
  const k = await crypto.subtle.importKey('raw', de(v.llave), 'AES-GCM', false, ['decrypt']);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: de(p.iv), additionalData: TE.encode('panel|' + v.version) }, k, de(p.ct)));
}
const PUERTA_ADMIN = "<!DOCTYPE html>\n<html lang=\"es\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">\n<title>Administración del Llavero</title>\n<link rel=\"manifest\" href=\"/manifest.webmanifest\">\n<link rel=\"apple-touch-icon\" href=\"/icono-180.png\">\n<link rel=\"icon\" href=\"/icono-192.png\">\n<meta name=\"theme-color\" content=\"#0b0f14\">\n<meta name=\"apple-mobile-web-app-capable\" content=\"yes\">\n<meta name=\"mobile-web-app-capable\" content=\"yes\">\n<meta name=\"apple-mobile-web-app-status-bar-style\" content=\"black-translucent\">\n<meta name=\"apple-mobile-web-app-title\" content=\"Admin Llavero\">\n<meta name=\"robots\" content=\"noindex, nofollow\">\n<style>\n  *{box-sizing:border-box;margin:0;padding:0}\n  html{-webkit-text-size-adjust:100%}\n  body{background:#0b0f14;color:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;\n    letter-spacing:-.01em;min-height:100dvh;-webkit-tap-highlight-color:transparent;display:flex}\n  main{width:100%;max-width:420px;margin:auto;padding:calc(20px + env(safe-area-inset-top)) 16px calc(24px + env(safe-area-inset-bottom))}\n  form{background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.1);border-radius:18px;padding:22px 20px}\n  h1{font-size:19px;font-weight:650;letter-spacing:-.02em}\n  p{color:#94a3b8;font-size:13.5px;margin-top:6px}\n  label{display:block;font-size:12.5px;color:#a9b6c7;margin:16px 0 6px;font-weight:600}\n  input{width:100%;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.12);color:#eef2f7;border-radius:13px;padding:13px 14px;font-size:16px;font-family:inherit}\n  input:focus{outline:none;border-color:rgba(240,180,41,.65);box-shadow:0 0 0 4px rgba(240,180,41,.12)}\n  .junto{display:flex;gap:8px}\n  button{border-radius:13px;font-family:inherit;font-weight:600;font-size:13.5px;min-height:48px;padding:0 15px;cursor:pointer;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);color:#eef2f7;flex:none}\n  button:focus-visible{outline:2px solid #f0b429;outline-offset:2px}\n  #boton{width:100%;margin-top:20px;font-size:16px;font-weight:700;background:linear-gradient(145deg,#ffd166,#e8a50f);border:none;color:#1a1205;min-height:52px}\n  #boton:disabled{opacity:.6}\n  #error{color:#ff9c9c;font-weight:550;margin-top:14px}\n  [hidden]{display:none!important}\n</style>\n</head>\n<body>\n<main>\n  <form id=\"f\" novalidate>\n    <h1>Administración del Llavero</h1>\n    <p>Entra con el correo y la contraseña maestra de tu llavero.</p>\n    <label for=\"correo\">Correo</label>\n    <input id=\"correo\" type=\"email\" inputmode=\"email\" autocomplete=\"username\" autocapitalize=\"off\" spellcheck=\"false\">\n    <label for=\"clave\">Contraseña maestra</label>\n    <div class=\"junto\"><input id=\"clave\" type=\"password\" autocomplete=\"current-password\" spellcheck=\"false\"><button type=\"button\" id=\"ver\">Ver</button></div>\n    <p id=\"error\" role=\"alert\" hidden></p>\n    <button id=\"boton\">Entrar</button>\n  </form>\n</main>\n<script>\n(function () {\n  'use strict';\n  const $ = (i) => document.getElementById(i), TE = new TextEncoder(), ua = navigator.userAgent;\n  const b64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };\n  /* Al servidor no va la contraseña: va una prueba que se saca de ella. */\n  async function pruebaDe(clave, correo) {\n    const sal = await crypto.subtle.digest('SHA-256', TE.encode('llavero-nexos-acceso-v1|' + correo));\n    const p = await crypto.subtle.importKey('raw', TE.encode(clave), 'PBKDF2', false, ['deriveBits']);\n    const raiz = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: 600000 }, p, 256);\n    const h = await crypto.subtle.importKey('raw', raiz, 'HKDF', false, ['deriveBits']);\n    return b64(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: TE.encode('prueba-de-acceso') }, h, 256));\n  }\n  const equipo = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : 'Computador';\n  $('ver').addEventListener('click', () => { const v = $('clave').type === 'password'; $('clave').type = v ? 'text' : 'password'; $('ver').textContent = v ? 'Ocultar' : 'Ver'; });\n  $('f').addEventListener('submit', async (ev) => {\n    ev.preventDefault();\n    const correo = $('correo').value.trim().toLowerCase(), clave = $('clave').value, x = $('error'), b = $('boton');\n    const dice = (m) => { x.textContent = m; x.hidden = !m; };\n    dice(''); if (!correo || !clave) return dice('Escribe tu correo y tu contraseña.');\n    b.disabled = true; b.textContent = 'Entrando…';\n    let falla = '';\n    try {\n      const r = await fetch('/api/admin/entrar', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', cache: 'no-store', body: JSON.stringify({ correo, prueba: await pruebaDe(clave, correo), nombre: equipo }) });\n      const o = await r.json(); if (o.ok) { location.reload(); return; }\n      falla = o.error;\n    } catch (e) { falla = navigator.onLine === false ? 'No hay conexión a internet.' : 'No se pudo entrar. Prueba de nuevo en un momento.'; }\n    b.disabled = false; b.textContent = 'Entrar'; dice(falla);\n  });\n})();\n</script>\n</body>\n</html>\n";
export async function administracion({ request, env }, url) {
  const cab = (tipo, mas) => ({ 'content-type': tipo, 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', ...mas });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('No disponible.', { status: 405, headers: cab('text/plain; charset=utf-8') });
  const foto = /^\/icono-(180|192|512)\.png$/.exec(url.pathname);
  if (foto) { const r = await env.ASSETS.fetch(new URL('/interno/icono-' + foto[1] + '.png', url)); return new Response(r.body, { status: r.status, headers: cab('image/png', { 'cache-control': 'public, max-age=86400' }) }); }
  if (url.pathname === '/manifest.webmanifest') return new Response(JSON.stringify({ id: '/', name: 'Administración del Llavero', short_name: 'Admin Llavero', start_url: '/', scope: '/', display: 'standalone', background_color: '#0b0f14', theme_color: '#0b0f14', lang: 'es-CL',
    icons: ['192', '512'].map((n) => ({ src: '/icono-' + n + '.png', sizes: n + 'x' + n, type: 'image/png' })) }), { headers: cab('application/manifest+json; charset=utf-8') });
  if (url.pathname !== '/') return new Response('No existe.', { status: 404, headers: cab('text/plain; charset=utf-8') });
  let html = PUERTA_ADMIN;
  try {
    const y = await quienAdmin(env.DB, request, url);
    if (y) { html = (await panelHTML(env, url)).replace('__SITIO__', env.SITIO || url.origin); if (Date.now() - y.visto > 6 * 3600000) await env.DB.prepare('UPDATE sesiones SET visto = ?2 WHERE id = ?1').bind(y.sesion, Date.now()).run(); }
  } catch (e) { console.error(e && e.stack || e); return new Response('Algo falló de nuestro lado. Prueba de nuevo en un momento.', { status: 500, headers: cab('text/plain; charset=utf-8') }); }
  return new Response(html, { headers: cab('text/html; charset=utf-8', { 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" }) });
}
// Nexos Control solo ve los pagos: manda la sesión de Supabase y aquí se le pregunta a Supabase si es superadmin.
const vistos = new Map();
async function esSuperadmin(env, request) {
  const m = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get('Authorization') || ''); if (!m || m[1].length > 6000) return false;
  const k = await sha(m[1]); if ((vistos.get(k) || 0) > Date.now()) return true;
  let r; try { r = await fetch(env.PANEL_LOGIN + '/rest/v1/rpc/es_superadmin', { method: 'POST', signal: AbortSignal.timeout(9000), headers: { apikey: env.PANEL_CLAVE, Authorization: 'Bearer ' + m[1], 'content-type': 'application/json' }, body: '{}' }); }
  catch (e) { throw new Falla('panel', 'Nexos Control no responde. Prueba de nuevo en un momento.', 503); }
  if (r.status >= 500) throw new Falla('panel', 'Nexos Control no responde. Prueba de nuevo en un momento.', 503);
  if (!r.ok || (await r.text()).trim() !== 'true') return false;
  if (vistos.size > 200) vistos.clear(); vistos.set(k, Date.now() + 60000); return true;
}
// Lo que n8n suma al resumen diario de Nexos Control. Los días son los de Chile.
async function resumen24(DB, env) {
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' }), en = (d) => horaChile(d + ' 00:00:00') || Date.parse(d + 'T03:00:00Z');
  const h0 = en(hoy), a0 = en(new Date(Date.parse(hoy + 'T12:00:00Z') - DIA).toISOString().slice(0, 10));
  const [v, sin, f, p] = await Promise.all([ventas(DB, a0, h0),
    DB.prepare("SELECT c.correo FROM cuentas c WHERE c.estado = 'pendiente' AND c.rol != 'dueno' AND EXISTS (SELECT 1 FROM compras x WHERE x.cuenta = c.id AND x.estado = 'pagada' AND x.listo < ?1) ORDER BY c.creado LIMIT 10").bind(Date.now() - DIA).all(), lee(DB, 'flow'), lee(DB, 'precio')]);
  const doble = await DB.prepare("SELECT correo, pago, monto FROM compras WHERE estado = 'repetida' AND listo >= ?1 AND listo < ?2 LIMIT 10").bind(a0, h0).all(); let cobro = f && p ? 'activo' : f ? 'sin precio' : 'sin conectar';
  if (f && p) { try { await pruebaFlow(env, f); } catch (e) { cobro = e.message; } }
  return { ok: true, fecha: hoy, ayer: v, clientes: await cuantos(DB), sin_entrar: sin.results.map((x) => x.correo), dobles: doble.results, cobro };
}
// Pide la lista de pagos de hoy, sin mirarla: si Flow contesta, las dos llaves sirven.
const pruebaFlow = (env, f) => flow(env, f, 'GET', '/payment/getPayments', { date: new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' }), start: 0, limit: 1 });

/* La app instalada en iPhone no comparte memoria con Safari: el icono se abre ya con el código puesto. */
// La lee nexosestudio.cl (en-nexos.js) para saber si ya se puede comprar y a qué precio: es información pública.
async function tiendaPublica(DB) {
  const r = json(await publico.tienda(DB));
  r.headers.set('access-control-allow-origin', '*'); r.headers.set('cache-control', 'public, max-age=60');
  return r;
}
function manifiesto(url) {
  const c = limpiaCodigo(url.searchParams.get('c')).slice(0, 12);
  return new Response(JSON.stringify({ id: '/', name: 'Llavero de Nexos', short_name: 'Llavero', description: 'Tus contraseñas cifradas con una sola contraseña maestra.',
    start_url: c.length === 12 ? '/?c=' + c : '/', scope: '/', display: 'standalone', orientation: 'portrait', background_color: '#0d1117', theme_color: '#0d1117', lang: 'es-CL',
    icons: [['192', 'any'], ['512', 'any'], ['512', 'maskable']].map(([n, p]) => ({ src: '/icon-' + n + '.png', sizes: n + 'x' + n, type: 'image/png', purpose: p })) }),
  { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

// Lo único del Llavero que ve Nexos Control: los pagos, con la fecha de Chile.
async function pagosNexos(DB) {
  const v = await DB.prepare("SELECT correo, estado, monto, COALESCE(cobrado, listo) AS t FROM compras WHERE estado IN ('pagada', 'repetida') ORDER BY t DESC LIMIT 2000").all();
  return { ok: true, pagos: v.results.map((c) => ({ fecha: new Date(c.t).toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' }), correo: c.correo, monto: Number(c.monto), doble: c.estado === 'repetida' })) };
}

// ADMIN_HOST atiende a tres: su propia página (la cuenta del dueño, con galleta), n8n (con su token) y Nexos Control, que solo puede ver los pagos.
// Nada de esto existe en la dirección del llavero.
async function administra(request, env, r, luego, url) {
  const DB = env.DB, org = request.headers.get('Origin'), cors = org === env.PANEL_ORIGEN ? { 'access-control-allow-origin': org, vary: 'Origin' } : {};
  const di = (o, st) => { const x = json(o, st); for (const k in cors) x.headers.set(k, cors[k]); return x; }, no = () => di({ ok: false, tipo: 'ruta', error: 'No disponible.' }, 404);
  try {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.vary ? { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' } : {} });
    if (request.method !== 'POST') return di({ ok: false, tipo: 'metodo', error: 'No disponible.' }, 405);
    if (r.length === 1 && r[0] === 'resumen') {
      const a = await lee(DB, 'aviso'), t = request.headers.get('x-llavero'); if (org || !a || !t || !igual(a.token, t)) return no();
      return di(await resumen24(DB, env));
    }
    if (r.length === 1 && r[0] === 'pagos') {
      if (org !== env.PANEL_ORIGEN) return no();
      return (await esSuperadmin(env, request)) ? di(await pagosNexos(DB)) : di({ ok: false, tipo: 'sesion', error: 'Tu sesión de Nexos Control venció. Entra de nuevo.' }, 401);
    }
    // lo demás es solo para la página de administración
    if (org !== url.origin || r.length !== 2) return no();
    if (!(request.headers.get('content-type') || '').startsWith('application/json')) return di({ ok: false, tipo: 'datos', error: 'No disponible.' }, 415);
    const texto = await request.text(); if (texto.length > 8000) return di({ ok: false, tipo: 'datos', error: 'No disponible.' }, 413);
    let b; try { b = JSON.parse(texto || '{}') || {}; } catch (e) { return di({ ok: false, tipo: 'datos', error: 'No disponible.' }, 400); }
    if (r[0] === 'admin' && r[1] === 'entrar') { const s = json({ ok: true }); s.headers.append('Set-Cookie', await admin.entrar(DB, b, request.headers.get('CF-Connecting-IP') || 'local', url)); return s; }
    const y = await quienAdmin(DB, request, url);
    if (r[0] === 'admin' && r[1] === 'salir') {
      if (y) await DB.prepare('DELETE FROM sesiones WHERE id = ?1').bind(y.sesion).run();
      const s = json({ ok: true }); s.headers.append('Set-Cookie', ponGalleta(url, 'x', 0)); return s;
    }
    if (r[0] !== 'panel' || !Object.hasOwn(panel, r[1])) return no();
    if (!y) return di({ ok: false, tipo: 'sesion', error: 'Entra de nuevo.' }, 401);
    return di(await panel[r[1]](DB, b, { env, luego, sitio: env.SITIO || url.origin }));
  } catch (e) {
    if (e instanceof Falla) return di({ ok: false, tipo: e.tipo, error: e.message, ...e.extra }, e.estado);
    console.error(e && e.stack || e); return di({ ok: false, tipo: 'servidor', error: 'Algo falló de nuestro lado. Prueba de nuevo en un momento.' }, 500);
  }
}

export async function onRequest({ request, env, params, waitUntil }) {
  try {
    const r = params.ruta || [], DB = env.DB, luego = (p) => waitUntil(Promise.resolve(p).catch((e) => console.error(e && e.stack || e)));
    const url = new URL(request.url), esAdmin = !!env.ADMIN_HOST && url.host === env.ADMIN_HOST;
    if (esAdmin) return await administra(request, env, r, luego, url);
    if (request.method === 'GET' && r.length === 1 && r[0] === 'manifiesto') return manifiesto(url);
    if (request.method === 'GET' && r.length === 1 && r[0] === 'tienda') return tiendaPublica(DB);
    if (r.length === 1 && r[0] === 'vuelta' && (request.method === 'GET' || request.method === 'POST')) {   // Flow devuelve al cliente con un POST: se pasa a la página
      const c = url.searchParams.get('c') || '';
      return new Response(null, { status: 303, headers: { location: /^\w{16}\.\w{32}$/.test(c) ? '/?compra=' + c : '/', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
    }
    if (request.method !== 'POST') return json({ ok: false, tipo: 'metodo', error: 'No disponible.' }, 405);
    if (r.length === 2 && r[0] === 'cobro' && r[1] === 'flow') { const f = await request.text(); return f.length > 4000 ? json({ ok: false }, 413) : json(await cobroFlow(DB, env, f, luego)); }
    const org = request.headers.get('Origin');
    if (org && org !== url.origin) return json({ ok: false, tipo: 'origen', error: 'No disponible.' }, 403);
    if (!(request.headers.get('content-type') || '').startsWith('application/json')) return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 415);
    const texto = await request.text();
    if (texto.length > 8000) return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 413);
    let b; try { b = JSON.parse(texto) || {}; } catch (e) { return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 400); }
    const ip = request.headers.get('CF-Connecting-IP') || 'local', x = { env, luego, origen: url.origin };
    if (r.length === 1 && Object.hasOwn(publico, r[0])) return json(await publico[r[0]](DB, b, ip, x));
    return json({ ok: false, tipo: 'ruta', error: 'No disponible.' }, 404);
  } catch (e) {
    if (e instanceof Falla) return json({ ok: false, tipo: e.tipo, error: e.message, ...e.extra }, e.estado);
    console.error(e && e.stack || e);
    return json({ ok: false, tipo: 'servidor', error: 'Algo falló de nuestro lado. Prueba de nuevo en un momento.' }, 500);
  }
}
