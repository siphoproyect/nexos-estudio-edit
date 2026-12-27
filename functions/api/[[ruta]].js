// Llavero de Nexos: cuentas, equipos autorizados y entrega de la llave que abre la app.
// Aquí nunca llegan las contraseñas guardadas ni la contraseña maestra: solo una prueba derivada de ella.
// Cobro automático: Whop avisa el pago con una firma, se comprueba y la cuenta queda autorizada en el momento.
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
async function sobre(vs, rol, pubJwk, ficha) {
  const llaves = { app: vs.app };
  if (rol === 'dueno' && vs.panel) llaves.panel = vs.panel;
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
  return { epk: { kty: 'EC', crv: 'P-256', x: e.x, y: e.y }, iv: b64(iv), ct: b64(ct), v: vs.app.v, vp: llaves.panel ? llaves.panel.v : undefined };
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
  const s = await sobre(await versiones(DB), c.rol, q.pub, ficha);
  return { ok: true, equipo: eq, sobre: s, cuenta: { correo: c.correo, nombre: c.nombre, rol: c.rol, estado: 'activa' } };
}
async function quien(DB, b) {
  if (typeof b.equipo !== 'string' || typeof b.ficha !== 'string') throw new Falla('sesion', 'Entra de nuevo.', 401);
  const r = await DB.prepare(`SELECT e.id AS equipo, e.pub, e.ficha_hash, e.quitado, e.visto,
      c.id, c.correo, c.nombre, c.rol, c.estado, c.max_equipos FROM equipos e JOIN cuentas c ON c.id = e.cuenta WHERE e.id = ?1`).bind(b.equipo).first();
  if (!r || !igual(r.ficha_hash, await sha(b.ficha))) throw new Falla('sesion', 'Entra de nuevo.', 401);
  if (r.quitado) throw new Falla('quitado', 'Este equipo ya no está en tu cuenta. Entra de nuevo.', 401);
  return r;
}


/* ---------- cobro automático con Whop ---------- */
const WHOP_V = '2026-12-23';
const EVENTOS = ['payment.succeeded', 'refund.created', 'refund.updated', 'dispute.created', 'dispute.updated'];
const PERMISOS = ['company:basic:read', 'access_pass:create', 'access_pass:basic:read', 'plan:basic:read', 'checkout_configuration:create', 'payment:basic:read',
  'member:basic:read', 'member:email:read', 'member:phone:read', 'promo_code:basic:read', 'shipment:basic:read', 'payment:dispute:read', 'payment:resolution_center_case:read',
  'developer:manage_webhook', 'webhook_receive:payments', 'webhook_receive:refunds', 'webhook_receive:disputes'];
