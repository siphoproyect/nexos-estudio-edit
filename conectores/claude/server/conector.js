// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// El conector: por un lado habla MCP con Claude, por el otro con el programa
// instalado (motor.js). Las herramientas de edición son las del programa, sin
// inventar ninguna; aquí se nombran en español y se agregan las que el programa
// no puede tener, como saber si está instalado, buscar archivos o abrir en la
// ventana lo que se editó.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buscarPrograma } = require('./buscar-programa');
const { buscarArchivos, carpetas } = require('./archivos');
const { aligerar, ficha, podar } = require('./fichas');
const { Motor, SinPrograma, SeCerro, Rechazo } = require('./motor');
const textos = require('./textos.json');

const VERSION = '1.1.0';
const MODERNO = '2026-07-28';
const ANTIGUOS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META = 'io.modelcontextprotocol/';
const INFO = { name: 'nexos-estudio-edit', title: 'Nexos Estudio Edit', version: VERSION };
const CAPACIDADES = { tools: { listChanged: true } };

// Claude corta las respuestas de más de 1 MB y los pedidos de más de unos
// minutos: una imagen se pide más chica y una espera se parte en varias.
const RESPUESTA = 900000;
const ESPERA = 90;
// Lo que se le da a la ventana para abrirse y mostrar el proyecto.
const VENTANA = 30000;

const NO_ESTA =
  'Nexos Estudio Edit no está instalado en este computador, o no lo encontré. Instálalo con su instalador normal y vuelve a pedirlo: no hace falta reiniciar Claude ni configurar nada.';

const INSTRUCCIONES = `Con estas herramientas manejas Nexos Estudio Edit, un editor de video instalado en el computador de la persona. Háblale en su idioma, sin palabras técnicas ni ids: casi nunca es editora profesional.

Cómo trabajar:
1. Empieza con nexos_estado. Si \`enPantalla\` trae un proyecto, es el que la persona tiene abierto en el editor: cuando hable de «este video» o «mi proyecto», es ese. Edítalo ahí mismo, usando su ruta en las demás herramientas: ve aparecer cada cambio, puede deshacerlo y seguir editando a la vez, y se guarda solo. No lo cierres ni lo abras otra vez, y lee timeline_read antes de cada tanda de cambios, porque ella pudo mover algo.
2. Si pide un video nuevo, crea un proyecto (project_create) en la carpeta de proyectos que dice nexos_estado, con el tamaño que pide el destino: 1080x1920 para reels, TikTok e historias; 1920x1080 para YouTube. Con el editor abierto y sin proyecto (\`editorEsperando\`), muéstralo ahí con nexos_abrir_proyecto apenas lo crees y sigue editándolo: así lo ve armarse.
3. Si no te dan la ruta de un archivo, búscalo con nexos_buscar_archivos. Si varios calzan, pregunta cuál. Nunca edites el archivo original: se importa y queda intacto.
4. Un proyecto es una carpeta; su ruta es el \`path\` de casi todas las demás herramientas. Lee timeline_read para saber los ids. Los tiempos van en segundos; las posiciones dentro de un clip, de 0 a 1; tamaños y desplazamientos, en fracciones del cuadro.
5. Mira el resultado con preview_frame antes de decir que quedó bien.
6. Guarda con project_save después de cada grupo de cambios: los de un proyecto que no está en pantalla se pierden sin eso.
7. Para entregar el video, export_start y luego export_wait hasta que termine. Usa un nombre nuevo, no reemplaces un archivo sin preguntar, y di dónde quedó. Si el proyecto está en pantalla, avisa que no cierre el editor hasta que termine.
8. Al terminar, si no está en pantalla, ofrece mostrarlo en el editor con nexos_abrir_proyecto; o ciérralo con project_close.

Límites: no puedes oír el audio, así que para subtítulos pide el texto o el guion. Solo puedes guardar dentro de su carpeta personal.`;

