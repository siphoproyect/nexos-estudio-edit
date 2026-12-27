// Llavero de Nexos: cuentas, equipos autorizados y entrega de la llave que abre la app.
// Aquí nunca llegan las contraseñas guardadas ni la contraseña maestra: solo una prueba derivada de ella.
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
    : 'Tu cuenta ya está en ' + c.max_equipos + ' equipos y ya cambiaste uno este mes. Escríbenos y te ayudamos.', 409, { equipos: lista, puede });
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

/* ---------- lo que puede hacer el cliente ---------- */
const publico = {
  async crear(DB, b, ip) {
    const correo = exigeCorreo(b.correo), prueba = exigePrueba(b.prueba), codigo = limpiaCodigo(b.codigo);
    if (codigo.length !== 12) throw new Falla('codigo', 'El código tiene 12 letras y números. Revísalo.');
    await freno(DB, correo, ip);
    const c = await DB.prepare('SELECT * FROM cuentas WHERE correo = ?1').bind(correo).first();
    if (!c || !c.codigo || !igual(c.codigo, codigo)) {
      await anota(DB, correo, ip);
      throw new Falla('codigo', 'Ese correo y ese código no calzan. Usa el mismo correo con el que compraste.', 403);
    }
    if (c.estado === 'pausada') throw new Falla('pausada', 'Tu acceso está en pausa. Escríbenos y lo vemos.', 403);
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
    if (c.estado !== 'activa') throw new Falla('pausada', 'Tu acceso está en pausa. Escríbenos y lo vemos.', 403);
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
      if (y.rol !== 'dueno' && u && u.q && Date.now() - u.q < CAMBIO_CADA) throw new Falla('cambio', 'Solo se puede quitar un equipo al mes. Escríbenos y te ayudamos.', 403);
    }
    await DB.prepare('UPDATE equipos SET quitado = ?3, quitado_por = ?4 WHERE id = ?1 AND cuenta = ?2 AND quitado IS NULL')
      .bind(String(b.id), y.id, Date.now(), b.id === y.equipo ? 'salida' : 'cliente').run();
    return { ok: true };
  }
};

/* ---------- panel del dueño ---------- */
const panel = {
  async lista(DB) {
    const r = await DB.prepare(`SELECT c.id, c.correo, c.nombre, c.telefono, c.rol, c.estado, c.codigo, c.max_equipos, c.rebotes, c.ultimo_rebote, c.creado, c.activado,
        (SELECT COUNT(*) FROM equipos e WHERE e.cuenta = c.id AND e.quitado IS NULL) AS equipos,
        (SELECT MAX(e.visto) FROM equipos e WHERE e.cuenta = c.id) AS visto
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
    await DB.prepare("UPDATE cuentas SET estado = CASE WHEN ?2 = 'activa' AND clave_hash IS NULL THEN 'pendiente' ELSE ?2 END WHERE id = ?1").bind(String(b.id), b.estado).run();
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
  }
};

export async function onRequest({ request, env, params }) {
  try {
    if (request.method !== 'POST') return json({ ok: false, tipo: 'metodo', error: 'No disponible.' }, 405);
    const url = new URL(request.url), org = request.headers.get('Origin');
    if (org && org !== url.origin) return json({ ok: false, tipo: 'origen', error: 'No disponible.' }, 403);
    if (!(request.headers.get('content-type') || '').startsWith('application/json')) return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 415);
    const texto = await request.text();
    if (texto.length > 8000) return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 413);
    let b; try { b = JSON.parse(texto) || {}; } catch (e) { return json({ ok: false, tipo: 'datos', error: 'No disponible.' }, 400); }
    const r = params.ruta || [], ip = request.headers.get('CF-Connecting-IP') || 'local', DB = env.DB;
    if (r.length === 1 && Object.hasOwn(publico, r[0])) return json(await publico[r[0]](DB, b, ip));
    if (r.length === 2 && r[0] === 'panel' && Object.hasOwn(panel, r[1])) {
      const y = await quien(DB, b);
      if (y.rol !== 'dueno' || y.estado !== 'activa') return json({ ok: false, tipo: 'permiso', error: 'No disponible.' }, 403);
      return json(await panel[r[1]](DB, b, y));
    }
    return json({ ok: false, tipo: 'ruta', error: 'No disponible.' }, 404);
  } catch (e) {
    if (e instanceof Falla) return json({ ok: false, tipo: e.tipo, error: e.message, ...e.extra }, e.estado);
    console.error(e && e.stack || e);
    return json({ ok: false, tipo: 'servidor', error: 'Algo falló de nuestro lado. Prueba de nuevo en un momento.' }, 500);
  }
}