const lee = async (DB, k) => { const r = await DB.prepare('SELECT v FROM config WHERE k = ?1').bind(k).first(); return r ? JSON.parse(r.v) : null; };
const pon = (DB, k, v) => DB.prepare('INSERT INTO config (k, v) VALUES (?1, ?2) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, JSON.stringify(v)).run();

async function whop(env, llave, metodo, ruta, cuerpo, tope = 12000) {
  let r;
  try {
    r = await fetch((env.WHOP_API || 'https://api.whop.com/api/v1') + ruta, {
      method: metodo, body: cuerpo ? JSON.stringify(cuerpo) : undefined, signal: AbortSignal.timeout(tope),
      headers: { Authorization: 'Bearer ' + llave, 'Api-Version-Date': WHOP_V, ...(cuerpo ? { 'content-type': 'application/json' } : {}) }
    });
  } catch (e) { throw new Falla('whop', 'Whop no responde. Prueba de nuevo en un momento.', 502); }
  const o = await r.json().catch(() => ({}));
  if (r.ok) return o;
  const m = o && o.error && o.error.message ? ' (' + String(o.error.message).slice(0, 180) + ')' : '';
  throw new Falla('whop', r.status === 401 ? 'Whop no reconoce esa llave. Cópiala completa y pégala de nuevo.'
    : r.status === 403 ? 'A esa llave le falta un permiso en Whop' + m + '.' : 'Whop no aceptó la operación' + m + '.', 502, { codigo: r.status });
}

// Firma de Whop: HMAC-SHA256 de "id.hora.cuerpo" con el secreto completo. Sin firma válida y reciente, no pasa nada.
async function firmaBuena(req, texto, secreto) {
  const i = req.headers.get('webhook-id'), h = req.headers.get('webhook-timestamp'), f = req.headers.get('webhook-signature');
  if (!i || !h || !f || !(Math.abs(Date.now() / 1000 - Number(h)) <= 300)) return false;
  const k = await crypto.subtle.importKey('raw', TE.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const m = b64(await crypto.subtle.sign('HMAC', k, TE.encode(i + '.' + h + '.' + texto)));
  return f.split(' ').some((x) => x.startsWith('v1,') && igual(x.slice(3), m));
}
// En qué quedó un pago, según Whop.
function situacion(p) {
  const s = String(p.substatus || '');
  if (['refunded', 'auto_refunded', 'open_dispute', 'dispute_needs_response', 'dispute_under_review', 'dispute_lost', 'resolution_lost'].includes(s)) return 'devuelto';
  return p.status === 'paid' && s !== 'dispute_closed' ? 'pagado' : 'otro';
}
const plata = (p) => { const m = p.total && typeof p.total === 'object' ? p.total : { amount: p.total, currency: p.currency }; return { monto: m.amount == null ? null : String(m.amount), moneda: m.currency ? String(m.currency) : null }; };

// Da el acceso. Se puede llamar las veces que sea por el mismo pago: solo la primera cuenta.
async function acredita(DB, w, p, luego) {
  if (!p || !p.id || situacion(p) !== 'pagado') return;
  const t = Date.now(), ref = p.metadata && p.metadata.compra;
  let c = ref ? await DB.prepare('SELECT * FROM compras WHERE id = ?1').bind(String(ref)).first() : null;
  if (!c && p.checkout_configuration_id) c = await DB.prepare('SELECT * FROM compras WHERE checkout = ?1').bind(p.checkout_configuration_id).first();
  if (!c) {
    if (p.product_id !== w.producto) return;                    // es la venta de otro producto de la tienda
    await DB.prepare('INSERT OR IGNORE INTO compras (id, correo, pago, creado) VALUES (?1, ?2, ?3, ?4)').bind(id(), limpiaCorreo(p.customer_email) || null, p.id, t).run();
    c = await DB.prepare('SELECT * FROM compras WHERE pago = ?1').bind(p.id).first();
  }
  if (c.estado !== 'esperando') return;
  const { monto, moneda } = plata(p), cobrado = Date.parse(p.paid_at || '') || t;
  const cierra = (estado, cuenta) => DB.prepare(`UPDATE compras SET estado = ?2, cuenta = ?3, pago = ?4, monto = ?5, moneda = ?6, cobrado = ?7, listo = ?8 WHERE id = ?1 AND estado = 'esperando'`)
    .bind(c.id, estado, cuenta, p.id, monto, moneda, cobrado, Date.now()).run();
  if (!c.correo) {
    if ((await cierra('sincorreo', null)).meta.changes) luego(avisa(DB, c.id));
    return;
  }
  const n = { id: id(), codigo: codigoNuevo() };
  await DB.prepare("INSERT OR IGNORE INTO cuentas (id, correo, codigo, origen, creado) VALUES (?1, ?2, ?3, 'whop', ?4)").bind(n.id, c.correo, n.codigo, t).run();
  const cta = await DB.prepare('SELECT * FROM cuentas WHERE correo = ?1').bind(c.correo).first();
  // si estaba en pausa por una devolución y volvió a pagar, vuelve; si la pausaste tú, sigue en pausa y te avisa
  if (cta.estado === 'pausada' && cta.motivo === 'devolucion')
    await DB.prepare("UPDATE cuentas SET estado = CASE WHEN clave_hash IS NULL THEN 'pendiente' ELSE 'activa' END, motivo = NULL WHERE id = ?1").bind(cta.id).run();
  if (!cta.clave_hash && !cta.codigo) await DB.prepare('UPDATE cuentas SET codigo = ?2 WHERE id = ?1 AND codigo IS NULL AND clave_hash IS NULL').bind(cta.id, n.codigo).run();
  const r = await cierra(cta.id !== n.id && cta.estado === 'activa' ? 'repetida' : 'pagada', cta.id);
  if (r.meta.changes) luego(avisa(DB, c.id));
}
// Devolución o reclamo: si ese pago era el que daba acceso, la cuenta queda en pausa (puede ver y descargar lo suyo).
async function revierte(DB, p, luego) {
  const ref = p.metadata && p.metadata.compra;
  const c = await DB.prepare('SELECT * FROM compras WHERE pago = ?1 OR id = ?2').bind(p.id, ref ? String(ref) : '').first();
  if (!c || c.estado === 'devuelta') return;
  const r = await DB.prepare("UPDATE compras SET estado = 'devuelta', pago = ?2, listo = ?3, avisado = NULL WHERE id = ?1 AND estado = ?4").bind(c.id, p.id, Date.now(), c.estado).run();
  if (!r.meta.changes) return;
  if (c.estado === 'pagada') await DB.prepare(`UPDATE cuentas SET estado = 'pausada', motivo = 'devolucion' WHERE id = ?1 AND origen = 'whop' AND estado != 'pausada'
      AND NOT EXISTS (SELECT 1 FROM compras WHERE cuenta = ?1 AND estado = 'pagada')`).bind(c.cuenta).run();
  luego(avisa(DB, c.id));
}
// Reclamo ganado: el pago volvió a valer.
async function repone(DB, p, luego) {
  const c = await DB.prepare("SELECT * FROM compras WHERE pago = ?1 AND estado = 'devuelta'").bind(p.id).first();
  if (!c || !c.cuenta) return;
  const r = await DB.prepare("UPDATE compras SET estado = 'pagada', listo = ?2, avisado = NULL WHERE id = ?1 AND estado = 'devuelta'").bind(c.id, Date.now()).run();
  if (!r.meta.changes) return;
  await DB.prepare("UPDATE cuentas SET estado = CASE WHEN clave_hash IS NULL THEN 'pendiente' ELSE 'activa' END, motivo = NULL WHERE id = ?1 AND motivo = 'devolucion'").bind(c.cuenta).run();
  luego(avisa(DB, c.id));
}
// Correo al cliente y aviso al dueño, por n8n. Si n8n está apagado, el acceso ya quedó dado igual; esto se reintenta después.
async function avisa(DB, idCompra) {
  const a = await lee(DB, 'aviso'); if (!a) return;
  const c = await DB.prepare('SELECT c.*, u.codigo, u.estado AS cuenta_estado, u.clave_hash IS NOT NULL AS tiene_clave FROM compras c LEFT JOIN cuentas u ON u.id = c.cuenta WHERE c.id = ?1').bind(idCompra).first();
  if (!c) return;
  try {
    const r = await fetch(a.url, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'content-type': 'application/json', 'x-llavero': a.token },
      body: JSON.stringify({ tipo: c.estado, correo: c.correo, codigo: c.tiene_clave ? null : verCodigo(c.codigo), enPausa: c.cuenta_estado === 'pausada', monto: c.monto, moneda: c.moneda, pago: c.pago, segundos: c.listo && c.cobrado ? Math.max(0, Math.round((c.listo - c.cobrado) / 1000)) : null, sitio: a.sitio }) });
    const o = await r.json().catch(() => ({}));   // n8n contesta 200 aunque no corra el flujo: solo vale si dice que salió
    if (r.ok && o.enviado === true) await DB.prepare('UPDATE compras SET avisado = ?2 WHERE id = ?1').bind(c.id, Date.now()).run();
  } catch (e) { console.error('aviso', e && e.message); }
}
async function reintentaAvisos(DB) {
  const t = Date.now();
  const r = await DB.prepare("SELECT id FROM compras WHERE avisado IS NULL AND estado != 'esperando' AND listo BETWEEN ?1 AND ?2 ORDER BY listo LIMIT 5").bind(t - 3 * DIA, t - 60000).all();
  for (const x of r.results) await avisa(DB, x.id);
}
async function cobroWhop(DB, env, req, texto, luego) {
  const w = await lee(DB, 'whop');
  if (!w || !(await firmaBuena(req, texto, w.secreto))) throw new Falla('firma', 'No disponible.', 401);
  const ev = JSON.parse(texto), d = ev.data || {};
  if (ev.account_id && ev.account_id !== w.cuenta) return { ok: true };
  if (ev.type === 'payment.succeeded') {
    if (!d.id || (d.product_id !== w.producto && !(d.metadata && d.metadata.compra))) return { ok: true };   // venta de otro producto
    let p = d;
    try { p = await whop(env, w.llave, 'GET', '/payments/' + encodeURIComponent(d.id), null, 3000); } catch (e) { console.error('pago', e.message); }
    await acredita(DB, w, p, luego);
  }
  else if (/^(refund|dispute)\./.test(ev.type || '') && d.payment && d.payment.id) {
    const p = await whop(env, w.llave, 'GET', '/payments/' + encodeURIComponent(d.payment.id)), s = situacion(p);
    if (s === 'devuelto') await revierte(DB, p, luego); else if (s === 'pagado') await repone(DB, p, luego);
  }
  luego(reintentaAvisos(DB));
  return { ok: true };
}