const PROPIAS = [
  {
    name: 'nexos_estado',
    description:
      'Call it first in a conversation. Says whether the program is installed, its version, the folders to use for new projects (`carpetaProyectos`) and exported videos (`carpetaVideos`), which project the person has on screen in the editor window (`enPantalla`; edit it by passing its path to the other tools), whether a window is up with no project (`editorEsperando`), and which projects this connector has open or unsaved.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'nexos_buscar_archivos',
    description:
      "Lists the person's media files, newest first, with their absolute paths, to pass to media_probe or media_import. Looks in Videos, Downloads, Desktop, Documents, Pictures and Music (and OneDrive's copies) unless `carpeta` names another folder. Reads names, sizes and dates only.",
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Words the file or its folder is named with; accents and case do not matter. Leave out for the newest files.' },
        tipo: { type: 'string', enum: ['video', 'audio', 'imagen', 'todos'], default: 'todos' },
        carpeta: { type: 'string', description: 'An absolute folder path to look in instead, such as another drive.' },
        maximo: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'nexos_abrir_proyecto',
    description:
      'Saves a project and shows it in the editor window on the screen, so the person sees it. These tools go on editing it there, each change appearing in front of them, and they can carry on by hand. Without `path` it only opens the program. Not needed for a project that is on screen already.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: "The project's folder." } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
].map(enEspanol);

const FICHA = enEspanol({
  name: 'nexos_ficha_edicion',
  description:
    'The exact fields of the `edit_apply` commands named in `ops`, as JSON Schema. Without `ops`, a line on what each command does. Read it before an edit_apply whose fields you have not seen.',
  inputSchema: {
    type: 'object',
    properties: { ops: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'Command names, from edit_apply.' } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
});

/** Título en español para la persona, y la descripción en español primero. */
function enEspanol(herramienta) {
  const texto = textos[herramienta.name];
  if (!texto) return herramienta;
  const [titulo, resumen] = texto;
  return {
    ...herramienta,
    title: titulo,
    description: `${resumen}\n\n${herramienta.description}`,
    annotations: { ...herramienta.annotations, title: titulo },
  };
}

const enTexto = (dato) => ({
  content: [{ type: 'text', text: JSON.stringify(dato) }],
  structuredContent: dato,
  isError: false,
});
const enError = (mensaje) => ({ content: [{ type: 'text', text: mensaje }], isError: true });
const pausa = (ms) => new Promise((listo) => setTimeout(listo, ms));

// El programa los reconoce por cualquiera de estos; ver is_project y
// folder_name en concat-host/src/projects.rs.
const MANIFIESTOS = ['concat.json', 'wolfcut.json'];

/** La carpeta que el programa le hace a un proyecto llamado `nombre`. */
function carpetaDe(nombre) {
  const limpio = nombre
    .trim()
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"/\\|?*]/g, '-')
    .replace(/^[. ]+|[. ]+$/g, '');
  if (!limpio) return 'Untitled project';
  const base = limpio.split('.')[0].trimEnd().toUpperCase();
  return /^(CON|PRN|AUX|NUL|(COM|LPT)[0-9¹²³])$/.test(base) ? `_${limpio}` : limpio;
}

/** Si una ventana del editor tiene abierto el proyecto; ver concat-host/src/lock.rs. */
function enUnaVentana(ruta) {
  try {
    return fs.readFileSync(path.join(ruta, 'concat.lock'), 'utf8').split('\n')[1]?.trim() === 'window';
  } catch {
    return false;
  }
}

/** La misma carpeta escrita de otra forma es el mismo proyecto. */
function clave(ruta) {
  const normal = path.resolve(ruta);
  return process.platform === 'win32' ? normal.toLowerCase() : normal;
}

class Conector {
  constructor({ enviar, registro, buscar = buscarPrograma, reposo = 5 * 60000, reposoVacio = 60000 }) {
    this.enviar = enviar;
    this.registro = registro;
    this.buscar = buscar;
    this.reposo = reposo;
    this.reposoVacio = reposoVacio;
    this.motor = new Motor({ buscar, registro, version: VERSION });
    this.motor.alCerrar = (seCayo) => this.#alCerrarMotor(seCayo);
    this.herramientas = null;
    this.fichas = null;
    /** Proyectos abiertos en el programa: clave -> { ruta, sucio }. */
    this.abiertos = new Map();
    /** Los que se soltaron al apagarlo, para reabrirlos sin que se note. */
    this.soltados = new Map();
    this.trabajo = null;
    this.enCurso = new Map();
    this.reloj = null;
  }

  // ---- Lo que llega de Claude ----

  async recibir(mensaje) {
    const { id, method, params = {} } = mensaje;
    if (typeof method !== 'string') return;
    if (id === undefined || id === null) {
      if (method === 'notifications/cancelled') this.enCurso.get(params.requestId)?.cancelar();
      return;
    }
    const pedido = { cancelado: false, cancelar: null };
    this.enCurso.set(id, {
      cancelar: () => {
        pedido.cancelado = true;
        pedido.cancelar?.();
      },
    });
    let respuesta;
    try {
      const version = params._meta?.[`${META}protocolVersion`];
      if (version && version !== MODERNO && !ANTIGUOS.includes(version)) {
        throw new Rechazo({
          code: -32022,
          message: 'Unsupported protocol version',
          data: { supported: [MODERNO, ...ANTIGUOS], requested: version },
        });
      }
      const resultado = await this.#contestar(method, params, pedido);
      respuesta = { jsonrpc: '2.0', id, result: version ? moderno(method, resultado) : resultado };
    } catch (error) {
      const detalle = error instanceof Rechazo ? error.error : { code: -32603, message: error.message };
      respuesta = { jsonrpc: '2.0', id, error: detalle };
    }
    this.enCurso.delete(id);
    if (!pedido.cancelado) this.enviar(respuesta);
  }

  async #contestar(method, params, pedido) {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: ANTIGUOS.includes(params.protocolVersion) ? params.protocolVersion : ANTIGUOS[0],
          capabilities: CAPACIDADES,
          serverInfo: INFO,
          instructions: INSTRUCCIONES,
        };
      case 'server/discover':
        return { supportedVersions: [MODERNO, ...ANTIGUOS], capabilities: CAPACIDADES, instructions: INSTRUCCIONES };
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: await this.#listar() };
      case 'tools/call':
        return this.#llamar(params, pedido);
      default:
        throw new Rechazo({ code: -32601, message: `Method not found: ${method}` });
    }
  }

  async #listar() {
    if (!this.herramientas) {
      try {
        await this.#leerHerramientas();
      } catch (error) {
        // Sin el programa quedan las propias, que dicen qué falta.
        this.registro(`sin herramientas del programa: ${error.message}`);
      }
      this.#descansar();
    }
    return [...PROPIAS, ...(this.fichas ? [FICHA] : []), ...(this.herramientas || [])];
  }

  async #leerHerramientas() {
    const { tools } = await this.motor.pedir('tools/list', {});
    this.herramientas = tools.map((herramienta) => {
      if (herramienta.name !== 'edit_apply') return enEspanol(podar(herramienta));
      const partida = aligerar(herramienta);
      this.fichas = partida.fichas;
      return enEspanol(partida.herramienta);
    });
  }

  // ---- Herramientas ----

  async #llamar({ name, arguments: argumentos, _meta }, pedido) {
    if (typeof name !== 'string') throw new Rechazo({ code: -32602, message: 'tools/call names a tool' });
    const args = { ...(argumentos || {}) };
    clearTimeout(this.reloj);
    try {
      const teniaLista = this.herramientas !== null;
      if (name === 'nexos_buscar_archivos') return enTexto(await buscarArchivos(args));
      if (name === 'nexos_estado') return enTexto(await this.#estado());
      if (name === FICHA.name) {
        await this.#avisarHerramientas();
        return enTexto(this.fichas ? ficha(this.fichas, args.ops) : {});
      }
      if (name === 'nexos_abrir_proyecto') return await this.#abrirEnVentana(args.path);
      const resultado = await this.#delPrograma(name, args, _meta, pedido);
      if (!teniaLista) await this.#avisarHerramientas();
      return resultado;
    } catch (error) {
      if (error instanceof Rechazo) throw error;
      if (error instanceof SinPrograma) return enError(NO_ESTA);
      if (error instanceof SeCerro) {
        return enError(
          `Nexos Estudio Edit se cerró de golpe (${error.message}). Los cambios sin guardar se perdieron. Vuelve a intentarlo: se enciende solo. Revisa con timeline_read cómo quedó el proyecto.`,
        );
      }
      return enError(error.message);
    } finally {
      this.#descansar();
    }
  }

  async #avisarHerramientas() {
    if (this.herramientas) return;
    await this.#leerHerramientas();
    this.enviar({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  }

  async #delPrograma(name, args, meta, pedido) {
    if (typeof args.path === 'string' && name !== 'media_probe') await this.#reabrir(args.path);
    if (name === 'export_wait') args.timeoutSeconds = Math.min(args.timeoutSeconds ?? 60, ESPERA);
    const opciones = { alCancelable: (cancelar) => { pedido.cancelar = cancelar; } };
    if (meta?.progressToken !== undefined) {
      opciones.alAvanzar = (avance) =>
        this.enviar({
          jsonrpc: '2.0',
          method: 'notifications/progress',
          params: { ...avance, progressToken: meta.progressToken },
        });
    }
    if (pedido.cancelado) throw new Rechazo({ code: -32603, message: 'cancelled' });
    let resultado = await this.motor.pedir('tools/call', { name, arguments: args }, opciones);
    if (name === 'preview_frame') resultado = await this.#achicar(args, resultado);
    if (CREAN.has(name) && !resultado.isError) {
      // El programa no dice qué carpeta le tocó, y cambia los signos que
      // Windows no acepta: sin esto habría que adivinarla.
      args.path = path.join(args.location, carpetaDe(args.name));
      resultado = enTexto({ path: args.path, ...resultado.structuredContent });
    }
    this.#anotar(name, args, resultado);
    // Sin los espacios de adorno, que Claude también paga por leer.
    const { content, structuredContent } = resultado;
    if (!resultado.isError && structuredContent && content?.length === 1 && content[0].type === 'text') {
      resultado = enTexto(structuredContent);
    }
    return resultado.isError ? explicar(resultado) : resultado;
  }

  /** Lleva la cuenta de qué está abierto, sin guardar o exportándose. */
  #anotar(name, args, resultado) {
    if (resultado.isError) return;
    const datos = resultado.structuredContent || {};
    if (name === 'export_start') this.trabajo = datos.job ?? null;
    if ((name === 'export_status' || name === 'export_wait') && datos.state !== 'running') this.trabajo = null;
    if (typeof args.path !== 'string' || name === 'media_probe') return;
    const llave = clave(args.path);
    // El que está en pantalla es de la ventana, que lo guarda sola.
    if (name === 'project_close' || enUnaVentana(args.path)) {
      this.abiertos.delete(llave);
      return;
    }
    const abierto = this.abiertos.get(llave) || { ruta: args.path, sucio: false };
    this.abiertos.set(llave, abierto);
    if (name === 'project_save') abierto.sucio = false;
    else if (!NO_ENSUCIAN.has(name)) abierto.sucio = true;
  }

  /** Reabre un proyecto que se soltó al apagar el programa. */
  async #reabrir(ruta) {
    const llave = clave(ruta);
    if (this.abiertos.has(llave) || !this.soltados.has(llave)) return;
    this.soltados.delete(llave);
    const resultado = await this.motor.pedir('tools/call', { name: 'project_open', arguments: { path: ruta } });
    if (!resultado.isError) this.abiertos.set(llave, { ruta, sucio: false });
  }

  /** Una imagen que no cabe en una respuesta se pide más chica. */
  async #achicar(args, resultado) {
    const pesa = (r) => r.content?.find((parte) => parte.type === 'image')?.data.length || 0;
    let { width, height } = resultado.structuredContent || {};
    for (let vez = 0; vez < 4 && pesa(resultado) > RESPUESTA && width && height; vez += 1) {
      const escala = Math.min(0.75, Math.sqrt(RESPUESTA / pesa(resultado)) * 0.9);
      width = Math.max(2, Math.round((width * escala) / 2) * 2);
      height = Math.max(2, Math.round((height * escala) / 2) * 2);
      resultado = await this.motor.pedir('tools/call', { name: 'preview_frame', arguments: { ...args, width, height } });
    }
    return resultado;
  }

  async #estado() {
    const programa = this.buscar();
    const casa = os.homedir();
    const videos = ['Videos', 'Movies'].map((nombre) => path.join(casa, nombre)).find((ruta) => fs.existsSync(ruta)) || casa;
    const estado = {
      instalado: programa !== null,
      conector: VERSION,
      carpetaProyectos: videos,
      carpetaVideos: videos,
      carpetasDondeBusca: carpetas(),
    };
    if (!programa) return { ...estado, aviso: NO_ESTA };
    const datos = await this.#version();
    await this.#avisarHerramientas();
    const ventanas = datos.mcp?.windows ?? [];
    return {
      ...estado,
      programa: programa.ruta,
      instaladoDesde: programa.origen,
      version: datos.concat ?? null,
      capacidades: datos.capabilities ?? [],
      enPantalla: ventanas.flatMap(({ project }) => project ?? []),
      editorEsperando: ventanas.some(({ project }) => !project),
      proyectosAbiertos: [...this.abiertos.values()].map(({ ruta, sucio }) => ({ ruta, sinGuardar: sucio })),
    };
  }

  async #version() {
    const respuesta = await this.motor.pedir('tools/call', { name: 'concat_version', arguments: {} });
    return respuesta.structuredContent || {};
  }

  /** Espera a que `ruta` esté en pantalla y se pueda editar ahí. */
  async #seVe(ruta) {
    const plazo = Date.now() + VENTANA;
    do {
      // Un editor anterior a la 0.2.16 no presta lo que tiene en pantalla.
      const ventanas = (await this.#version()).mcp?.windows;
      if (!ventanas) return false;
      if (ventanas.some(({ project }) => project && clave(project) === clave(ruta))) return true;
      await pausa(500);
    } while (Date.now() < plazo);
    return false;
  }

  async #abrirEnVentana(ruta) {
    const programa = this.buscar();
    if (!programa) throw new SinPrograma();
    if (ruta !== undefined) {
      if (!MANIFIESTOS.some((nombre) => fs.existsSync(path.join(ruta, nombre)))) {
        return enError(`En ${ruta} no hay un proyecto de Nexos Estudio Edit.`);
      }
      const abierto = this.abiertos.get(clave(ruta));
      if (abierto) {
        const cierre = await this.motor.pedir('tools/call', {
          name: 'project_close',
          arguments: { path: ruta, save: true },
        });
        if (cierre.isError) return cierre;
        this.abiertos.delete(clave(ruta));
      }
      this.soltados.delete(clave(ruta));
    }
    const ventana = spawn(programa.ruta, ruta === undefined ? [] : ['--project', ruta], { detached: true, stdio: 'ignore' });
    const salio = await Promise.race([
      new Promise((listo) => {
        ventana.once('error', (error) => listo(error.message));
        ventana.once('exit', (codigo) => listo(codigo === 0 ? null : `código ${codigo}`));
      }),
      pausa(3000).then(() => null),
    ]);
    ventana.unref();
    if (salio) return enError(`No se pudo abrir la ventana de Nexos Estudio Edit (${salio}).`);
    if (ruta === undefined) return enTexto({ abierto: true });
    return enTexto({
      abierto: true,
      proyecto: ruta,
      aviso: (await this.#seVe(ruta))
        ? 'Está en pantalla. Sigue editándolo con la misma ruta: la persona ve cada cambio al instante.'
        : 'Quedó abierto en la ventana. Para seguir editándolo desde aquí, la persona tiene que guardarlo y cerrarlo allá.',
    });
  }

  // ---- Encender y apagar ----

  #descansar() {
    clearTimeout(this.reloj);
    if (!this.motor.encendido) return;
    this.reloj = setTimeout(() => this.#apagarSiSePuede(), this.abiertos.size ? this.reposo : this.reposoVacio);
    this.reloj.unref?.();
  }

  async #apagarSiSePuede() {
    const ocupado = async () => {
      if (this.enCurso.size || this.motor.pendientes.size) return true;
      // Lo que no se guardó vive solo en el programa.
      if ([...this.abiertos.values()].some(({ sucio }) => sucio)) return true;
      if (!this.trabajo) return false;
      const estado = await this.motor.pedir('tools/call', { name: 'export_status', arguments: { job: this.trabajo } });
      if (estado.structuredContent?.state === 'running') return true;
      this.trabajo = null;
      return this.enCurso.size > 0;
    };
    if (await ocupado().catch(() => true)) {
      this.#descansar();
      return;
    }
    await this.motor.apagar();
  }

  #alCerrarMotor(seCayo) {
    for (const [llave, abierto] of this.abiertos) this.soltados.set(llave, abierto);
    this.abiertos.clear();
    this.trabajo = null;
    if (seCayo) this.registro('el programa se cerró solo');
  }

  /** Claude se fue: el programa termina también. */
  async terminar() {
    clearTimeout(this.reloj);
    await this.motor.apagar(5000);
  }
}

const CREAN = new Set(['project_create', 'template_instantiate']);

// Las que leen, o escriben fuera del proyecto.
const NO_ENSUCIAN = new Set([
  'project_create',
  'project_open', 'project_get', 'timeline_read', 'project_cover', 'clips_bounds',
  'export_start', 'preview_frame',
]);

/** Un rechazo que habla de la línea de comandos, dicho para la persona. */
function explicar(resultado) {
  const texto = resultado.content?.[0]?.text || '';
  if (!/--mcp window|Close it there first/.test(texto)) return resultado;
  return enError(
    'Ese proyecto está abierto en una ventana de Nexos Estudio Edit que todavía no te deja editarlo. Pídele a la persona que apriete el botón «Claude», arriba a la derecha del editor, y vuelve a intentarlo. Si no ve ese botón, su editor es anterior a la versión 0.2.16: tiene que actualizarlo, o guardar el proyecto y cerrarlo allá.',
  );
}

/** Lo que el protocolo de 2026 agrega a cada resultado. */
function moderno(method, resultado) {
  const completo = {
    ...resultado,
    resultType: 'complete',
    _meta: { ...resultado._meta, [`${META}serverInfo`]: INFO },
  };
  if (method === 'server/discover' || method === 'tools/list') {
    completo.ttlMs = 0;
    completo.cacheScope = 'private';
  }
  return completo;
}

module.exports = { Conector, VERSION };