/* ---------- lo que puede hacer el cliente ---------- */
const publico = {
  async tienda(DB) {
    const [w, p] = await Promise.all([lee(DB, 'whop'), lee(DB, 'precio')]);
    return { ok: true, abierta: !!(w && p), precio: w && p ? p : null };
  },
  async comprar(DB, b, ip, x) {
    const correo = exigeCorreo(b.correo), [w, p] = await Promise.all([lee(DB, 'whop'), lee(DB, 'precio')]);
    if (!w || !p) throw new Falla('cerrada', 'La venta no está abierta en este momento.', 503);
    const t = Date.now(), v = await DB.prepare('SELECT COUNT(*) AS n FROM intentos WHERE quien = ?1 AND cuando > ?2').bind('b:' + ip, t - 15 * 60000).first();
    if (v.n >= 30) throw new Falla('espera', 'Fueron muchos intentos seguidos. Espera 15 minutos y prueba de nuevo.', 429);
    await DB.batch([DB.prepare('INSERT INTO intentos (quien, cuando) VALUES (?1, ?2)').bind('b:' + ip, t),
      DB.prepare('DELETE FROM intentos WHERE cuando < ?1').bind(t - DIA),
      DB.prepare("DELETE FROM compras WHERE estado = 'esperando' AND creado < ?1").bind(t - 30 * DIA)]);
    const u = await DB.prepare('SELECT estado, motivo FROM cuentas WHERE correo = ?1').bind(correo).first();
    if (u && u.estado !== 'pausada') throw new Falla('ya', 'Ese correo ya tiene acceso. Entra con tu contraseña o usa el código que te mandamos.', 409);
    if (u && u.motivo !== 'devolucion') throw new Falla('pausada', 'Tu acceso está en pausa. Escríbenos a contacto@nexosestudio.cl y lo vemos.', 403);
    const c = { id: id(), ficha: b64(azar(24)).replace(/[+/=]/g, 'x') };
    let o;
    try {
      o = await whop(x.env, w.llave, 'POST', '/checkout_configurations', {
        account_id: w.cuenta, mode: 'payment', metadata: { compra: c.id }, redirect_url: x.origen + '/?compra=' + c.id + '.' + c.ficha,
        variant: { account_id: w.cuenta, product_id: w.producto, billing_type: 'one_time', currency: p.moneda, initial_price: p.monto, release_method: 'buy_now', visibility: 'quick_link', unlimited_stock: true }
      });
    } catch (e) { console.error('comprar', e.message); throw new Falla('whop', 'No se pudo abrir el pago. Prueba de nuevo en un momento.', 502); }
    const url = new URL(o.purchase_url); url.searchParams.set('email', correo); url.searchParams.set('email.disabled', '1');
    await DB.prepare('INSERT INTO compras (id, ficha_hash, correo, checkout, url, creado) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(c.id, await sha(c.ficha), correo, o.id, url.href, t).run();
    return { ok: true, compra: c.id, ficha: c.ficha, url: url.href };
  },
  async compra(DB, b, ip, x) {
    const busca = () => DB.prepare('SELECT * FROM compras WHERE id = ?1').bind(String(b.id || '')).first();
    let c = await busca();
    if (!c || !c.ficha_hash || !igual(c.ficha_hash, await sha(String(b.ficha || '')))) throw new Falla('compra', 'No encontramos esa compra.', 404);
    const t = Date.now();
    if (c.estado === 'esperando' && t - (c.revisado || 0) > 4000) {
      // no se espera solo el aviso: también se le pregunta a Whop si ya entró el pago
      const w = await lee(DB, 'whop');
      if (w && (await DB.prepare('UPDATE compras SET revisado = ?2 WHERE id = ?1 AND COALESCE(revisado, 0) = ?3').bind(c.id, t, c.revisado || 0).run()).meta.changes) {
        try {
          const q = new URLSearchParams({ account_id: w.cuenta, product_id: w.producto, status: 'paid', created_after: new Date(c.creado - 60000).toISOString(), first: '50' });
          const l = await whop(x.env, w.llave, 'GET', '/payments?' + q);
          const p = (l.data || []).find((y) => y.checkout_configuration_id === c.checkout || (y.metadata && y.metadata.compra === c.id));
          if (p) { await acredita(DB, w, p, x.luego); c = await busca(); }
        } catch (e) { console.error('compra', e.message); }
      }
    }
    if (c.estado === 'pagada' || c.estado === 'repetida') {
      const u = await DB.prepare('SELECT correo, codigo, estado, clave_hash IS NOT NULL AS tiene FROM cuentas WHERE id = ?1').bind(c.cuenta).first();
      if (u && u.estado === 'pausada') throw new Falla('pausada', 'Tu pago llegó, pero tu acceso está en pausa. Escríbenos a contacto@nexosestudio.cl y lo vemos.', 403);
      return { ok: true, estado: 'lista', correo: u.correo, creada: !!u.tiene, codigo: u.tiene ? null : verCodigo(u.codigo) };
    }
    return { ok: true, estado: c.estado === 'devuelta' ? 'devuelta' : 'esperando', correo: c.correo, url: c.url };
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
    const falta = vs.app.v !== b.v || (y.rol === 'dueno' && vs.panel && vs.panel.v !== b.vp);
    return { ok: true, cuenta: { correo: y.correo, nombre: y.nombre, rol: y.rol, estado: y.estado },
      sobre: falta ? await sobre(vs, y.rol, y.pub, b.ficha) : undefined };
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

/* ---------- panel del dueño ---------- */
const panel = {
  async lista(DB) {
    const r = await DB.prepare(`SELECT c.id, c.correo, c.nombre, c.telefono, c.rol, c.estado, c.codigo, c.max_equipos, c.rebotes, c.ultimo_rebote, c.creado, c.activado, c.motivo,
        (SELECT COUNT(*) FROM equipos e WHERE e.cuenta = c.id AND e.quitado IS NULL) AS equipos,
        (SELECT MAX(e.visto) FROM equipos e WHERE e.cuenta = c.id) AS visto,
        (SELECT p.monto || ' ' || p.moneda || ' ' || p.cobrado FROM compras p WHERE p.cuenta = c.id AND p.estado = 'pagada' ORDER BY p.cobrado DESC LIMIT 1) AS pago
      FROM cuentas c ORDER BY c.creado DESC LIMIT 5000`).all();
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
    const n = codigoNuevo();
    const r = await DB.prepare('UPDATE cuentas SET codigo = ?2 WHERE id = ?1').bind(String(b.id), n).run();
    if (!r.meta.changes) throw new Falla('no', 'No encontré esa cuenta.', 404);
    return { ok: true, codigo: verCodigo(n) };
  },
  async estado(DB, b, y) {
    if (b.id === y.id) throw new Falla('no', 'No puedes pausar tu propia cuenta.');
    if (b.estado !== 'activa' && b.estado !== 'pausada') throw new Falla('datos', 'Estado no válido.');
    // si nunca creó su cuenta, al reactivar vuelve a quedar por activar
    await DB.prepare("UPDATE cuentas SET estado = CASE WHEN ?2 = 'activa' AND clave_hash IS NULL THEN 'pendiente' ELSE ?2 END, motivo = CASE WHEN ?2 = 'pausada' THEN 'dueno' ELSE NULL END WHERE id = ?1").bind(String(b.id), b.estado).run();
    return { ok: true };
  },
  async equipos(DB, b) {
    return { ok: true, equipos: (await activosDe(DB, String(b.id))).map((e) => ({ id: e.id, nombre: e.nombre, visto: e.visto, creado: e.creado })) };
  },
  async liberar(DB, b, y) {
    if (b.equipoId === y.equipo) throw new Falla('no', 'Ese es el equipo que estás usando ahora.');
    await DB.prepare("UPDATE equipos SET quitado = ?3, quitado_por = 'dueno' WHERE id = ?1 AND cuenta = ?2 AND quitado IS NULL").bind(String(b.equipoId), String(b.id), Date.now()).run();
    return { ok: true };
  },
  async borrar(DB, b, y) {
    if (b.id === y.id) throw new Falla('no', 'No puedes borrar tu propia cuenta.');
    const r = await DB.prepare("DELETE FROM cuentas WHERE id = ?1 AND clave_hash IS NULL").bind(String(b.id)).run();
    if (!r.meta.changes) throw new Falla('no', 'Ese cliente ya creó su cuenta: puedes pausarlo, pero no borrarlo.');
    return { ok: true };
  },
  async cobros(DB, b, y, x) {
    const [w, p, a] = await Promise.all([lee(DB, 'whop'), lee(DB, 'precio'), lee(DB, 'aviso')]);
    const v = await DB.prepare("SELECT p.correo, p.estado, p.monto, p.moneda, p.cobrado, p.listo, p.avisado, u.estado AS cuenta FROM compras p LEFT JOIN cuentas u ON u.id = p.cuenta WHERE p.estado != 'esperando' ORDER BY p.listo DESC LIMIT 40").all();
    let gancho = null;
    if (w) {
      try { const g = await whop(x.env, w.llave, 'GET', '/webhooks/' + w.gancho); gancho = { bien: g.enabled && !g.failing_since }; }
      catch (e) { gancho = { bien: false, error: e.message }; }
      if (!gancho.bien && !gancho.error) gancho.error = 'Whop no está pudiendo avisar los pagos. Vuelve a conectar.';
    }
    x.luego(reintentaAvisos(DB));
    return { ok: true, whop: w ? { tienda: w.titulo, fin: w.llave.slice(-4) } : null, gancho, precio: p, correos: !!a, ventas: v.results, enlace: x.origen + '/#comprar', permisos: w ? undefined : PERMISOS };
  },
  async precio(DB, b) {
    const moneda = b.moneda === 'clp' ? 'clp' : 'usd', monto = Number(String(b.monto || '').replace(/[^0-9.,]/g, '').replace(moneda === 'clp' ? /[.,]/g : ',', moneda === 'clp' ? '' : '.'));
    if (!(monto > 0) || (moneda === 'usd' ? monto < 1 || monto > 2000 : monto < 1000 || monto > 2000000)) throw new Falla('precio', moneda === 'usd' ? 'Escribe un precio desde US$1.' : 'Escribe un precio desde $1.000.');
    const p = { monto: moneda === 'usd' ? Math.round(monto * 100) / 100 : Math.round(monto), moneda };
    await pon(DB, 'precio', p); return { ok: true, precio: p };
  },
  async conectar(DB, b, y, x) {
    const llave = String(b.llave || '').trim();
    if (!/^[\w.\-]{16,500}$/.test(llave)) throw new Falla('llave', 'Esa llave no se ve completa. Cópiala de nuevo en Whop y pégala aquí.');
    const yo = await whop(x.env, llave, 'GET', '/accounts/me'), antes = await lee(DB, 'whop_producto'), url = x.origen + '/api/cobro/whop';
    let faltan = [];
    try {
      const g = await whop(x.env, llave, 'GET', '/permissions?' + new URLSearchParams({ resource_id: yo.id, actions: PERMISOS.join(',') }));
      faltan = PERMISOS.filter((a) => !(g.data || []).some((q) => q.action === a && q.granted));
    } catch (e) { console.error('permisos', e.message); }
    if (faltan.length) throw new Falla('permisos', 'A esa llave le faltan permisos en Whop: ' + faltan.join(', ') + '. Agrégaselos y pégala de nuevo.', 409, { faltan });
    // el producto se crea una sola vez por tienda, oculto: se compra desde la página del llavero
    let producto = antes && antes.cuenta === yo.id ? antes.id : null;
    if (!producto) { producto = (await whop(x.env, llave, 'POST', '/products', { account_id: yo.id, title: 'Llavero de Nexos', visibility: 'hidden' })).id; await pon(DB, 'whop_producto', { cuenta: yo.id, id: producto }); }
    const l = await whop(x.env, llave, 'GET', '/webhooks?account_id=' + yo.id + '&first=100');
    for (const g of l.data || []) if (g.url === url) await whop(x.env, llave, 'DELETE', '/webhooks/' + g.id);
    const g = await whop(x.env, llave, 'POST', '/webhooks', { url, events: EVENTOS, enabled: true, title: 'Llavero de Nexos', api_version_date: WHOP_V });
    if (!g.webhook_secret) throw new Falla('whop', 'Whop no entregó la firma de los avisos. Prueba con una llave nueva.', 502);
    await pon(DB, 'whop', { llave, cuenta: yo.id, titulo: yo.title, producto, gancho: g.id, secreto: g.webhook_secret, desde: Date.now() });
    // Whop manda un aviso de muestra y dice si le contestamos bien
    let prueba = null;
    try { prueba = !!(await whop(x.env, llave, 'POST', '/webhooks/' + g.id + '/test', { event: 'payment.succeeded' })).success; } catch (e) { console.error('prueba', e.message); }
    return { ok: true, tienda: yo.title, prueba };
  },
  async desconectar(DB, b, y, x) {
    const w = await lee(DB, 'whop');
    if (w) { try { await whop(x.env, w.llave, 'DELETE', '/webhooks/' + w.gancho); } catch (e) { console.error('desconectar', e.message); } }
    await DB.prepare("DELETE FROM config WHERE k = 'whop'").run();
    return { ok: true };
  }
};

/* La app instalada en iPhone no comparte memoria con Safari: el icono se abre ya con el código puesto. */
function manifiesto(url) {
  const c = limpiaCodigo(url.searchParams.get('c')).slice(0, 12);
  return new Response(JSON.stringify({ id: '/', name: 'Llavero de Nexos', short_name: 'Llavero', description: 'Tus contraseñas cifradas con una sola contraseña maestra.',
    start_url: c.length === 12 ? '/?c=' + c : '/', scope: '/', display: 'standalone', orientation: 'portrait', background_color: '#0d1117', theme_color: '#0d1117', lang: 'es-CL',
    icons: [['192', 'any'], ['512', 'any'], ['512', 'maskable']].map(([n, p]) => ({ src: '/icon-' + n + '.png', sizes: n + 'x' + n, type: 'image/png', purpose: p })) }),
  { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

export async function onRequest({ request, env, params, waitUntil }) {
  try {
    const r = params.ruta || [], DB = env.DB, luego = (p) => waitUntil(Promise.resolve(p).catch((e) => console.error(e && e.stack || e)));
    if (request.method === 'GET' && r.length === 1 && r[0] === 'manifiesto') return manifiesto(new URL(request.url));
    if (request.method !== 'POST') return json({ ok: false, tipo: 'metodo', error: 'No disponible.' }, 405);
    const url = new URL(request.url), org = request.headers.get('Origin');
    if (org && org !== url.origin) return json({ ok: false, tipo: 'origen', error: 'No disponible.' }, 403);
    if (!(request.headers.get('content-type') || '').startsWith('application/json')) return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 415);
    const texto = await request.text(), esCobro = r.length === 2 && r[0] === 'cobro' && r[1] === 'whop';
    if (esCobro) return texto.length > 400000 ? json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 413) : json(await cobroWhop(DB, env, request, texto, luego));
    if (texto.length > 8000) return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 413);
    let b; try { b = JSON.parse(texto) || {}; } catch (e) { return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 400); }
    const ip = request.headers.get('CF-Connecting-IP') || 'local', x = { env, luego, origen: url.origin };
    if (r.length === 1 && Object.hasOwn(publico, r[0])) return json(await publico[r[0]](DB, b, ip, x));
    if (r.length === 2 && r[0] === 'panel' && Object.hasOwn(panel, r[1])) {
      const y = await quien(DB, b);
      if (y.rol !== 'dueno' || y.estado !== 'activa') return json({ ok: false, tipo: 'permiso', error: 'No disponible.' }, 403);
      return json(await panel[r[1]](DB, b, y, x));
    }
    return json({ ok: false, tipo: 'ruta', error: 'No disponible.' }, 404);
  } catch (e) {
    if (e instanceof Falla) return json({ ok: false, tipo: e.tipo, error: e.message, ...e.extra }, e.estado);
    console.error(e && e.stack || e);
    return json({ ok: false, tipo: 'servidor', error: 'Algo falló de nuestro lado. Prueba de nuevo en un momento.' }, 500);
  }
}
